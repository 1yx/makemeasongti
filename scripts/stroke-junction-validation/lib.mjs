// 接点验证的共用部分：冻结输入、盲测隔离、接点发现、共边转角测量、候选排序与整字对照。
// 只读 data/；任何生成都在内存里完成，不写候选、不写草稿、不改人工记录。
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {candidateDirFor} from '../../app/lib/candidate-dir.mjs';
import {canApprove} from '../../app/lib/review-policy.mjs';
import {strokeWitnessFor} from '../../app/lib/bridges/outline-median.mjs';
import {generate, skeleton} from '../../app/lib/production-core.mjs';
import {extract, endpointsFor} from '../../app/lib/bridge-core.mjs';
import {bridgeKey} from '../../app/lib/bridges/shared.mjs';
import {seamTurn, outlineEdges, shoulderAngles, shoulderVerdict} from '../../app/lib/bridges/ren-shoulder.mjs';
import {misplacedCrossing} from '../../app/lib/bridges/crossing-ownership.mjs';
import {judgeAcceptance, CRITERION_VERSION} from '../../app/lib/bridges/acceptance-judgment.mjs';
import {tool} from '../upstream-vector-validation/tool.mjs';

export const root = fileURLToPath(new URL('../../', import.meta.url));
export const sha = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
export const read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
export const same = (a, b, tol = 0.02) => Math.hypot(a[0] - b[0], a[1] - b[1]) < tol;
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const key = bridge => bridge.map(p => JSON.stringify(p)).sort().join('|');
export const round = n => typeof n === 'number' && Number.isFinite(n) ? +n.toFixed(2) : n;
const sorted = values => [...values].sort();

// 共享目录、字体哈希与候选读取；只在内存里生成，不落盘。
export function validationContext() {
  const ctx = createContext(root, path.join(root, 'data'));
  return {...ctx, candidates: createCandidates(ctx, {canApprove})};
}

// 字形、来源与版本的冻结记录：同一输入重复运行时哈希不变。
export function frozenInput(ctx, char) {
  const code = char.codePointAt(0).toString(16);
  const input = read(`data/font-inputs/${code}.json`);
  const entry = ctx.catalog.characters[char];
  if (!entry) throw Error(`「${char}」不在目录中`);
  const reference = ctx.candidates.referenceFor(char);
  return {char, code, input, entry, models: ctx.catalog.models, reference, atoms: skeleton(char, ctx.catalog.models),
    fingerprint: {font_input: input.hash, path: sha(input.path), sequence: sha(entry.sequence), reference: reference?.sha256 ?? null,
      algorithm: ctx.algorithmHash, criterion: CRITERION_VERSION, catalog: ctx.catalogHash}};
}

