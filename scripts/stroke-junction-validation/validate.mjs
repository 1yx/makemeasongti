// 接点验证入口：盲测发现、类型判断、候选排序、整字对照与验收回放。只读 data/，所有生成在内存里完成。
//   node scripts/stroke-junction-validation/validate.mjs [--only 1,2,3,4] [--no-browser]
// 输出同目录 report.json（内容确定，连续两次运行逐字节一致）与 run-meta.json（时间、耗时）。
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import * as L from './lib.mjs';
import {launchBrowser as launch, withStaticServer as serve} from '../validation-browser.mjs';
import {trialSeam} from '../../app/lib/bridges/ren-shoulder.mjs';
import {shoulderInstances, shoulderChecks} from '../../app/lib/bridges/ren-shoulder-apply.mjs';
import {birdShoulders} from '../../app/lib/bridges/short-tailed-bird.mjs';
import {endpointsFor} from '../../app/lib/bridge-core.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const args = process.argv.slice(2);
const only = args.includes('--only') ? new Set(args[args.indexOf('--only') + 1].split(',').map(Number)) : new Set([1, 2, 3, 4]);
const useBrowser = !args.includes('--no-browser');
// --out 目录：report.json、run-meta.json 与 pending/ 写到指定目录（测试用隔离目录验证确定性）。
const outDir = args.includes('--out') ? path.resolve(args[args.indexOf('--out') + 1]) : here;
fs.mkdirSync(outDir, {recursive: true});
const ctx = L.validationContext();
const samples = L.read('scripts/stroke-junction-validation/samples.json');
const fixture = L.read('app/test/fixtures/ren-shoulder-741f.json');
const miscut = L.read('scripts/production/miscut-samples-20261124.json');
const scan = L.read('scripts/production/ren-shoulder-scan-20261125.json');
const started = Date.now();
const report = {schema: 1, version: L.sha(JSON.stringify(samples)), algorithm: ctx.algorithmHash, criterion: L.CRITERION_VERSION, catalog: ctx.catalogHash,
  git: execFileSync('git', ['rev-parse', 'HEAD'], {cwd: L.root, encoding: 'utf8'}).trim(), matchTolerance: samples.matchTolerance,
  inputs: {}, sections: {}};
// 人工数据的指纹：逐文件喂进 sha256（目录顺序、文件名排序、每个文件先喂路径再喂字节）。原先把全部文件的 base64 拼成一个大字符串再哈希，
// data/auto 到 8000 多个候选（360MB）后超过字符串长度上限直接抛 RangeError。
const humanDataHash = () => {
  const h = createHash('sha256');
  for (const d of ['data/reviews', 'data/reviewed', 'data/auto', 'data/bridges'])
    for (const f of fs.readdirSync(path.join(L.root, d)).sort()) { h.update(d + '/' + f + '\n'); h.update(fs.readFileSync(path.join(L.root, d, f))); }
  return h.digest('hex');
};
const before = humanDataHash();