// 盲测守卫：目标字自己的草稿、落盘候选、派生模板与产物，以及非人工确认或哈希不符的来源，都不得进入生成输入。
export function blindViolations(ctx, char, {draft = null, templates = [], useStored = false, dataRoot = null} = {}) {
  // dataRoot 仅供测试在隔离副本上注入哈希不符的来源。
  const base = dataRoot ?? root;
  const code = char.codePointAt(0).toString(16);
  const violations = [];
  if (useStored) violations.push({kind: 'stored_candidate', reason: '使用了目标字落盘候选（历史产物或衍生缓存）'});
  if (draft) violations.push({kind: 'target_draft', reason: '使用了目标字草稿'});
  for (let t of templates) {
    // 生产默认的左亻模板由已确认的「亿」派生，不带 char 字段；按其哈希归到亿。
    if (typeof t.char !== 'string' || [...t.char].length !== 1) {
      const ren = ctx.candidates.confirmedLeftRen?.();
      if (ren && ren.sha256 === t.sha256) t = {...t, char: '亿'};
      else { violations.push({kind: 'unconfirmed_source', source: String(t.char), reason: '模板没有可核对的来源字'}); continue; }
    }
    if (t.char === char) violations.push({kind: 'target_template', source: t.char, reason: '模板来源即目标字'});
    const sc = t.char.codePointAt(0).toString(16);
    // 存档候选目录跨工作区共用（candidate-dir.mjs）：没有另指数据目录时按解析出来的真实路径读，不读本工作区 data/auto 里那份旧拷贝
    const locate = file => !dataRoot && file.startsWith('data/auto/') ? path.join(candidateDirFor(root, path.join(root, 'data')), path.basename(file)) : path.join(base, file);
    const load = file => { const f = locate(file); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
    const review = load(`data/reviews/${sc}.json`);
    const product = load(`data/reviewed/${t.char}.json`);
    const stored = load(`data/auto/${sc}.json`);
    if (!review || review.confirmed !== true || !['reviewed_pass', 'automatic_pass'].includes(review.decision))
      violations.push({kind: 'unconfirmed_source', source: t.char, reason: '来源没有人工确认记录'});
    else if (!product || sha(product) !== review.glyph_sha256 || !stored || sha(stored.glyph) !== review.glyph_sha256 || stored.font_sha256 !== ctx.fontHashes[stored.font_file])
      violations.push({kind: 'source_hash_mismatch', source: t.char, reason: '来源产物、候选或字体哈希与人工确认记录不符'});
  }
  return violations;
}

// 普通生成入口的冷启动：不带草稿、不带目标字落盘候选，只用允许的独立来源。
export function blindGenerate(ctx, char, {sources = 'independent', templates = null, deep = false} = {}) {
  const frozen = frozenInput(ctx, char);
  // 由目标字自身派生的模板（如目标就是默认亻来源「亿」）属于泄漏，生成前剔除并记录。
  const ren = ctx.candidates.confirmedLeftRen?.();
  const sourceOf = t => typeof t.char === 'string' ? t.char : ren && ren.sha256 === t.sha256 ? '亿' : null;
  const all = templates ?? (sources === 'independent' ? ctx.candidates.automaticComponentsFor(char) : []);
  const excluded = all.filter(t => sourceOf(t) === char).map(t => ({component: t.component, slot: t.slot, reason: '模板来源即目标字'}));
  const allowed = all.filter(t => sourceOf(t) !== char);
  const violations = blindViolations(ctx, char, {templates: allowed, useStored: false});
  if (violations.length) throw Error(`盲测拒绝泄漏：${violations.map(v => v.reason).join('；')}`);
  const input = {...frozen.input, expected_count: frozen.entry.count, ...(deep ? {deep_recovery: true} : {})};
  const candidate = generate(input, frozen.entry, frozen.models, null, ctx.candidates.confirmedBi(), frozen.reference, allowed);
  return {candidate, frozen, excluded, templates: allowed.map(t => ({char: sourceOf(t), component: t.component, slot: t.slot, sourceSlot: t.sourceSlot, sha256: t.sha256}))};
}

// 区域包含（偶奇规则）。
export function contains(path, point) {
  return tool.svg.convertSVGPathToPaths(path).filter(ring => tool.svg.polygonContainsPoint(tool.svg.getPolygonApproximation(ring, 2), point)).length % 2 === 1;
}
const containsCache = new Map();
export function containsCached(path, point) {
  if (!containsCache.has(path)) containsCache.set(path, tool.svg.convertSVGPathToPaths(path).map(ring => tool.svg.getPolygonApproximation(ring, 2)));
  return containsCache.get(path).filter(poly => tool.svg.polygonContainsPoint(poly, point)).length % 2 === 1;
}
const onPath = (path, p) => outlineEdges(path).some(e => same(e.start, p) || same(e.end, p));
// 两个区域当前共用的桥：两端都在两个区域路径上。
export function sharedSeams(raw) {
  const seams = [];
  for (let a = 0; a < raw.length; a++) for (let b = a + 1; b < raw.length; b++) {
    const edgesA = outlineEdges(raw[a]);
    for (const e of edgesA) {
      const p = [e.start, e.end].sort((x, y) => y[1] - x[1]);
      if (!onPath(raw[b], p[0]) || !onPath(raw[b], p[1])) continue;
      // 两区域确实各有一条边是这条线段。
      if (!outlineEdges(raw[b]).some(f => same(f.start, p[0]) && same(f.end, p[1]) || same(f.start, p[1]) && same(f.end, p[0]))) continue;
      seams.push({regions: [a, b], seam: p});
    }
  }
  return seams;
}

// 笔画中线形状：撇从右上向左下且横纵跨度都超过 80；竖高超过 80 且横向漂移小于高度三成（与 ren-shoulder-apply 一致）。
export function medianShape(pie, shu) {
  if (!pie || !shu || pie.length < 2 || shu.length < 2) return null;
  const forward = m => { for (let k = 1; k < m.length; k++) if (m[k][0] > m[k - 1][0] + 2) return false; return m[0][0] > m.at(-1)[0] + 80 && m[0][1] > m.at(-1)[1] + 80; };
  const pieDir = forward(pie) ? true : forward([...pie].reverse()) ? false : null;
  const upright = m => { const span = Math.abs(m[0][1] - m.at(-1)[1]); return span > 80 && Math.abs(m[0][0] - m.at(-1)[0]) < span * 0.3; };
  const shuDir = upright(shu) ? true : upright([...shu].reverse()) ? false : null;
  return pieDir === null || shuDir === null ? null : [pieDir, shuDir];
}

// 从生成结果发现接点：只看区域、桥、中线与规范笔名，不使用人工桥。
//   shoulder：相邻两笔（撇、竖）区域共用一条边；
//   hengpie：横撇与紧随的竖钩共用一条边，且共边中点靠近横撇中线末端 90 单位内；
//   crossing：横与竖／竖钩中线相交，交点两侧各取墨迹内采样点核对四臂归属。
export function discoverJunctions(candidate, input) {
  const {raw, order, glyph, sequence} = candidate;
  const regionOf = stroke => order[stroke];
  const out = [];
  const seams = sharedSeams(raw);
  for (const {regions, seam} of seams) {
    const strokes = regions.map(r => order.indexOf(r)).sort((a, b) => a - b);
    const [i, j] = strokes;
    // 笔数不符时区域数多于规范笔数，超出序列的区域不参与接点判断。
    if (strokes.some(s => s < 0) || !sequence[i] || !sequence[j]) continue;
    const [f1, f2] = [sequence[i][0], sequence[j][0]];
    const shape = medianShape(glyph.medians[i], glyph.medians[j]);
    if (j === i + 1 && shape && ((f1 === '撇' && f2 === '竖') || (f1 === '竖' && f2 === '撇'))) {
      const [pieStroke, shuStroke] = f1 === '撇' ? [i, j] : [j, i];
      out.push({type: 'shoulder', strokes: [pieStroke + 1, shuStroke + 1], seam, center: [(seam[0][0] + seam[1][0]) / 2, (seam[0][1] + seam[1][1]) / 2]});
    } else if (j === i + 1 && f1 === '横撇' && f2 === '竖钩') {
      const tip = glyph.medians[i].at(-1), mid = [(seam[0][0] + seam[1][0]) / 2, (seam[0][1] + seam[1][1]) / 2];
      if (distance(tip, mid) <= 90) out.push({type: 'hengpie', strokes: [i + 1, j + 1], seam, center: mid, tipDistance: round(distance(tip, mid))});
    }
  }
  for (const [i, [f1]] of sequence.entries()) {
    if (!['横', '竖折'].includes(f1)) continue;
    const h = glyph.medians[i];
    if (!h?.length) continue;
    for (const [j, [f2]] of sequence.entries()) {
      if (i === j || !['竖', '竖钩', '撇'].includes(f2)) continue;
      const v = glyph.medians[j];
      if (!v?.length) continue;
      const hit = medianCrossing(h, v);
      if (!hit) continue;
      const arms = armProbes(candidate, input, i, j, hit);
      out.push({type: 'crossing', strokes: [i + 1, j + 1], center: [round(hit[0]), round(hit[1])], ...arms});
    }
  }
  return out.sort((a, b) => a.strokes[0] - b.strokes[0] || a.strokes[1] - b.strokes[1] || a.type.localeCompare(b.type));
}
export function medianCrossing(h, v) {
  let best = null;
  for (let a = 0; a < h.length - 1; a++) for (let b = 0; b < v.length - 1; b++) {
    const p = segmentCrossing(h[a], h[a + 1], v[b], v[b + 1]);
    if (p && (!best || p[2] < best[2])) best = p;
  }
  return best ? [best[0], best[1]] : null;
}
function segmentCrossing(p1, p2, p3, p4) {
  const d1 = [p2[0] - p1[0], p2[1] - p1[1]], d2 = [p4[0] - p3[0], p4[1] - p3[1]];
  const den = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((p3[0] - p1[0]) * d2[1] - (p3[1] - p1[1]) * d2[0]) / den, u = ((p3[0] - p1[0]) * d1[1] - (p3[1] - p1[1]) * d1[0]) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return [p1[0] + t * d1[0], p1[1] + t * d1[1], t];
}
// 横／竖在交点处的局部厚度，用区域轮廓在该轴上的跨度估计。
export function spansAt(path, level, axis = 'y') {
  const hits = [];
  for (const {start, end, control} of outlineEdges(path)) {
    let a = start;
    const steps = control ? 12 : 1;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, u = 1 - t;
      const b = i === steps ? end : control ? [u * u * start[0] + 2 * u * t * control[0] + t * t * end[0], u * u * start[1] + 2 * u * t * control[1] + t * t * end[1]] : [u * start[0] + t * end[0], u * start[1] + t * end[1]];
      const ka = axis === 'y' ? a[1] : a[0], kb = axis === 'y' ? b[1] : b[0], va = axis === 'y' ? a[0] : a[1], vb = axis === 'y' ? b[0] : b[1];
      if ((ka > level) !== (kb > level)) hits.push(va + (level - ka) * (vb - va) / (kb - ka));
      a = b;
    }
  }
  return hits.sort((x, y) => x - y).flatMap((l, i) => i % 2 ? [] : [[l, hits[i + 1]]]);
}
// 沿中线折线从 from 点（在线上）向参数正／反方向走 dist 的点。
export function pointAlong(median, from, dist, sign) {
  // 先找 from 在折线上的最近位置。
  let best = {d: Infinity, seg: 0, t: 0, pt: null};
  for (let k = 0; k < median.length - 1; k++) {
    const [a, b] = [median[k], median[k + 1]], d = [b[0] - a[0], b[1] - a[1]], len = Math.hypot(...d) || 1;
    const t = Math.max(0, Math.min(1, ((from[0] - a[0]) * d[0] + (from[1] - a[1]) * d[1]) / (len * len)));
    const p = [a[0] + t * d[0], a[1] + t * d[1]], dd = distance(p, from);
    if (dd < best.d) best = {d: dd, seg: k, t, pt: p};
  }
  let remaining = dist, k = best.seg, t = best.t, at = best.pt;
  const step = () => {
    const dir = sign > 0 ? 1 : -1;
    while (remaining > 1e-6) {
      const [a, b] = [median[k], median[k + 1]], len = distance(a, b);
      const avail = dir > 0 ? (1 - t) * len : t * len;
      if (avail >= remaining) { t += dir * remaining / len; return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]; }
      remaining -= avail;
      if (dir > 0) { if (k + 2 >= median.length) return median.at(-1); k++; t = 0; } else { if (k === 0) return median[0]; t = 1; k--; }
    }
    return at;
  };
  return step();
}
// 笔画在交点附近的厚度：沿中线在交点两侧 1/4 处垂直于中线取轮廓跨度，取含中线点的跨度。
export function strokeThickness(region, median, center) {
  const along = [0.25, 0.5, 0.75].map(f => {
    const total = median.slice(1).reduce((sum, p, k) => sum + distance(p, median[k]), 0);
    return pointAlong(median, center, total * f, 1);
  });
  const spans = along.map(p => {
    // 横向笔画在给定 x 处取纵向跨度（spansAt 的 level 为 x 轴），纵向笔画在给定 y 处取横向跨度。
    const horizontal = Math.abs(median.at(-1)[0] - median[0][0]) >= Math.abs(median.at(-1)[1] - median[0][1]);
    const level = horizontal ? p[0] : p[1], probe = horizontal ? p[1] : p[0];
    const list = spansAt(region, level, horizontal ? 'x' : 'y');
    const hit = list.find(([l, r]) => l <= probe && probe <= r);
    return hit ? hit[1] - hit[0] : null;
  }).filter(v => v != null).sort((x, y) => x - y);
  return spans.length ? spans[Math.floor(spans.length / 2)] : null;
}
function armProbes(candidate, input, i, j, center) {
  const {raw, order, glyph} = candidate;
  const hRegion = raw[order[i]], vRegion = raw[order[j]];
  const hThickness = strokeThickness(hRegion, glyph.medians[i], center), vThickness = strokeThickness(vRegion, glyph.medians[j], center);
  if (!hThickness || !vThickness) return {applicable: false, reason: '交点附近测不到笔画厚度'};
  // 探针从另一笔半厚之外起，沿本笔中线向外每 4 单位试探，取第一个只落在一个区域内的位置；最多外推 40 单位。
  const owners = {};
  const probeDist = {};
  for (const [name, median, sign, other] of [['left', glyph.medians[i], -1, vThickness], ['right', glyph.medians[i], 1, vThickness], ['up', glyph.medians[j], 1, hThickness], ['down', glyph.medians[j], -1, hThickness]]) {
    let chosen = null;
    for (let extra = 6; extra <= 46 && !chosen; extra += 4) {
      const p = pointAlong(median, center, other / 2 + extra, sign);
      const inInk = containsCached(input.path, p);
      const regions = inInk ? raw.flatMap((path, k) => containsCached(path, p) ? [order.indexOf(k) + 1] : []) : [];
      if (!inInk || regions.length === 1) chosen = {point: p.map(Math.round), inInk, regions, distance: round(other / 2 + extra)};
    }
    if (!chosen) { const p = pointAlong(median, center, other / 2 + 46, sign); chosen = {point: p.map(Math.round), inInk: containsCached(input.path, p), regions: containsCached(input.path, p) ? raw.flatMap((path, k) => containsCached(path, p) ? [order.indexOf(k) + 1] : []) : [], distance: round(other / 2 + 46), ambiguous: true}; }
    owners[name] = chosen; probeDist[name] = chosen.distance;
  }
  const hStroke = i + 1, vStroke = j + 1;
  const armsOk = owners.left.regions.length === 1 && owners.right.regions.length === 1 && owners.left.regions[0] === hStroke && owners.right.regions[0] === hStroke &&
    owners.up.regions.length === 1 && owners.down.regions.length === 1 && owners.up.regions[0] === vStroke && owners.down.regions[0] === vStroke;
  const missing = Object.entries(owners).filter(([, o]) => !o.inInk).map(([k]) => k);
  return {applicable: true, arms: owners, armsOk, missingArms: missing, probeDistances: probeDist, thickness: {horizontal: round(hThickness), vertical: round(vThickness)},
    slanted: candidate.sequence[j][0] === '撇', note: missing.length ? `探针落在墨迹外：${missing.join('、')}` : !armsOk ? '四臂未各自独属横、竖两笔' : '四臂分属两笔'};
}

// 共边两端的切线转角（撇区域上端／下端）；测量不到时返回 null 并给原因。
export function measureSeam(path, seam) {
  const join = seamTurn(path, seam);
  if (!join) return {angles: null, reason: '共边未出现在区域路径上'};
  const pick = list => list && list.length === 1 ? list[0].angle : list?.length ? Math.min(...list.map(x => x.angle ?? Infinity)) : null;
  const upper = pick(join.upper), lower = pick(join.lower);
  if (upper == null || lower == null) return {angles: null, reason: '切线退化（共边端点无相邻边）'};
  return {angles: {upper: round(upper), lower: round(lower), max: round(Math.max(upper, lower))}, reason: null};
}
export function shoulderMeasurement(paths, seam) {
  const angles = shoulderAngles(paths, seam);
  return {...shoulderVerdict(angles), angles: angles?.pie ? {upper: round(angles.pie.upper), lower: round(angles.pie.lower)} : null};
}

// 人工记录：目标字的草稿、落盘候选、验收与产物，只在预测冻结后用于核对。
// 人工记录默认从仓库的 data/ 读；测试可传入隔离的数据根（目录布局同 data/：reviews/ auto/ reviewed/ bridges/），用来在固定快照上复现。
export function humanRecord(ctx, char, {dataRoot = null} = {}) {
  const base = dataRoot ?? path.join(root, 'data');
  const code = char.codePointAt(0).toString(16);
  const load = file => fs.existsSync(path.join(base, file)) ? JSON.parse(fs.readFileSync(path.join(base, file), 'utf8')) : null;
  const review = load(`reviews/${code}.json`);
  const stored = load(`auto/${code}.json`);
  const product = load(`reviewed/${char}.json`);
  const draft = load(`bridges/wenjin-${code}.json`);
  const confirmed = !!review?.confirmed && ['reviewed_pass', 'automatic_pass'].includes(review.decision) && product && sha(product) === review.glyph_sha256;
  return {char, review, stored, product, draft, confirmed, revision: review?.revision ?? null, glyphSha: review?.glyph_sha256 ?? null,
    needsFix: review?.decision === 'needs_review', rejectedRevision: review?.decision === 'needs_review' ? review.revision : null};
}