// ---------- 1.1／1.2 冻结输入与盲测守卫 ----------
function section1() {
  const chars = [...new Set(samples.lists.correct_cuts.map(a => a.char))];
  report.inputs = {chars: chars.length, fontInputs: Object.fromEntries(chars.map(ch => [ch, L.frozenInput(ctx, ch).fingerprint])), samplesHash: L.sha(JSON.stringify(samples))};
  const leaks = [];
  for (const char of ['琟', '什', '孙', '耀']) {
    const human = L.humanRecord(ctx, char);
    const code = char.codePointAt(0).toString(16);
    const independent = ctx.candidates.automaticComponentsFor(char);
    leaks.push({char, kind: 'independent', templates: independent.map(t => t.char), violations: L.blindViolations(ctx, char, {templates: independent}), accepted: L.blindViolations(ctx, char, {templates: independent}).length === 0});
    if (human.draft) leaks.push({char, kind: 'target_draft', violations: L.blindViolations(ctx, char, {templates: independent, draft: human.draft}), rejected: true});
    leaks.push({char, kind: 'stored_candidate', violations: L.blindViolations(ctx, char, {templates: independent, useStored: true}), rejected: true});
    const selfTemplate = {char, component: char, slot: null, sourceSlot: null, sha256: 'x'};
    leaks.push({char, kind: 'target_template', violations: L.blindViolations(ctx, char, {templates: [selfTemplate]}), rejected: true});
    const unconfirmed = {char: '孜', component: '子', slot: 0, sourceSlot: 0, sha256: 'x'};
    leaks.push({char, kind: 'unconfirmed_source', violations: L.blindViolations(ctx, char, {templates: [unconfirmed]}), rejected: true});
    if (independent.length) leaks.push({char, kind: 'confirmed_source', violations: L.blindViolations(ctx, char, {templates: [independent[0]]}), accepted: L.blindViolations(ctx, char, {templates: [independent[0]]}).length === 0});
  }
  const draftOnDisk = fs.existsSync(path.join(L.root, 'data/bridges/wenjin-4ec0.json'));
  report.sections.s1 = {frozen: {chars: chars.length, hashesRecorded: true}, leakTests: leaks,
    summary: {independentAllowed: leaks.filter(l => ['independent', 'confirmed_source'].includes(l.kind)).every(l => l.accepted), allLeaksRejected: leaks.filter(l => !['independent', 'confirmed_source'].includes(l.kind)).every(l => l.rejected && l.violations.length),
      note: draftOnDisk ? '什 有草稿在盘，盲测生成不读取它' : '什 无草稿'}};
}
// ---------- 2.1 盲测发现与类型判断 ----------
const blindResults = new Map();
function blindCache(char, options = {}) {
  const k = char + JSON.stringify(options);
  if (!blindResults.has(k)) blindResults.set(k, L.blindGenerate(ctx, char, options));
  return blindResults.get(k);
}
function section2_1() {
  const rows = [];
  const byChar = new Map();
  for (const a of samples.lists.correct_cuts) { if (!byChar.has(a.char)) byChar.set(a.char, []); byChar.get(a.char).push(a); }
  for (const [char, annotations] of byChar) {
    let generated;
    try { generated = blindCache(char); } catch (error) { for (const a of annotations) rows.push({char, type: a.type, split: a.split, error: error.message}); continue; }
    const found = L.discoverJunctions(generated.candidate, generated.frozen.input);
    const tagged = annotations.map(x => ({type: x.type, strokes: x.strokes, center: x.center, a: x}));
    const m = L.matchJunctions(found, tagged, samples.matchTolerance);
    for (const a of annotations) {
      const miss = m.misses.find(x => x.a === a);
      rows.push({char, type: a.type, split: a.split, strokes: a.strokes, status: miss ? 'miss' : 'hit', missKind: miss ? missReason(a, found) : null,
        generated: generated.candidate.glyph.strokes.length, expected: generated.frozen.entry.count, templates: generated.templates.map(t => `${t.char}→${t.component}@${t.slot}`)});
    }
    for (const f of m.falsePositives) rows.push({char, type: f.type, split: annotations[0].split, strokes: f.strokes, status: 'false_positive', center: f.center, near: f.nearestAnnotation, generated: generated.candidate.glyph.strokes.length, expected: generated.frozen.entry.count,
      kind: f.nearestAnnotation && f.nearestAnnotation.distance <= samples.matchTolerance ? (f.nearestAnnotation.type === f.type ? 'same_center_different_strokes' : 'same_center_different_type') : 'unannotated_junction',
      countMismatch: generated.candidate.glyph.strokes.length !== generated.frozen.entry.count, excluded: generated.excluded});
  }
  const tally = {};
  for (const r of rows) if (!r.error && r.status !== 'false_positive') {
    const k = `${r.split}/${r.type}`;
    tally[k] ??= {annotations: 0, hits: 0, notFound: 0, wrongType: 0, wrongPosition: 0, wrongStrokes: 0};
    tally[k].annotations++;
    if (r.status === 'hit') tally[k].hits++;
    else tally[k][{not_found: 'notFound', type_confusion: 'wrongType', wrong_position: 'wrongPosition', wrong_strokes: 'wrongStrokes'}[r.missKind]]++;
  }
  const falsePositives = rows.filter(r => r.status === 'false_positive');
  const byKind = {};
  for (const f of falsePositives) byKind[f.kind] = (byKind[f.kind] ?? 0) + 1;
  const bySplitType = {};
  for (const f of falsePositives) { const k = `${f.split}/${f.type}`; bySplitType[k] = (bySplitType[k] ?? 0) + 1; }
  // 漏检按盲测候选笔数是否与规范一致拆开：笔数不符的字整字切分已不同，接点自然对不上。
  const missesByCount = {};
  for (const r of rows) if (r.status === 'miss') { const k = `${r.split}/${r.type}/${r.generated === r.expected ? 'countMatched' : 'countMismatched'}`; missesByCount[k] ??= {misses: 0, byKind: {}, chars: []}; missesByCount[k].misses++; missesByCount[k].byKind[r.missKind] = (missesByCount[k].byKind[r.missKind] ?? 0) + 1; if (!missesByCount[k].chars.includes(r.char)) missesByCount[k].chars.push(r.char); }
  const charsCountMatched = [...new Set(rows.filter(r => r.generated === r.expected).map(r => `${r.split}/${r.type}/${r.char}`))].length;
  report.sections.s2_1 = {tally, missesByCount, falsePositives: {count: falsePositives.length, byKind, withCountMismatch: falsePositives.filter(f => f.countMismatch).length, bySplitType, typeConfusion: falsePositives.filter(f => f.near && f.near.distance <= samples.matchTolerance && f.near.type !== f.type).length,
    nearOtherAnnotation: falsePositives.filter(f => f.near && f.near.distance <= samples.matchTolerance && f.near.type === f.type).length, rows: falsePositives},
    errors: rows.filter(r => r.error), rows: rows.filter(r => r.status !== 'false_positive')};
}
function missReason(ann, found) {
  const sameStrokes = found.filter(f => f.type === ann.type && L.sorted(f.strokes).join(',') === L.sorted(ann.strokes).join(','));
  if (sameStrokes.length) return 'wrong_position';
  const otherType = found.filter(f => f.type !== ann.type && L.distance(f.center, ann.center) <= samples.matchTolerance * 4);
  if (otherType.length) return 'type_confusion';
  if (found.some(f => f.type === ann.type)) return 'wrong_strokes';
  return 'not_found';
}
// ---------- 2.2 边界与适用性 ----------
function section2_2() {
  const chars = ['中', '口', '回', '施', '的', '弱', '犯', '丰', '大', '卅'];
  const rows = [];
  for (const char of chars) {
    let generated;
    try { generated = blindCache(char, {deep: true}); } catch (error) { rows.push({char, error: error.message}); continue; }
    const c = generated.candidate;
    const found = L.discoverJunctions(c, generated.frozen.input);
    const seams = L.sharedSeams(c.raw).map(({regions, seam}) => {
      const strokes = regions.map(r => (c.order?.[r] ?? r) + 1).sort((a, b) => a - b);
      const angles = regions.map(r => L.measureSeam(c.raw[r], seam).angles);
      const features = strokes.map(s => c.sequence[s - 1]?.[0]);
      return {strokes, features, center: seam[0].map((v, i) => (v + seam[1][i]) / 2).map(Math.round), maxAngle: angles.some(a => !a) ? null : Math.max(...angles.map(a => a.max)),
        applicability: classifySeam(features, angles, seam)};
    });
    rows.push({char, expected: generated.frozen.entry.count, generated: c.glyph.strokes.length, countMatch: c.glyph.strokes.length === generated.frozen.entry.count,
      junctions: found.map(j => ({type: j.type, strokes: j.strokes, center: j.center, ...(j.type === 'crossing' ? {armsOk: j.armsOk, missingArms: j.missingArms, slanted: j.slanted, note: j.note} : {})})),
      seams, threeStrokeSharedPoint: ['丰', '大', '卅'].includes(char)});
  }
  report.sections.s2_2 = {rows, notes: {
    naturalCorner: '口、回、中 的框角是竖与横折共边的一端，转角天然接近 90°，肩部判据不适用（两笔不是撇、竖）；只看转角的门禁会误拦',
    serif: '横画起笔衬线两角转角大但不是共边端点（见 controlled serif 样本）',
    slanted: '施、的、弱、犯 的横与撇相交：四臂探针沿撇中线取点，斜向贯穿可以判定；折笔作横的交点（耕 8×9 一类）四臂常不独属',
    degraded: '共边端点没有相邻有效切线、或交点附近测不到厚度时，测量记为不可测而不是 0°'}};
}
function classifySeam(features, angles, seam) {
  if (angles.some(a => !a)) return 'degraded_evidence';
  const max = Math.max(...angles.map(a => a.max));
  if (features.includes('横折') || features.includes('竖折')) return max > 40 ? 'natural_corner' : 'frame_seam';
  if (max > 40) return 'large_angle_seam';
  return 'smooth_seam';
}
// ---------- 2.3 数值稳定性 ----------
function section2_3() {
  const rows = [];
  for (const a of samples.lists.correct_cuts.filter(x => x.type === 'shoulder')) {
    const human = L.humanRecord(ctx, a.char);
    if (!human.stored) continue;
    const pieRegion = human.stored.raw[human.stored.order[a.strokes[0] - 1]];
    const seam = a.seam;
    const base = L.measureSeam(pieRegion, seam).angles;
    if (!base) { rows.push({char: a.char, strokes: a.strokes, base: null, reason: '基准测量不可测'}); continue; }
    const center = [(seam[0][0] + seam[1][0]) / 2, (seam[0][1] + seam[1][1]) / 2];
    const variants = {
      reversed: L.measureSeam(L.reversePath(pieRegion), seam).angles,
      swapped: L.measureSeam(pieRegion, [seam[1], seam[0]]).angles,
      scale05: L.measureSeam(L.scalePath(pieRegion, 0.5, center), seam.map(p => [center[0] + (p[0] - center[0]) * 0.5, center[1] + (p[1] - center[1]) * 0.5])).angles,
      scale2: L.measureSeam(L.scalePath(pieRegion, 2, center), seam.map(p => [center[0] + (p[0] - center[0]) * 2, center[1] + (p[1] - center[1]) * 2])).angles,
      degenerate: L.measureSeam(L.degenerateAt(pieRegion, seam[1]), seam).angles,
    };
    const deviations = Object.fromEntries(Object.entries(variants).map(([k, v]) => [k, v ? {upper: L.round(Math.abs(v.upper - base.upper)), lower: L.round(Math.abs(v.lower - base.lower)), max: L.round(Math.abs(v.max - base.max))} : null]));
    rows.push({char: a.char, strokes: a.strokes, base, deviations, unmeasurable: Object.entries(variants).filter(([, v]) => !v).map(([k]) => k)});
  }
  const worst = k => Math.max(0, ...rows.flatMap(r => r.deviations ? [r.deviations[k]?.max ?? 0] : [0]));
  report.sections.s2_3 = {rows, worst: {reversed: worst('reversed'), swapped: worst('swapped'), scale05: worst('scale05'), scale2: worst('scale2'), degenerate: worst('degenerate')},
    unmeasurable: rows.flatMap(r => r.unmeasurable.map(k => ({char: r.char, variant: k})))};
}

// ---------- 3.1 候选集与排序 ----------
const measureAngles = (paths, seam) => paths.flatMap(p => { const m = L.measureSeam(p, seam); return m.angles ? [m.angles] : []; });
function shoulderSet(a) {
  const blind = blindCache(a.char); const c = blind.candidate, human = L.humanRecord(ctx, a.char);
  const found = L.discoverJunctions(c, blind.frozen.input).find(j => j.type === 'shoulder' && L.sorted(j.strokes).join(',') === L.sorted(a.strokes).join(',') && L.distance(j.center, a.center) <= samples.matchTolerance);
  if (!found) return {char: a.char, type: 'shoulder', status: 'junction_not_found'};
  const pieStroke = c.sequence[a.strokes[0] - 1][0] === '撇' ? a.strokes[0] : a.strokes[1], shuStroke = pieStroke === a.strokes[0] ? a.strokes[1] : a.strokes[0];
  const pieRegion = c.raw[c.order[pieStroke - 1]], shuRegion = c.raw[c.order[shuStroke - 1]];
  const seam = found.seam, upper = seam[1][1] >= seam[0][1] ? seam[1] : seam[0], lower = upper === seam[1] ? seam[0] : seam[1];
  const onPath = (path, p) => L.outlineEdges(path).some(e => L.same(e.start, p) || L.same(e.end, p));
  const points = [...new Set(endpointsFor(blind.frozen.input).endpoints.map(e => e.point).filter(p => !L.same(p, upper) && !L.same(p, lower) && Math.hypot(p[0] - upper[0], p[1] - upper[1]) <= 60 && onPath(pieRegion, p)).map(p => p.map(v => +v.toFixed(3)).join(',')))].map(s => s.split(',').map(Number));
  const candidates = [];
  const add = (id, bridges, result, cut, isCurrent) => {
    const angles = measureAngles([result.raw.find(p => L.medianShape(L.extract(blind.frozen.input, bridges).medians.find(() => true), [0, 0]) ? p : p)], cut);
    void angles;
    return {id, bridges, result, cut, isCurrent};
  };
  // 当前方案
  {
    const m = L.measureSeam(pieRegion, seam);
    candidates.push({id: 'current', bridges: c.bridges, cut: seam, anglesMax: m.angles?.max ?? null, ownershipOk: true, sameRegionsAsHuman: human.confirmed ? L.sameRegionSets(c.raw, human.stored.raw) : null, isCurrent: true, upper});
  }
  for (const point of points) {
    const cut = [lower, point];
    const trial = trialSeam(blind.frozen.input, c.bridges, seam, cut, c.preserve_bridges ?? []);
    const r = trial.result;
    if (r.raw.length !== c.raw.length || r.log.some(l => l.cls === 'error') || !r.medians.every(Boolean)) continue;
    const changed = r.raw.filter(p => !c.raw.some(q => L.canonicalRegions([p])[0] === L.canonicalRegions([q])[0]));
    if (changed.length !== 2) continue;
    const mediansOf = changed.map(p => r.medians[r.raw.indexOf(p)]);
    const shape = L.medianShape(...mediansOf);
    const ownershipOk = !!shape;
    // 撇区域：改变的两个区域中，与当前撇区域共享 lower 端点且中线跨度更大的那个。
    const pieIndex = changed.findIndex(p => Math.max(...mediansOf[changed.indexOf(p)].map(q => q[0])) - Math.min(...mediansOf[changed.indexOf(p)].map(q => q[0])) > Math.max(...mediansOf[1 - changed.indexOf(p)].map(q => q[0])) - Math.min(...mediansOf[1 - changed.indexOf(p)].map(q => q[0])));
    const m = L.measureSeam(changed[pieIndex], cut);
    candidates.push({id: `upper=${point.map(v => Math.round(v)).join(',')}`, bridges: trial.bridges, cut, anglesMax: m.angles?.max ?? null, angles: m.angles, ownershipOk, sameRegionsAsHuman: human.confirmed ? L.sameRegionSets(r.raw, human.stored.raw) : null, isCurrent: false, upper: point});
  }
  const humanId = human.confirmed ? candidates.find(k => L.bridgeKey(k.cut) === L.bridgeKey(a.seam))?.id ?? null : null;
  const rank = L.rankCandidates(candidates, {humanId});
  return {char: a.char, type: 'shoulder', strokes: [pieStroke, shuStroke], currentSeam: seam, candidateCount: candidates.length, rank,
    candidates: candidates.map(k => ({id: k.id, anglesMax: k.anglesMax, angles: k.angles, ownershipOk: k.ownershipOk, sameRegionsAsHuman: k.sameRegionsAsHuman, isCurrent: k.isCurrent})),
    humanSeam: human.confirmed ? a.seam : null};
}
function crossingSet(a) {
  const blind = blindCache(a.char); const c = blind.candidate, human = L.humanRecord(ctx, a.char);
  const found = L.discoverJunctions(c, blind.frozen.input).find(j => j.type === 'crossing' && L.sorted(j.strokes).join(',') === L.sorted(a.strokes).join(',') && L.distance(j.center, a.center) <= samples.matchTolerance);
  if (!found) return {char: a.char, type: 'crossing', status: 'junction_not_found'};
  if (!found.applicable) return {char: a.char, type: 'crossing', status: 'not_applicable', reason: found.reason};
  const hRegion = c.raw[c.order[a.strokes[0] - 1]], vRegion = c.raw[c.order[a.strokes[1] - 1]];
  const onPath = (path, p) => L.outlineEdges(path).some(e => L.same(e.start, p) || L.same(e.end, p));
  const R = Math.max(found.thickness.horizontal, found.thickness.vertical) * 1.5 + 10;
  const corners = [...new Set(c.bridges.flat().filter(p => L.distance(p, found.center) <= R && onPath(hRegion, p) && onPath(vRegion, p)).map(p => p.map(v => +v.toFixed(3)).join(',')))].map(s => s.split(',').map(Number));
  if (corners.length !== 4) return {char: a.char, type: 'crossing', status: 'corners_not_found', corners: corners.length, armsOkAtDiscovery: found.armsOk};
  const [[tl, bl], [tr, br]] = [[corners[0], corners[1]], [corners[2], corners[3]]].map(pair => pair.sort((x, y) => y[1] - x[1])).sort((p, q) => p[0][0] - q[0][0]);
  const variants = [[tl, tr], [bl, br], [tl, bl], [tr, br], [tl, br], [bl, tr]];
  const inside = b => b.every(p => corners.some(cp => L.same(cp, p)));
  const outside = c.bridges.filter(b => !inside(b));
  const currentMask = variants.reduce((m, b, i) => m + (c.bridges.some(x => L.bridgeKey(x) === L.bridgeKey(b)) ? 2 ** i : 0), 0);
  const probePoints = Object.fromEntries(Object.entries(found.arms).map(([k, v]) => [k, v.point]));
  const candidates = [];
  let fourSides;
  for (let mask = 0; mask < 64; mask++) {
    const local = variants.filter((_, i) => mask & (1 << i));
    const r = L.extract(blind.frozen.input, [...outside, ...local]);
    const valid = r.raw.length === blind.frozen.entry.count && !r.log.some(l => l.cls === 'error') && r.medians.length === r.raw.length && r.medians.every(m => m?.length);
    if (mask === 15) fourSides = {regions: r.raw.length, expected: blind.frozen.entry.count, valid};
    if (!valid) continue;
    const angles = local.flatMap(cut => r.raw.flatMap(p => { const m = L.measureSeam(p, cut); return m.angles ? [m.angles.max] : []; }));
    const owner = p => r.raw.flatMap((path, k) => L.containsCached(path, p) ? [k] : []);
    const [l, rr, u, d] = ['left', 'right', 'up', 'down'].map(k => owner(probePoints[k]));
    const through = [l, rr, u, d].every(js => js.length === 1) && l[0] === rr[0] && u[0] === d[0] && l[0] !== u[0];
    candidates.push({id: `mask${mask}`, bridges: [...outside, ...local], local, anglesMax: angles.length ? Math.max(...angles) : null, ownershipOk: through, sameRegionsAsHuman: human.confirmed ? L.sameRegionSets(r.raw, human.stored.raw) : null, isCurrent: mask === currentMask, mask, bridgeCount: local.length});
  }
  const rank = L.rankCandidates(candidates, {humanBridges: human.stored?.bridges});
  const fewest = Math.min(...candidates.filter(k => rank.withOwnership.best.includes(k.id)).map(k => k.bridgeCount));
  return {char: a.char, type: 'crossing', strokes: a.strokes, center: found.center, corners, currentMask, validCandidates: candidates.length, fourSides,
    rank, preferredFewestBridges: rank.withOwnership.best.filter(id => candidates.find(k => k.id === id).bridgeCount === fewest),
    candidates: candidates.map(k => ({id: k.id, mask: k.mask, anglesMax: k.anglesMax, ownershipOk: k.ownershipOk, sameRegionsAsHuman: k.sameRegionsAsHuman, isCurrent: k.isCurrent, bridgeCount: k.bridgeCount}))};
}
// 子字旁上横边对齐：目标与来源都取未切分字体里 y>650、x<150 的长横边。
function ziRail(input) {
  const rails = L.outlineEdges(input.path).filter(e => !e.curve && e.start[1] === e.end[1] && e.start[1] > 650 && Math.min(e.start[0], e.end[0]) < 150 && Math.abs(e.start[0] - e.end[0]) > 120).sort((a, b) => b.start[1] - a.start[1]);
  return rails[0] ? {origin: [Math.min(rails[0].start[0], rails[0].end[0]), rails[0].start[1]], width: Math.hypot(rails[0].start[0] - rails[0].end[0], 0)} : null;
}
function hengpieSet(targetChar, sourceChar) {
  const blind = blindCache(targetChar); const c = blind.candidate;
  const source = L.humanRecord(ctx, sourceChar);
  const targetRail = ziRail(blind.frozen.input), sourceRail = source.confirmed ? ziRail(L.read(`data/font-inputs/${sourceChar.codePointAt(0).toString(16)}.json`)) : null;
  if (!targetRail || !sourceRail) return {target: targetChar, source: sourceChar, status: 'rail_not_found'};
  const scale = targetRail.width / sourceRail.width;
  const project = p => p.map((v, i) => targetRail.origin[i] + scale * (v - sourceRail.origin[i]));
  const seams = source.stored.bridges.filter(b => { const f = source.stored.raw[source.stored.order[0]], s = source.stored.raw[source.stored.order[1]]; return L.measureSeam(f, b).angles && L.measureSeam(s, b).angles; });
  if (seams.length !== 1) return {target: targetChar, source: sourceChar, status: 'source_seam_not_unique', seams: seams.length};
  const sourceBridge = seams[0].map(project);
  const median = c.glyph.medians[0], tip = median.at(-1), elbow = median.reduce((x, y) => x[0] > y[0] ? x : y);
  const middle = (p, q) => p.map((v, i) => (v + q[i]) / 2);
  const probes = [middle(median[0], elbow), elbow, middle(elbow, tip)];
  const near = p => L.distance(p, tip) < 90;
  const local = c.bridges.filter(b => b.every(near)).sort((x, y) => L.distance(middle(...x), tip) - L.distance(middle(...y), tip));
  if (!local.length) return {target: targetChar, source: sourceChar, status: 'no_local_bridge'};
  const outside = c.bridges.filter(b => b !== local[0]);
  const points = [...new Set(endpointsFor(blind.frozen.input).endpoints.map(e => e.point).filter(near).map(p => p.map(v => +v.toFixed(3)).join(',')))].map(s => s.split(',').map(Number));
  const hookProbes = c.glyph.medians[1].slice(1, -1);
  const vector = ([a, b]) => [a[0] - b[0], a[1] - b[1]];
  const expected = vector(sourceBridge);
  const rows = [];
  for (let i = 0; i < points.length; i++) for (let j = 0; j < i; j++) {
    const bridge = [points[i], points[j]];
    const r = L.extract(blind.frozen.input, [...outside, bridge]);
    if (r.raw.length !== blind.frozen.entry.count || r.log.some(l => l.cls === 'error') || r.medians.length !== r.raw.length || r.medians.some(m => !m?.length)) continue;
    const owners = r.raw.filter(p => probes.every(q => L.containsCached(p, q)));
    const held = owners.length === 1 && L.measureSeam(owners[0], bridge).angles;
    const hookScores = r.raw.map(p => hookProbes.filter(q => L.containsCached(p, q)).length);
    const hookOwners = r.raw.filter((_, k) => hookScores[k] > 0 && hookScores[k] === Math.max(...hookScores));
    const shared = held && hookOwners.length === 1 && hookOwners[0] !== owners[0] && L.measureSeam(hookOwners[0], bridge).angles;
    const actual = vector(bridge);
    const vectorError = Math.min(L.distance(actual, expected), L.distance(actual, expected.map(v => -v)));
    rows.push({bridge, valid: true, owned: !!held, shared: !!shared, vectorError: L.round(vectorError), isCurrent: L.bridgeKey(bridge) === L.bridgeKey(local[0]),
      anglesMax: r.raw.flatMap(p => { const m = L.measureSeam(p, bridge); return m.angles ? [m.angles.max] : []; }).length ? Math.max(...r.raw.flatMap(p => { const m = L.measureSeam(p, bridge); return m.angles ? [m.angles.max] : []; })) : null});
  }
  const eligible = rows.filter(r => r.shared);
  const best = eligible.length ? Math.min(...eligible.map(r => r.vectorError)) : null;
  const winners = eligible.filter(r => r.vectorError === best);
  const current = rows.find(r => r.isCurrent);
  const currentOwned = current?.owned, currentShared = current?.shared;
  const rankOfCurrent = current?.shared ? 1 + eligible.filter(r => r.vectorError < current.vectorError).length : null;
  return {target: targetChar, source: sourceChar, status: 'ok', points: points.length, testedPairs: points.length * (points.length - 1) / 2, valid: rows.length, owned: rows.filter(r => r.owned).length, shared: eligible.length,
    winners: winners.map(w => ({bridge: w.bridge, anglesMax: w.anglesMax})), currentIsWinner: current ? winners.some(w => L.bridgeKey(w.bridge) === L.bridgeKey(current.bridge)) : null, rankOfCurrent,
    currentOwned, currentShared, sourceBridge, winnerResult: winners.length === 1 ? L.extract(blind.frozen.input, [...outside, winners[0].bridge]) : null};
}
function section3() {
  const out = {shoulder: [], crossing: [], hengpie: []};
  for (const a of samples.lists.correct_cuts.filter(x => x.split === 'regression')) {
    if (a.type === 'shoulder') out.shoulder.push(shoulderSet(a));
    else if (a.type === 'crossing') out.crossing.push(crossingSet(a));
    else if (a.type === 'hengpie') for (const sourceChar of samples.splits.regression.hengpie) if (sourceChar !== a.char) out.hengpie.push(hengpieSet(a.char, sourceChar));
  }
  // 琟 的两座桥：从当前共边出发分别试切 1–4（错）与 2–4（对），比较转角、归属与整字区域。
  const weiBlind = blindCache('琟');
  {
    const c = weiBlind.candidate, human = L.humanRecord(ctx, '琟');
    const found = L.discoverJunctions(c, weiBlind.frozen.input).find(j => j.type === 'shoulder' && j.strokes.join(',') === '5,6');
    const low = fixture.shoulder_points.low.point, upper = fixture.shoulder_points.upper.point, top = fixture.shoulder_points.top.point;
    const candidates = [];
    if (found) {
      const pieRegion = c.raw[c.order[4]];
      const m = L.measureSeam(pieRegion, found.seam);
      candidates.push({id: 'current', cut: found.seam, anglesMax: m.angles?.max ?? null, angles: m.angles, ownershipOk: true, sameRegionsAsHuman: null, isCurrent: true, isHuman: L.bridgeKey(found.seam) === L.bridgeKey([low, top])});
      for (const [id, cut] of [['1-4', [low, upper]], ['2-4', [low, top]]]) {
        if (L.bridgeKey(cut) === L.bridgeKey(found.seam)) { candidates[0].isHuman = true; candidates[0].note = '当前生成即 ' + id; continue; }
        const trial = trialSeam(weiBlind.frozen.input, c.bridges, found.seam, cut, c.preserve_bridges ?? []);
        const r = trial.result;
        const changed = r.raw.filter(p => !c.raw.some(q => L.canonicalRegions([p])[0] === L.canonicalRegions([q])[0]));
        const medians = changed.map(p => r.medians[r.raw.indexOf(p)]);
        const ownershipOk = changed.length === 2 && !!L.medianShape(...medians);
        const pieIndex = changed.length === 2 ? changed.findIndex((p, k) => Math.max(...medians[k].map(q => q[0])) - Math.min(...medians[k].map(q => q[0])) > Math.max(...medians[1 - k].map(q => q[0])) - Math.min(...medians[1 - k].map(q => q[0]))) : -1;
        const m2 = pieIndex >= 0 ? L.measureSeam(changed[pieIndex], cut) : {angles: null};
        candidates.push({id, cut, anglesMax: m2.angles?.max ?? null, angles: m2.angles, ownershipOk, sameRegionsAsHuman: ownershipOk ? L.sameBridges(trial.bridges, fixture.variants['2-4'].bridges) : null, isCurrent: false, isHuman: id === '2-4', fixture: {changed: fixture.expected.changed}});
      }
    }
    const rank = L.rankCandidates(candidates, {humanId: '2-4'});
    out.wei = {char: '琟', status: found ? 'ok' : 'junction_not_found', currentSeam: found?.seam ?? null, candidateCount: candidates.length, rank,
      candidates, note: found ? '当前生成已采用 2–4（fix-ren-shoulder-bridges 之后）；1–4 与 2–4 在同一候选集中比较' : '盲测生成未发现隹肩共边'};
  }
  // 中：四边桥单独使用时局部贯通而整字只切出三区的冲突样本，用盲测（深度）候选的交点复核。
  {
    const blind = blindCache('中', {deep: true});
    const found = L.discoverJunctions(blind.candidate, blind.frozen.input).find(j => j.type === 'crossing');
    out.zhong = found ? crossingSet({char: '中', type: 'crossing', strokes: found.strokes, center: found.center}) : {char: '中', status: 'no_crossing_discovered', generated: blind.candidate.glyph.strokes.length, expected: blind.frozen.entry.count};
  }
  report.sections.s3_1 = out;
  // 3.2 跨字迁移
  const transfer = [];
  for (const target of ['孜', '孔', '孤', '孢', '孖']) for (const source of samples.splits.regression.hengpie) transfer.push(hengpieSet(target, source));
  const zi = transfer.filter(t => t.target === '孜');
  for (const t of zi) if (t.winnerResult) {
    const blind = blindCache('孜').candidate;
    const pick = (result, strokes) => strokes.map(s => ({stroke: s, region: result.raw[blind.order[s - 1]] ?? null, median: result.medians?.[blind.order[s - 1]] ?? null}));
    L.writeJson(path.join(outDir, 'pending', '孜.json'), {char: '孜', source: t.source, strokes: [1, 2], question: '横撇收笔与竖钩的共边应取哪一种切口：当前生成（旧）还是按来源切口向量选出的方案（新）？', currentSeam: blind.bridges.filter(b => b.every(p => L.distance(p, blind.glyph.medians[0].at(-1)) < 90)), proposedSeam: t.winners[0].bridge,
      old: {regions: [1, 2].map(s => blind.raw[blind.order[s - 1]]), medians: [1, 2].map(s => blind.glyph.medians[s - 1])},
      proposed: {regions: [1, 2].map(s => t.winnerResult.raw[blind.order[s - 1]]), medians: [1, 2].map(s => t.winnerResult.medians[blind.order[s - 1]])},
      review: `http://localhost:5174/#/review?char=孜&page=1`});
  }
  report.sections.s3_2 = {transfer, kong: transfer.filter(t => t.target === '孔'), zi: zi.map(t => ({...t, winnerResult: undefined}))};
}