// 留出十字样本的候选字（B 批，人工确认的 ⿰ 字）；freeze-samples.mjs 与 snapshot-input.mjs 共用，避免两处漂移。
export const HELDOUT_CROSSING_CANDIDATES = '辉飙朔衄斠斶牁牂牌牖矜缺罐群翀肄肆臻艴蠲赖赜赭辣雠静飧馘馞馥馧魏麒麟麸麹黻黼齉𬌗所斜斟斯新棘歧氓瓴瓻甑甗甥疏皕胡虤融谿豨赧赫靛韧韫韬鸵勒勃劝贸则贝印卯即却卸叩';
// 一对一匹配冻结容差：类型相同、涉及笔号相同，接点位置距离不超过 tol（设计要求在留出评估前固定）。
export const MATCH_TOLERANCE = 24;
export function matchJunctions(found, annotated, tol = MATCH_TOLERANCE) {
  const used = new Set(), rows = [];
  for (const a of annotated) {
    const hit = found.find(f => !used.has(f) && f.type === a.type && sorted(f.strokes).join(',') === sorted(a.strokes).join(',') && distance(f.center, a.center) <= tol);
    if (hit) used.add(hit);
    rows.push({annotation: a, status: hit ? 'hit' : 'miss', matched: hit ?? null,
      nearest: hit ? null : nearestOfType(found, a)});
  }
  const falsePositives = found.filter(f => !used.has(f)).map(f => ({...f, nearestAnnotation: nearestAnnotation(f, annotated)}));
  return {hits: rows.filter(r => r.status === 'hit').length, misses: rows.filter(r => r.status === 'miss').map(r => r.annotation), falsePositives};
}
function nearestOfType(found, a) {
  const sameType = found.filter(f => f.type === a.type);
  const near = sameType.map(f => ({f, d: distance(f.center, a.center)})).sort((x, y) => x.d - y.d)[0];
  const wrongType = found.filter(f => f.type !== a.type).map(f => ({f, d: distance(f.center, a.center)})).sort((x, y) => x.d - y.d)[0];
  return {
    sameTypeNearest: near ? {strokes: near.f.strokes, distance: round(near.d), strokesMatch: sorted(near.f.strokes).join(',') === sorted(a.strokes).join(',')} : null,
    wrongTypeNearest: wrongType && wrongType.d <= MATCH_TOLERANCE * 4 ? {type: wrongType.f.type, strokes: wrongType.f.strokes, distance: round(wrongType.d)} : null,
  };
}
function nearestAnnotation(f, annotated) {
  const near = annotated.map(a => ({a, d: distance(f.center, a.center)})).sort((x, y) => x.d - y.d)[0];
  return near ? {type: near.a.type, strokes: near.a.strokes, distance: round(near.d)} : null;
}