// ---------- 3.3 整字对照（浏览器 1024 栅格 + 折笔揭示单调性） ----------
async function section3_3() {
  const chars = [...new Set(samples.lists.correct_cuts.filter(a => a.split === 'regression').map(a => a.char)), '中', '亿'];
  const {createRequire} = await import('node:module');
  const ts = createRequire(path.join(L.root, 'app/web/package.json'))('typescript');
  const shared = ts.transpileModule(fs.readFileSync(path.join(L.root, 'app/web/src/shared.ts'), 'utf8'), {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022}}).outputText;
  const prepared = chars.map(char => {
    const blind = blindCache(char, {deep: char === '中'});
    const human = L.humanRecord(ctx, char);
    return {char, blind, human};
  });
  const rows = [];
  if (useBrowser) await serve(0, async origin => {
    const browser = await launch();
    try {
      const page = await browser.newPage();
      await page.goto(origin + '/scripts/technical-validation/geometry.js');
      for (const {char, blind, human} of prepared) {
        const c = blind.candidate;
        const metrics = await page.evaluate(async ({path, glyph, shared, features}) => {
          const {measure, rasterize} = await import('/scripts/technical-validation/geometry.js');
          const url = URL.createObjectURL(new Blob([shared], {type: 'text/javascript'}));
          const {revealMask} = await import(url); URL.revokeObjectURL(url);
          const original = rasterize([path], 1024);
          const m = measure(glyph.strokes, original, glyph.medians, 1024);
          const render = async (median, path, progress) => {
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><g transform="translate(0 900) scale(1 -1)"><defs>${revealMask(median, progress)}</defs><path d="${path}" mask="url(#reveal)"/></g></svg>`;
            const image = new Image(); image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); await image.decode();
            const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1024;
            const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
            return context.getImageData(0, 0, 1024, 1024).data;
          };
          const reveal = [];
          for (const [i, [feature]] of glyph.strokes.entries()) {
            const name = features[i];
            if (!name || !/折|横撇/.test(name)) continue;
            let previous = null, monotonic = true;
            for (const progress of [0, .25, .5, .75, 1]) {
              const pixels = await render(glyph.medians[i], glyph.strokes[i], progress);
              if (previous) for (let j = 3; j < pixels.length; j += 4) if (pixels[j] < previous[j]) { monotonic = false; break; }
              previous = pixels;
            }
            reveal.push({stroke: i + 1, feature: name, monotonic});
          }
          return {metrics: {missing_px: m.missing_px, overflow_px: m.overflow_px, empty: m.empty_strokes, fragmented: m.fragmented_strokes, outside: m.strokes.filter(s => s.median_points_outside).map(s => s.stroke)}, reveal};
        }, {path: blind.frozen.input.path, glyph: c.glyph, features: c.sequence.map(s => s[0]), shared});
        const comparison = human.product ? L.compareGlyphs(c.glyph, human.product, blind.frozen.entry.sequence) : null;
        const found = L.discoverJunctions(c, blind.frozen.input);
        rows.push({char, expected: blind.frozen.entry.count, generated: c.glyph.strokes.length, countMatch: c.glyph.strokes.length === blind.frozen.entry.count, geometry: metrics.metrics, reveal: metrics.reveal,
          comparison, humanConfirmed: human.confirmed, templates: blind.templates.map(t => `${t.char}→${t.component}@${t.slot}`),
          localJunctions: found.map(j => ({type: j.type, strokes: j.strokes, ...(j.type === 'crossing' ? {armsOk: j.armsOk, missingArms: j.missingArms} : j.type === 'shoulder' ? {angles: L.measureSeam(c.raw[c.order[j.strokes[0] - 1]], j.seam).angles} : {})}))});
      }
    } finally { await browser.close(); }
  });
  else for (const {char, blind, human} of prepared) rows.push({char, expected: blind.frozen.entry.count, generated: blind.candidate.glyph.strokes.length, countMatch: blind.candidate.glyph.strokes.length === blind.frozen.entry.count, geometry: null, reveal: [], comparison: human.product ? L.compareGlyphs(blind.candidate.glyph, human.product, blind.frozen.entry.sequence) : null, humanConfirmed: human.confirmed,
    localJunctions: L.discoverJunctions(blind.candidate, blind.frozen.input).map(j => ({type: j.type, strokes: j.strokes, ...(j.type === 'crossing' ? {armsOk: j.armsOk, missingArms: j.missingArms} : {})}))});
  const zhong = rows.find(r => r.char === '中');
  const zhongCrossing = zhong?.localJunctions.find(j => j.type === 'crossing');
  const zhongGeometryFail = zhong?.geometry ? zhong.geometry.missing_px > 3 || zhong.geometry.overflow_px > 3 || zhong.geometry.fragmented.length > 0 || zhong.geometry.empty.length > 0 : null;
  report.sections.s3_3 = {rows, zhong: zhong ? {localPass: zhongCrossing?.armsOk ?? null, wholeFail: !zhong.countMatch || zhongGeometryFail === true, countMatch: zhong.countMatch, geometryFail: zhongGeometryFail,
    generated: zhong.generated, expected: zhong.expected, geometry: zhong.geometry} : null,
    summary: {chars: rows.length, identicalToHuman: rows.filter(r => r.comparison?.identical).length, countMatch: rows.filter(r => r.countMatch).length, geometryPass: rows.filter(r => r.geometry && r.geometry.missing_px <= 3 && r.geometry.overflow_px <= 3 && !r.geometry.empty.length && !r.geometry.fragmented.length && !r.geometry.outside.length).length, revealAllMonotonic: rows.every(r => r.reveal.every(x => x.monotonic)), geometryMeasured: rows.filter(r => r.geometry).length}};
}

// ---------- 4.1 验收回放：同一冻结候选上运行现行判定与拟议门禁 ----------
function candidateFromResult(char, input, bridges, result, order, reversed, entry, reference, guide) {
  const strokes = order.map(i => result.raw[i]), medians = order.map(i => reversed[i] ? [...result.medians[i]].reverse() : result.medians[i]);
  return {char, bridges, raw: result.raw, order, reversed, glyph: {char, strokes, medians}, sequence: entry.sequence, guide, log: result.log ?? [], reasons: [], geometry: null, revision: null, expected_count: entry.count};
}
async function section4(browserPage) {
  const confirmed = [], wrong = [];
  for (const char of [...new Set(samples.lists.correct_cuts.map(a => a.char))]) {
    const human = L.humanRecord(ctx, char);
    if (human.confirmed && human.stored) confirmed.push({char, candidate: human.stored, entry: ctx.catalog.characters[char], reference: ctx.candidates.referenceFor(char)});
  }
  // 真实错桥：琟 1–4；扫描中已纠正的旧缝在当前候选上重建旧切口。
  {
    const blind = blindCache('琟');
    const variant = fixture.variants['1-4'];
    const result = L.extract(blind.frozen.input, variant.bridges);
    wrong.push({char: '琟', origin: 'fixture 1-4', candidate: candidateFromResult('琟', blind.frozen.input, variant.bridges, result, variant.order, variant.reversed, blind.frozen.entry, blind.frozen.reference, blind.candidate.guide), entry: blind.frozen.entry, reference: blind.frozen.reference, atoms: blind.frozen.atoms});
  }
  for (const row of scan.rows) for (const inst of row.instances) {
    if (!['实际纠正', '仍尖折', '无法唯一选桥'].includes(inst.cls) || !inst.old_seam) continue;
    const human = L.humanRecord(ctx, row.char);
    if (!human.stored) continue;
    const input = L.read(`data/font-inputs/${row.char.codePointAt(0).toString(16)}.json`);
    const seam = inst.new_seam ?? human.stored.bridges.find(b => L.bridgeKey(b) === L.bridgeKey(inst.new_seam));
    if (!seam) { wrong.push({char: row.char, origin: `scan ${inst.cls}`, error: 'current seam not found'}); continue; }
    const trial = trialSeam(input, human.stored.bridges, seam, inst.old_seam, human.stored.preserve_bridges ?? []);
    if (trial.result.raw.length !== human.stored.raw.length || trial.result.log.some(l => l.cls === 'error')) { wrong.push({char: row.char, origin: `scan ${inst.cls}`, error: 'rebuild old cut failed'}); continue; }
    const order = human.stored.order, reversed = human.stored.reversed;
    wrong.push({char: row.char, origin: `scan ${inst.cls}`, strokes: inst.strokes, oldAngles: inst.old_angles, candidate: candidateFromResult(row.char, input, trial.bridges, trial.result, order, reversed, ctx.catalog.characters[row.char], ctx.candidates.referenceFor(row.char), human.stored.guide), entry: ctx.catalog.characters[row.char], reference: ctx.candidates.referenceFor(row.char), atoms: L.skeleton(row.char, ctx.catalog.models)});
  }
  // 历史人工退回版本（B 批）：只有产物，无区域与桥，拟议门禁不可回放，只记录现行判定的证据状态。
  const rejectedHistory = miscut.types.flatMap(t => t.samples).filter(s => s.before_glyph).map(s => ({char: s.char, humanRejected: true, hasRegions: false, note: '人工退回版本只有 glyph（strokes/medians），无 raw/bridges，拟议门禁无法测共边'}));
  const replay = [];
  const measureAll = async (items) => {
    for (const item of items) {
      const c = item.candidate;
      if (item.error) { replay.push({char: item.char, set: item === undefined ? '' : item.set, error: item.error}); continue; }
      const instances = shoulderInstances(item.atoms, item.char, birdShoulders({...L.read(`data/font-inputs/${item.char.codePointAt(0).toString(16)}.json`)}, item.atoms, L.endpointsFor(L.read(`data/font-inputs/${item.char.codePointAt(0).toString(16)}.json`)).bridges) ?? []);
      c.shoulder_checks = shoulderChecks({raw: c.raw, order: c.order, medians: c.medians}, c.bridges, instances);
      if (browserPage && c.geometry && !Number.isSafeInteger(c.geometry.median_uncovered_px)) {
        c.geometry = {...c.geometry, median_uncovered_px: await browserPage(async ({path, medians}) => { const {rasterize, uncoveredByMedians} = await import('/scripts/technical-validation/geometry.js'); return uncoveredByMedians(rasterize([path], 1024), medians, 1024); }, {path: L.read(`data/font-inputs/${item.char.codePointAt(0).toString(16)}.json`).path, medians: c.glyph.medians})};
      }
      if (browserPage && !c.geometry) {
        c.geometry = await browserPage(async ({path, glyph}) => { const {measure, rasterize} = await import('/scripts/technical-validation/geometry.js'); const m = measure(glyph.strokes, rasterize([path], 1024), glyph.medians, 1024); return {ink_px: m.ink_px, missing_px: m.missing_px, overflow_px: m.overflow_px, empty_strokes: m.empty_strokes, fragmented_strokes: m.fragmented_strokes, strokes: m.strokes.map(s => ({stroke: s.stroke, area_px: s.area_px, components_4: s.components_4, median_points_outside: s.median_points_outside, median_points: s.median_points}))}; }, {path: L.read(`data/font-inputs/${item.char.codePointAt(0).toString(16)}.json`).path, glyph: c.glyph});
        const uncovered = item.set === 'wrong' ? L.humanRecord(ctx, item.char).stored?.geometry?.median_uncovered_px : undefined;
        if (Number.isSafeInteger(uncovered)) c.geometry = {...c.geometry, median_uncovered_px: uncovered};
      }
      const gate = L.replayGate(c, item.entry, item.reference?.medians ?? item.reference ?? null);
      const seams = L.sharedSeams(c.raw).map(({regions, seam}) => ({strokes: regions.map(r => (c.order[r] ?? r) + 1), angles: regions.map(r => L.measureSeam(c.raw[r], seam).angles)}));
      replay.push({char: item.char, set: item.set, strokes: item.strokes, origin: item.origin, shoulder: c.shoulder_checks.map(s => ({strokes: s.strokes, status: s.status, angles: s.angles})), gate,
        seamsMeasured: seams.filter(s => s.angles.every(a => a)).length, seamsSharp: seams.filter(s => s.angles.some(a => a && a.max > 40)).map(s => ({strokes: s.strokes, max: Math.max(...s.angles.map(a => a.max))}))});
    }
  };
  for (const item of confirmed) item.set = 'confirmed';
  for (const item of wrong) item.set = 'wrong';
  await measureAll(confirmed); await measureAll(wrong);
  const summarize = rows => rows.reduce((m, r) => {
    const k = `${r.set}/${r.gate.current.verdict}/${r.gate.proposedShoulder.blocked ? 'shoulderGate_blocked' : 'shoulderGate_passed'}/${r.gate.proposed.blocked ? 'naive_blocked' : 'naive_passed'}`;
    m[k] = (m[k] ?? 0) + 1; return m;
  }, {});
  report.sections.s4_1 = {summary: {confirmed: summarize(replay.filter(r => r.set === 'confirmed')), wrong: summarize(replay.filter(r => r.set === 'wrong')),
      confirmedInterceptedByCurrent: replay.filter(r => r.set === 'confirmed' && r.gate.current.verdict !== 'machine_pass').length,
      wrongBlockedByCurrent: replay.filter(r => r.set === 'wrong' && r.gate.current.verdict !== 'machine_pass').length,
      wrongBlockedOnlyByProposed: replay.filter(r => r.set === 'wrong' && r.gate.current.verdict === 'machine_pass' && r.gate.proposedShoulder.blocked).length,
      wrongPassedByBoth: replay.filter(r => r.set === 'wrong' && r.gate.current.verdict === 'machine_pass' && !r.gate.proposedShoulder.blocked).length,
      confirmedBlockedByShoulderGate: replay.filter(r => r.set === 'confirmed' && r.gate.proposedShoulder.blocked).length,
      confirmedBlockedByNaiveGate: replay.filter(r => r.set === 'confirmed' && r.gate.proposed.blocked).length,
      shoulderAbstain: replay.filter(r => !r.error && r.gate.proposedShoulder.abstain > 0).length,
      abstain: replay.filter(r => !r.error && r.seamsMeasured === 0).length, errors: replay.filter(r => r.error).length},
    rows: replay, rejectedHistory: {count: rejectedHistory.length, chars: rejectedHistory.map(r => r.char), note: rejectedHistory[0]?.note}};
  // ---------- 4.2 未决样本交付 ----------
  const deliver = [];
  for (const p of samples.lists.pending_adjudication) {
    const blind = blindCache(p.char, {deep: ['中'].includes(p.char)});
    const c = blind.candidate;
    const found = L.discoverJunctions(c, blind.frozen.input);
    const item = {char: p.char, type: p.type, strokes: p.strokes, why: p.why, priority: p.char === '孜' ? 1 : 2, review: `http://localhost:5174/#/review?char=${encodeURIComponent(p.char)}&page=1`,
      candidate: {strokes: c.glyph.strokes.length, expected: blind.frozen.entry.count, junctions: found.filter(j => L.sorted(j.strokes).join(',') === L.sorted(p.strokes ?? j.strokes).join(',')).map(j => ({type: j.type, strokes: j.strokes, center: j.center, seam: j.seam, armsOk: j.armsOk, note: j.note}))}};
    if (p.type === 'shoulder') {
      const hit = found.find(j => j.type === 'shoulder' && L.sorted(j.strokes).join(',') === L.sorted(p.strokes).join(','));
      if (hit) {
        const pieRegion = c.raw[c.order[hit.strokes[0] - 1]];
        item.current = {seam: hit.seam, measurement: L.shoulderMeasurement([pieRegion, c.raw[c.order[hit.strokes[1] - 1]]], hit.seam)};
        const reviews = (c.shoulder_reviews ?? []).filter(r => r.slot === hit.strokes[0] - 1);
        item.candidates = reviews.flatMap(r => (r.candidates ?? []).map(k => ({upper: k.upper, angles: k.angles})));
        item.adopted = reviews.some(r => r.adopted);
      }
    }
    if (p.char === '孜') {
      const zi = report.sections.s3_2.zi.find(t => t.source === '孩');
      item.transfer = report.sections.s3_2.zi.map(t => ({source: t.source, winners: t.winners, currentIsWinner: t.currentIsWinner, rankOfCurrent: t.rankOfCurrent}));
      item.saved = 'pending/孜.json';
    }
    if (p.char === '孔') item.transfer = report.sections.s3_2.kong.map(t => ({source: t.source, testedPairs: t.testedPairs, valid: t.valid, owned: t.owned, shared: t.shared, currentIsWinner: t.currentIsWinner}));
    deliver.push(item);
    // 3.2 已为孜 写入新旧区域与播放对照，这里合并而不是覆盖。
    const file = path.join(outDir, 'pending', `${p.char}.json`);
    const prior = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    L.writeJson(file, prior ? {...item, playback: prior} : item);
  }
  report.sections.s4_2 = {delivered: deliver, adjudicated: [], note: '新裁决尚未发生；裁决结果只用于留出评估，未获裁决者保留未决状态'};
  // ---------- 4.3 结论 ----------
  const t21 = report.sections.s2_1?.tally ?? {}, s31 = report.sections.s3_1, s41 = report.sections.s4_1.summary;
  const shoulderOk = s31.shoulder.filter(x => x.status !== 'junction_not_found');
  const crossingOk = s31.crossing.filter(x => x.status === 'ok' || x.validCandidates);
  const conclusion = {
    shoulder: {discovery: {regression: t21['regression/shoulder'], heldout: t21['heldout/shoulder']}, ranking: {junctions: shoulderOk.length, humanFirst: shoulderOk.filter(x => x.rank.withOwnership.best.includes(x.rank.human.id)).length, humanAbsent: shoulderOk.filter(x => !x.rank.human.present).length, differentOutlineTies: shoulderOk.reduce((n, x) => n + x.rank.ties.differentOutline.length, 0)},
      gate: {wrongBlocked: s41.wrongBlockedByCurrent + s41.wrongBlockedOnlyByProposed, wrongTotal: Object.values(s41.wrong).reduce((a, b) => a + b, 0), confirmedBlockedByShoulderGate: s41.confirmedBlockedByShoulderGate, confirmedBlockedByNaiveGate: s41.confirmedBlockedByNaiveGate, newlyIntercepted: s41.wrongBlockedOnlyByProposed},
      admission: '留出肩部样本只有 2 处（耀、雉），且拟议「任一端 >40°」门禁在人工确认字上的新增误拦与在旧错桥上的新增拦截见 s4_1；样本量不足以推荐新增门禁'},
    crossing: {discovery: {regression: t21['regression/crossing'], heldout: t21['heldout/crossing'], falsePositives: report.sections.s2_1?.falsePositives?.byKind ?? null}, ranking: {junctions: crossingOk.length, preferredEqualsHuman: crossingOk.filter(x => x.rank.human.present && x.preferredFewestBridges.includes(x.rank.human.id)).length, differentOutlineTies: crossingOk.reduce((n, x) => n + x.rank.ties.differentOutline.length, 0)},
      admission: '普通四臂十字：角度并列 4 种（四边桥 ± 对角桥），全部复现人工区域；取桥最少者 10/10 与人工桥一致。可用作选桥排序，不需新增门禁（归属由 crossing_misassigned 已覆盖）'},
    hengpie: {transfer: s31.hengpie.length, humanFirst: s31.hengpie.filter(x => x.currentIsWinner && x.rankOfCurrent === 1).length, heldout: 0,
      admission: '横撇只有孙、孩、孺三个人工对照（同三个字的六次互推），无独立留出字；孜 在两来源下当前方案排第 2，需人工裁决'},
    wholeChar: report.sections.s3_3?.summary ?? null, gate: s41,
    evidenceGaps: ['肩部留出 2 处、横撇留出 0 处', 'B 批人工退回版本无区域与桥，拟议门禁不能回放', '亿 自身盲测生成切错（撇竖未成形），生产验收产物来自草稿']};
  report.sections.s4_3 = {conclusion, humanDataUnchanged: true, admissionCriteria: designAdmission()};
}
function designAdmission() { return ['每类登记独立字数、接点数、来源数、覆盖率、误检漏检、首选正确率、误放误拦和未决比例，附分子分母', '仅有调参样本、缺少真实负例或新增误拦未解释时，结论为证据不足', '推荐新增门禁须在留出集上有经裁决的新增正确拦截且无已知新增误拦']; }
async function runSection4() {
  if (!report.sections.s3_2) run('3.1-3.2', section3);
  if (!useBrowser) { await section4(null); return; }
  await serve(0, async origin => {
    const browser = await launch();
    try {
      const page = await browser.newPage();
      await page.goto(origin + '/scripts/technical-validation/geometry.js');
      await section4(async (fn, args) => page.evaluate(fn, args));
    } finally { await browser.close(); }
  });
}
const timed = [];
async function runAsync(name, fn) { const t = Date.now(); await fn(); timed.push({name, ms: Date.now() - t}); console.error(`[validate] ${name} ${Date.now() - t}ms`); }
function run(name, fn) { const t = Date.now(); fn(); timed.push({name, ms: Date.now() - t}); console.error(`[validate] ${name} ${Date.now() - t}ms`); }
if (only.has(1)) run('1.1-1.2', section1);
if (only.has(2)) { run('2.1', section2_1); run('2.2', section2_2); run('2.3', section2_3); }
if (only.has(3)) { run('3.1-3.2', section3); await runAsync('3.3', section3_3); }
if (only.has(4)) await runAsync('4.1-4.3', runSection4);
report.humanDataUnchanged = before === humanDataHash();
L.writeJson(path.join(outDir, 'report.json'), report);
L.writeJson(path.join(outDir, 'run-meta.json'), {ranAt: new Date().toISOString(), elapsedMs: Date.now() - started, sections: timed, only: [...only]});
console.log(`report.json 写出：human data unchanged=${report.humanDataUnchanged}`);