// 候选排序：当前方案、单角度、加接点归属。候选须带 {bridges, result, anglesMax, ownershipOk, sameRegionsAsHuman}。
export function rankCandidates(candidates, {humanBridges = null, humanId = null} = {}) {
  const measured = candidates.filter(c => c.anglesMax != null);
  const min = rows => rows.length ? Math.min(...rows.map(c => c.anglesMax)) : null;
  const angleOnly = min(measured);
  const owned = measured.filter(c => c.ownershipOk);
  const withOwnership = min(owned);
  const tie = (rows, value) => value == null ? [] : rows.filter(c => c.anglesMax <= value + 1e-6).map(c => c.id);
  const human = humanId ? candidates.find(c => c.id === humanId) : humanBridges ? candidates.find(c => sameBridges(c.bridges, humanBridges)) : null;
  const current = candidates.find(c => c.current) ?? null;
  const geometricTies = tie(measured, angleOnly).filter(id => human && candidates.find(c => c.id === id)?.sameRegionsAsHuman);
  const differentTies = tie(measured, angleOnly).filter(id => human && !candidates.find(c => c.id === id)?.sameRegionsAsHuman);
  return {
    current: current ? {id: current.id, equalsHuman: human ? current.id === human.id : null} : null,
    angleOnly: {best: tie(measured, angleOnly), value: round(angleOnly)},
    withOwnership: {best: tie(owned, withOwnership), value: round(withOwnership), eligible: owned.length},
    ties: {geometricEquivalent: geometricTies, differentOutline: differentTies},
    human: human ? {id: human.id, present: true, angleRank: human.anglesMax == null ? null : 1 + measured.filter(c => c.anglesMax < human.anglesMax).length,
      ownershipRank: human.ownershipOk ? 1 + owned.filter(c => c.anglesMax < human.anglesMax).length : null} : {present: false},
    unmeasured: candidates.filter(c => c.anglesMax == null).map(c => c.id),
  };
}
export function sameBridges(a, b) {
  const k = bridges => bridges.map(bridgeKey).sort();
  return JSON.stringify(k(a)) === JSON.stringify(k(b));
}

// 整字对照：逐笔轮廓、笔顺、有向中线；首处偏差与受影响邻笔。
export function compareGlyphs(generated, human, sequence) {
  const n = Math.min(generated.strokes.length, human.strokes.length);
  const rows = [];
  for (let i = 0; i < n; i++) {
    const outline = generated.strokes[i] === human.strokes[i];
    const median = JSON.stringify(generated.medians[i]) === JSON.stringify(human.medians[i]);
    const reversed = !median && JSON.stringify([...generated.medians[i]].reverse()) === JSON.stringify(human.medians[i]);
    if (!outline || !median) rows.push({stroke: i + 1, feature: sequence[i]?.[0], outline, median, reversed, elsewhere: human.strokes.indexOf(generated.strokes[i])});
  }
  const first = rows[0] ?? null;
  const affected = first ? [first.stroke - 1, first.stroke, first.stroke + 1].filter(s => s >= 1 && s <= n) : [];
  return {countGenerated: generated.strokes.length, countHuman: human.strokes.length, countMatch: generated.strokes.length === human.strokes.length,
    differences: rows, firstDifference: first, affectedNeighbors: affected, identical: !rows.length && generated.strokes.length === human.strokes.length};
}

// 自动验收回放：同一冻结候选上运行现行判定与两种拟议门禁——全字任一共边端转角超过阈值（naive），以及只看撇竖接缝（shoulder）。
export function replayGate(candidate, entry, reference, proposal = {limit: 40}) {
  const current = judgeAcceptance({char: candidate.char, glyph: candidate.glyph, sequence: entry.sequence, geometry: candidate.geometry, reasons: (candidate.reasons ?? []).filter(r => r !== 'candidate_outdated'),
    log: candidate.log, reference, guide: candidate.guide, revision: candidate.revision,
    // 区域鼓包见证按候选当前的轮廓与中线算（OpenSpec median-bridge-witness），与生产入口同口径
    stroke_witness: strokeWitnessFor(candidate.glyph?.strokes, candidate.glyph?.medians, entry.sequence),
    shoulder_checks: candidate.shoulder_checks, atoms: null});
  const seams = sharedSeams(candidate.raw ?? []).map(({regions, seam}) => {
    const strokes = regions.map(r => (candidate.order?.[r] ?? r) + 1);
    const angles = regions.map(r => measureSeam(candidate.raw[r], seam).angles);
    return {strokes, seam, angles};
  });
  const sharp = seams.filter(s => s.angles.some(a => a && a.max > proposal.limit));
  const checks = candidate.shoulder_checks ?? [];
  const shoulderMeasured = checks.filter(c => c.angles && c.angles.upper != null && c.angles.lower != null);
  const shoulderSharp = shoulderMeasured.filter(c => Math.max(c.angles.upper, c.angles.lower) > proposal.limit);
  return {current: {verdict: current.verdict, reasons: current.reasons, blocking: current.blocking, suspect: current.suspect_strokes},
    proposed: {limit: proposal.limit, sharpSeams: sharp.map(s => ({strokes: s.strokes, max: Math.max(...s.angles.map(a => a?.max ?? -1))})), blocked: sharp.length > 0, measured: seams.filter(s => s.angles.every(a => a)).length},
    proposedShoulder: {limit: proposal.limit, instances: checks.length, measured: shoulderMeasured.length, abstain: checks.length - shoulderMeasured.length,
      sharp: shoulderSharp.map(c => ({strokes: c.strokes, max: Math.max(c.angles.upper, c.angles.lower)})), blocked: shoulderSharp.length > 0 || checks.some(c => c.status === 'insufficient')},
    crossing: misplacedCrossing(candidate.glyph, entry.sequence)};
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify(value, null, 1) + '\n');
}
export {generate, extract, endpointsFor, seamTurn, outlineEdges, shoulderAngles, shoulderVerdict, misplacedCrossing, judgeAcceptance, CRITERION_VERSION, bridgeKey, skeleton, tool, sorted};

// 路径反向：按相反绕向重建 SVG 路径（闭合区域）。
export function reversePath(path) {
  const edges = outlineEdges(path);
  if (!edges.length) return path;
  // 上游解析器要求命令字母后有空格。
  const parts = edges.slice().reverse().map(e => e.curve ? ` Q ${e.control[0]} ${e.control[1]} ${e.start[0]} ${e.start[1]}` : ` L ${e.start[0]} ${e.start[1]}`);
  return `M ${edges.at(-1).end[0]} ${edges.at(-1).end[1]}` + parts.join('') + ' Z';
}
// 让经过某点的边退化为「控制点与起点重合」的二次曲线，用于切线退化测试。
export function degenerateAt(path, point) {
  const edges = outlineEdges(path);
  const out = [];
  for (const e of edges) {
    const hit = same(e.start, point, 0.05) || same(e.end, point, 0.05);
    if (hit && !e.curve) out.push({start: e.start, end: e.end, curve: true, control: [...e.start]});
    else out.push(e);
  }
  const parts = out.map(e => e.curve ? ` Q ${e.control[0]} ${e.control[1]} ${e.end[0]} ${e.end[1]}` : ` L ${e.end[0]} ${e.end[1]}`);
  return `M ${out[0].start[0]} ${out[0].start[1]}` + parts.join('') + ' Z';
}
export function scalePath(path, factor, center) {
  const map = p => [center[0] + (p[0] - center[0]) * factor, center[1] + (p[1] - center[1]) * factor];
  const edges = outlineEdges(path);
  const parts = edges.map(e => e.curve ? ` Q ${map(e.control).join(' ')} ${map(e.end).join(' ')}` : ` L ${map(e.end).join(' ')}`);
  return `M ${map(edges[0].start).join(' ')}` + parts.join('') + ' Z';
}
// 区域集合的规范比较（忽略区域顺序与起点轮转）。
export function canonicalRegions(raw) {
  return raw.map(path => outlineEdges(path).map(e => [e.start, e.end, e.control].map(x => x ? x.map(v => v.toFixed(2)).join(',') : '-').join('>')).sort().join('|')).sort();
}
export function sameRegionSets(a, b) {
  const x = canonicalRegions(a), y = canonicalRegions(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}
