// 人工草稿与默认路径的逐笔对照（只读）：对有人工草稿的字在内存重跑默认路径（同 generate-memory.mjs：不带草稿、带自动部件模板），
// 与人工验收产物（data/auto 落盘候选的桥集与中线）比较，列出桥集差异并归类——后加桥替换原生短切刀（共用端点、|原生| ≤ |后加|/2.5）、
// 跨交点连桥（两端落在相距超过 40 的两个原生端点簇）、二选一（默认与人工在同一端点各取一条切刀，另两端之间也有切刀时围成三角）、方向、对应、逐笔中线距离。
//   node scripts/candidate-inspection/draft-diff.mjs 字… [--verbose] [--json 文件]
//   node scripts/candidate-inspection/draft-diff.mjs --all-drafts [--jobs N] [--json 文件]      data/bridges 全部草稿字并汇总
//   node scripts/candidate-inspection/draft-diff.mjs --stored 字…|@字表 [--json 文件]          只对落盘候选的桥集量两种特征（量测用，不重跑）
// 逐笔中线距离 = 各自重采样 24 点后的 Hausdorff 距离；方向按同序／倒序平均距离判同／反。完成标准：每笔距离 ≤10、方向同、对应到人工同序号笔。
// complete-stroke-junction-cuts 的三种特征也在这里量：三角二选一按位置（亻肩／竖挂斜／竖尖伸出斜笔／其它，junction-cuts.mjs）、两笔并成一块处
// 未被采用的原生凹角端点对（相距 ≤60、连线在并块里、补上后两笔分开）、跨过已切交点的长桥（与 ≥2 条仍保留的原生切刀共端点、另一端在别的端点簇）。
// 全部在内存中完成，不写候选、草稿、验收记录。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {generate} from '../../app/lib/production-core.mjs';
import {endpointsFor, extract} from '../../app/lib/bridge-core.mjs';
import {distance, resample, fit} from '../../app/lib/bridges/shared.mjs';
import {nativeTriangles, adjacentStrokes, trianglePosition, unusedCornerPairs, longBridgesOverCutJunction} from '../../app/lib/bridges/junction-cuts.mjs';
import {componentTree, strokeNodes} from '../../app/lib/stroke-prior.mjs';
import {turns} from '../../app/lib/bridges/stroke-shape.mjs';
import {ctx, candidates, read, parseArgs, charlist, codeOf, autoFile, root, polygons, within, bounds} from './lib.mjs';

export const RATIO = 2.5;
export const CLUSTER = 40;
export const TOLERANCE = 10;
const MATCH = 1.5;

const len = b => distance(b[0], b[1]);
const sameBridge = (a, b) => [[0, 0], [0, 1]].some(([i, j]) => distance(a[i], b[j]) < MATCH && distance(a[1 - i], b[1 - j]) < MATCH);
const sameSet = (a, b) => a.length === b.length && a.every(x => b.some(y => sameBridge(x, y)));
const sharesEndpoint = (a, b) => a.some(p => b.some(q => distance(p, q) < MATCH));
const fmt = p => p.map(v => +v.toFixed(1)).join(',');
const fmtB = b => `${fmt(b[0])}→${fmt(b[1])}`;
const polylineLength = m => m.slice(1).reduce((s, p, i) => s + distance(p, m[i]), 0);
const hausdorff = (x, y) => Math.max(...x.map(p => Math.min(...y.map(q => distance(p, q)))), ...y.map(p => Math.min(...x.map(q => distance(p, q)))));
const meanOrdered = (x, y) => x.reduce((s, p, i) => s + distance(p, y[i]), 0) / x.length;

// 逐笔中线距离：各自重采样后点的 Hausdorff 距离；方向按同序与倒序的平均距离比较，倒序明显更近即「反」。中线不足两点时不比。
export function strokeDistance(a, b) {
  if (!a || !b || a.length < 2 || b.length < 2) return null;
  const x = resample(a), y = resample(b);
  const forward = meanOrdered(x, y), backward = meanOrdered([...x].reverse(), y);
  return {gap: hausdorff(x, y), reversed: backward < forward, forward, backward};
}

// 原生端点按半径聚簇（并查集）；不在任何簇里的点自成一族，簇号带坐标以便区分。
export function endpointClusters(native) {
  const pts = native.flat();
  const parent = pts.map((_, i) => i);
  const find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) if (distance(pts[i], pts[j]) < CLUSTER) parent[find(i)] = find(j);
  return p => { const k = pts.findIndex(q => distance(p, q) < CLUSTER); return k < 0 ? `~${fmt(p)}` : find(k); };
}

// 桥集特征（design D3）：后加桥 b 与一条被弃用的原生桥共用端点且 |原生| ≤ |b|/RATIO（替换原生短切刀），或 b 的两端分属两个端点簇（跨交点连桥）。
export function bridgeFeatures(bridges, native) {
  const dropped = native.filter(n => !bridges.some(b => sameBridge(b, n)));
  const clusterOf = endpointClusters(native);
  const added = bridges.filter(b => !native.some(n => sameBridge(b, n)));
  const hits = [];
  for (const b of added) {
    const drops = dropped.filter(n => sharesEndpoint(n, b));
    const replaces = drops.filter(n => len(n) <= len(b) / RATIO);
    const clusters = [clusterOf(b[0]), clusterOf(b[1])];
    const crosses = String(clusters[0]) !== String(clusters[1]);
    if (replaces.length || crosses) hits.push({bridge: b, length: len(b), replaces, drops, crosses, clusters});
  }
  return {added, dropped, hits};
}

// 人工产物：已验收的 saved_bridges 候选，其次是桥集与草稿相同的落盘候选；都没有时返回 null，由调用方按草稿路径内存重跑。
export function manualProduct(char, draft) {
  const stored = candidates.stored(char);
  if (stored?.glyph?.medians?.length && stored.method === 'saved_bridges' && candidates.accepted(stored)) return {candidate: stored, source: 'accepted'};
  if (stored?.glyph?.medians?.length && draft && stored.method === 'saved_bridges' && sameSet(stored.bridges, draft.bridges)) return {candidate: stored, source: 'stored'};
  return null;
}

// 默认路径：不带草稿、深度＋语义恢复、带自动部件模板（同 generate-memory.mjs）。
export async function defaultProduct(char) {
  const entry = candidates.entry(char);
  const input = await candidates.inputFor(char);
  const reference = candidates.referenceFor(char);
  const stored = read(autoFile(char));
  const templates = [candidates.previousComponentFor(char, stored?.component_template), ...candidates.automaticComponentsFor(char)].filter(Boolean);
  const out = generate({...input, deep_recovery: true, semantic_recovery: true}, entry, ctx.catalog.models, null, null, reference, templates);
  const {endpoints, bridges: native} = endpointsFor({...input, cap_precision: 'native', cut_style: 'straight'});
  return {out, native, entry, input, endpoints, reference};
}

// 部件叶节点名（一基笔号 → 节点名），按 hanzi-chai 展开；取不到返回 null。
export function strokeNodeNames(char, sequence) {
  const tree = componentTree(char, ctx.catalog.models);
  const located = tree ? strokeNodes(sequence, tree, ctx.catalog.models) : null;
  return located?.ok ? located.strokeNode.map(n => n?.name ?? null) : null;
}
// 区域多边形包含点 → 一基笔号（第一个包含它的笔）。
const strokeAt = (candidate, point) => candidate.order.map((region, k) => within(polygons(candidate.raw[region]), point) ? k + 1 : null).filter(Boolean)[0] ?? 0;

// 三角二选一按位置：原生三角里，默认与人工各留了哪条切刀；默认结果里三角面归谁。只返回取法不同的。
export function triangleChoices(char, {out, native, entry}, manual) {
  const names = entry.sequence.map(s => s[0]);
  const strokeNode = strokeNodeNames(char, entry.sequence);
  return nativeTriangles(native).flatMap(t => {
    const kept = candidate => t.cuts.filter(c => candidate.bridges.some(b => sameBridge(b, c)));
    const kd = kept(out), km = kept(manual);
    if (kd.length === km.length && kd.every(c => km.some(m => sameBridge(m, c)))) return [];
    const adj = adjacentStrokes(t, p => strokeAt(out, p));
    const pos = trianglePosition({names, adjacent: adj, medians: out.glyph.medians, strokeNode});
    return [{kind: pos.kind, component: pos.vertical && pos.slanted ? `${strokeNode?.[pos.vertical - 1] ?? '?'}/${names[pos.vertical - 1]}${names[pos.slanted - 1]}` : '-', vertical: pos.vertical, slanted: pos.slanted,
      ownerDefault: strokeAt(out, t.centroid), ownerManual: strokeAt(manual, t.centroid), centroid: t.centroid.map(v => +v.toFixed(1))}];
  });
}

// 两笔并成一块处的原生凹角端点对：直笔名（横、竖、撇、捺、点、提）的区域里中线却有明显转折（并进了邻笔的一段），
// 该区域内有未采用的凹角端点对（相距 ≤60、连线中点落在区域内），补上后重切这块分成两块。参考中线只作提示（makemeahanzi 与文津的位置差得多，不作判据）。
export function mergedRegionPairs({char, input, out, native, entry, reference, endpoints}) {
  if (out.glyph?.medians?.length !== entry.count || out.raw?.length !== entry.count) return [];
  const straight = name => ['横', '竖', '撇', '捺', '点', '提', '平撇', '平点', '竖撇'].includes(name);
  const merged = [];
  out.order.forEach((region, k) => {
    const [name] = entry.sequence[k], m = out.glyph.medians[k];
    if (!straight(name) || !m || m.length < 3) return;
    const turn = turns(m);
    if (turn.angle < 50 || Math.min(turn.before, turn.after) < 40) return;
    merged.push({region, strokes: [k], turn: +turn.angle.toFixed(0)});
  });
  if (!merged.length) return [];
  const pairs = unusedCornerPairs(endpoints, native, {maxDistance: 60});
  const results = [];
  for (const m of merged) {
    const polys = polygons(out.raw[m.region]);
    for (const {pair, length} of pairs) {
      const mid = [(pair[0][0] + pair[1][0]) / 2, (pair[0][1] + pair[1][1]) / 2];
      if (!within(polys, mid)) continue;
      let r;
      try { r = extract({...input, cap_precision: 'native', cut_style: 'straight'}, [...out.bridges, pair]); } catch { continue; }
      if (r.log.some(l => l.cls === 'error')) continue;
      // 分开：原来那一块的轮廓点，重切后落在两个不同的新区域里。
      const vertices = polygons(out.raw[m.region]).flat();
      const homes = new Set(vertices.map(p => r.raw.findIndex(path => within(polygons(path), p))).filter(i => i >= 0));
      if (homes.size >= 2) results.push({pair, length: +length.toFixed(1), strokes: m.strokes.map(k => k + 1), turn: m.turn, countChange: r.raw.length - out.raw.length, split: homes.size});
    }
  }
  return results;
}

// 跨过已切交点的长桥（junction-cuts.mjs）。
export function longBridges(out, native) {
  return longBridgesOverCutJunction(out.bridges, native).map(h => ({bridge: h.bridge, junction: h.junction, natives: h.natives.length, length: +h.length.toFixed(1), shortest: +h.shortest.toFixed(1), ratio: +h.ratio.toFixed(2)}));
}

// 一个字的对照结果。
export function diffChar(char, {out, native, entry}, manual) {
  const names = entry.sequence.map(s => s[0]);
  const d = bridgeFeatures(out.bridges, native);
  const onlyDefault = out.bridges.filter(b => !manual.bridges.some(x => sameBridge(x, b)));
  const onlyManual = manual.bridges.filter(b => !out.bridges.some(x => sameBridge(x, b)));
  const differs = onlyDefault.length || onlyManual.length;
  const positions = triangleChoices(char, {out, native, entry}, manual);
  // 只在默认路径里有、人工没留的那些替换／跨交点桥才算机制命中；人工也留的桥不是差异。
  const features = differs ? d.hits.filter(h => onlyDefault.some(b => sameBridge(b, h.bridge))) : [];
  const triangles = [];
  for (const a of onlyDefault) for (const b of onlyManual) if (sharesEndpoint(a, b) && !features.some(h => sameBridge(h.bridge, a) || sameBridge(h.bridge, b))) {
    const shared = a.find(p => b.some(q => distance(p, q) < MATCH));
    const x = a.find(p => distance(p, shared) >= MATCH), y = b.find(p => distance(p, shared) >= MATCH);
    const isNative = t => native.some(n => sameBridge(n, t));
    // 三条切刀围成三角：除两条候选外，另两个端点之间也有切刀（原生或任一套里）。
    const closing = [...native, ...out.bridges, ...manual.bridges].find(c => sharesEndpoint(c, [x]) && sharesEndpoint(c, [y]) && !sameBridge(c, a) && !sameBridge(c, b));
    triangles.push({default: a, manual: b, shared, defaultNative: isNative(a), manualNative: isNative(b), closing});
  }
  const strokes = names.map((name, k) => {
    const a = out.glyph?.medians?.[k], b = manual.glyph?.medians?.[k];
    const m = strokeDistance(a, b);
    let match = k, best = Infinity;
    if (m) manual.glyph.medians.forEach((mm, j) => { const g = strokeDistance(a, mm); if (g && g.gap < best) { best = g.gap; match = j; } });
    const mismatched = m && match !== k && best <= TOLERANCE;
    const ok = !!m && m.gap <= TOLERANCE && !m.reversed && !mismatched;
    return {stroke: k + 1, name, gap: m?.gap ?? null, reversed: !!m?.reversed, match: match + 1, mismatched, ok, length: a ? polylineLength(a) : null, manualLength: b ? polylineLength(b) : null, from: a?.[0], to: a?.at(-1)};
  });
  const mark = b => (native.some(n => sameBridge(n, b)) ? '原生 ' : '后加 ') + fmtB(b) + `（${len(b).toFixed(1)}）`;
  return {
    char, count: entry.count, method: out.method, reasons: out.reasons, status: out.status,
    bridges: {default: out.bridges.map(mark), manual: manual.bridges.map(mark), native: native.map(mark), same: !differs},
    replaces: features.filter(h => h.replaces.length).map(h => ({bridge: h.bridge, length: h.length, replaced: h.replaces, ratio: Math.max(...h.replaces.map(n => h.length / len(n)))})),
    crosses: features.filter(h => h.crosses).map(h => ({bridge: h.bridge, length: h.length})),
    triangles,
    positions,
    onlyDefault: onlyDefault.filter(b => !features.some(h => sameBridge(h.bridge, b)) && !triangles.some(t => sameBridge(t.default, b))).map(mark),
    onlyManual: onlyManual.filter(b => !triangles.some(t => sameBridge(t.manual, b))).map(mark),
    strokes,
    badStrokes: strokes.filter(s => !s.ok).map(s => s.stroke),
    reversedStrokes: strokes.filter(s => s.reversed).map(s => s.stroke),
    mismatchedStrokes: strokes.filter(s => s.mismatched).map(s => s.stroke),
    passed: strokes.every(s => s.ok),
  };
}

export async function compareChar(char) {
  const draft = read(`data/bridges/wenjin-${codeOf(char)}.json`);
  if (!draft) return {char, skipped: 'no_draft'};
  const d = await defaultProduct(char);
  let manual = manualProduct(char, draft);
  if (!manual) {
    const out = generate(d.input, d.entry, ctx.catalog.models, draft, null, candidates.referenceFor(char), null);
    manual = {candidate: out, source: 'regenerated'};
  }
  return {...diffChar(char, d, manual.candidate), manualSource: manual.source, templates: d.out.component_templates?.length ?? 0, repair: d.out.native_cut_repair ?? null,
    pairs: mergedRegionPairs({char, input: d.input, out: d.out, native: d.native, entry: d.entry, reference: d.reference, endpoints: d.endpoints}), longBridges: longBridges(d.out, d.native)};
}

// 只对落盘候选量特征（修前积压或已验收字的底数）。
export async function storedFeatures(char) {
  const stored = candidates.stored(char);
  if (!stored?.bridges?.length) return {char, skipped: 'no_candidate'};
  const input = await candidates.inputFor(char);
  const {endpoints, bridges: native} = endpointsFor({...input, cap_precision: 'native', cut_style: 'straight'});
  const f = bridgeFeatures(stored.bridges, native);
  const review = read(`data/reviews/${codeOf(char)}.json`);
  return {char, method: stored.method, accepted: !!candidates.accepted(stored), status: stored.status, reasons: stored.reasons,
    replaces: f.hits.filter(h => h.replaces.length).map(h => ({bridge: h.bridge, length: h.length, replaced: h.replaces})),
    crosses: f.hits.filter(h => h.crosses).map(h => ({bridge: h.bridge, length: h.length})),
    pairs: stored.glyph?.medians?.length && stored.raw?.length === stored.expected_count ? mergedRegionPairs({char, input, out: stored, native, entry: {count: stored.expected_count, sequence: stored.sequence}, reference: candidates.referenceFor(char), endpoints}) : [],
    longBridges: longBridges(stored, native),
    decision: review?.decision ?? null};
}

export function allDraftChars() {
  return fs.readdirSync(path.join(root, 'data/bridges')).filter(f => /^wenjin-[0-9a-f]+\.json$/.test(f))
    .map(f => JSON.parse(fs.readFileSync(path.join(root, 'data/bridges', f), 'utf8'))).filter(d => d.char)
    .map(d => d.char).filter((c, i, all) => all.indexOf(c) === i).sort();
}

export function acceptedChars() {
  return fs.readdirSync(path.join(root, 'data/reviewed')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).filter(c => ctx.catalog.characters[c]).sort();
}

// ---------- 输出 ----------
function printReport(r, {verbose = false} = {}) {
  if (r.skipped) { console.log(`=== ${r.char} 跳过（${r.skipped}）`); return; }
  const src = {accepted: '已验收', stored: '落盘', regenerated: '内存重跑草稿路径'}[r.manualSource];
  console.log(`\n=== ${r.char} ${r.count} 笔 ｜ 默认 ${r.method} 桥 ${r.bridges.default.length} ｜ 人工 桥 ${r.bridges.manual.length}（${src}）｜ 原生 ${r.bridges.native.length} ｜ 桥集${r.bridges.same ? '相同' : '不同'} ｜ ${r.passed ? '✓ 达到完成标准' : '✗ 未达到'}`);
  console.log(`   默认 reasons ${r.reasons.join('|') || '-'} status ${r.status}`);
  if (verbose) {
    console.log(`   原生桥：${r.bridges.native.join('  ')}`);
    console.log(`   默认桥：${r.bridges.default.join('  ')}`);
    console.log(`   人工桥：${r.bridges.manual.join('  ')}`);
  }
  for (const h of r.replaces) console.log(`   [替换原生短切刀] 加 ${fmtB(h.bridge)} 长 ${h.length.toFixed(1)}，替掉 ${h.replaced.map(n => `${fmtB(n)}（${len(n).toFixed(1)}）`).join('、')}，长度比 ${h.ratio.toFixed(1)}`);
  for (const h of r.crosses) console.log(`   [跨交点连桥]     加 ${fmtB(h.bridge)} 长 ${h.length.toFixed(1)}，两端分属两个端点簇`);
  for (const t of r.triangles) console.log(`   [${t.closing ? '三角' : ''}二选一]     默认取${t.defaultNative ? '原生' : '后加'} ${fmtB(t.default)}，人工取${t.manualNative ? '原生' : '后加'} ${fmtB(t.manual)}，共用端点 ${fmt(t.shared)}${t.closing ? `，第三边 ${fmtB(t.closing)}` : ''}`);
  for (const p of r.positions) console.log(`   [三角位置 ${p.kind}] 部件 ${p.component}：默认归第 ${p.ownerDefault} 笔，人工归第 ${p.ownerManual} 笔`);
  for (const h of r.pairs) console.log(`   [L 角端点对]     候选 ${fmtB(h.pair)}（${h.length}）并块笔 ${h.strokes.join('、')}，补后区数 ${h.countChange >= 0 ? '+' : ''}${h.countChange}`);
  for (const h of r.longBridges) console.log(`   [跨切刀交点长桥] ${fmtB(h.bridge)}（${h.length}）共端点原生 ${h.natives} 条，较短 ${h.shortest}，比值 ${h.ratio}`);
  for (const b of r.onlyDefault) console.log(`   [仅默认有]       ${b}`);
  for (const b of r.onlyManual) console.log(`   [仅人工有]       ${b}`);
  if (!r.bridges.same && !r.replaces.length && !r.crosses.length && !r.triangles.length && !r.onlyDefault.length && !r.onlyManual.length) console.log('   （桥集差异在容差内）');
  console.log('   笔 名 ｜ 长 默认/人工 ｜ 偏 ｜ 向 ｜ 对应');
  for (const s of r.strokes) {
    const flag = s.ok ? '' : s.reversed ? ' ←方向反' : s.mismatched ? ` ←对应到人工第 ${s.match} 笔` : ' ←偏';
    console.log(`   ${String(s.stroke).padStart(2)} ${s.name.padEnd(3, '　')} ｜ ${String(Math.round(s.length ?? 0)).padStart(4)}/${String(Math.round(s.manualLength ?? 0)).padStart(4)} ｜ ${s.gap === null ? '-' : s.gap.toFixed(0).padStart(3)} ｜ ${s.gap === null ? '-' : s.reversed ? '反' : '同'} ｜ ${s.match}${flag}`);
    if (verbose && s.from) console.log(`        默认 ${fmt(s.from)}→${fmt(s.to)}`);
  }
}

function summarize(results) {
  const done = results.filter(r => !r.skipped), hit = key => done.filter(r => r[key].length);
  const lines = [
    `字数 ${results.length}（有效 ${done.length}，跳过 ${results.length - done.length}）`,
    `桥集相同 ${done.filter(r => r.bridges.same).length}，达到完成标准 ${done.filter(r => r.passed).length}`,
    `替换原生短切刀 ${hit('replaces').length}：${hit('replaces').map(r => r.char).join('')}`,
    `跨交点连桥 ${hit('crosses').length}：${hit('crosses').map(r => r.char).join('')}`,
    `二选一 ${hit('triangles').length}（三角 ${done.filter(r => r.triangles.some(t => t.closing)).length}）：${hit('triangles').map(r => r.char).join('')}`,
    `方向反 ${done.filter(r => r.reversedStrokes.length).length}：${done.filter(r => r.reversedStrokes.length).map(r => r.char).join('')}`,
    `对应到别笔 ${done.filter(r => r.mismatchedStrokes.length).length}：${done.filter(r => r.mismatchedStrokes.length).map(r => r.char).join('')}`,
    `中线偏差 >${TOLERANCE} ${done.filter(r => r.strokes.some(s => s.gap > TOLERANCE)).length}`,
    `三角取法不同（按位置）${done.filter(r => r.positions.length).length}：${kinds(done, r => r.positions).join('；')}`,
    `并块处可补的端点对 ${done.filter(r => r.pairs.length).length}：${done.filter(r => r.pairs.length).map(r => r.char).join('')}`,
    `跨切刀交点的长桥 ${done.filter(r => r.longBridges.length).length}（桥长 ≥2×较短原生 ${done.filter(r => r.longBridges.some(h => h.ratio >= 2)).length}）：${done.filter(r => r.longBridges.length).map(r => r.char).join('')}`,
  ];
  return lines.join('\n');
}
// 位置分类汇总：kind × 默认结果里三角面归谁（归竖／归斜／归其他）。
const kinds = (done, fn) => { const m = {}; for (const r of done) for (const p of fn(r)) { const k = p.kind + (p.ownerDefault === p.vertical ? '·默认归竖' : p.ownerDefault === p.slanted ? '·默认归斜' : '·默认归其他'); m[k] = (m[k] || 0) + 1; } return Object.entries(m).map(([k, v]) => k + ' ' + v); };

function summarizeStored(results) {
  const done = results.filter(r => !r.skipped), acc = done.filter(r => r.accepted), rep = r => r.replaces.length, cro = r => r.crosses.length;
  return [
    `字数 ${results.length}（有效 ${done.length}）`,
    `替换原生短切刀 ${done.filter(rep).length}（已验收 ${acc.filter(rep).length}；已验收且非草稿路径 ${acc.filter(r => rep(r) && r.method !== 'saved_bridges').length}）：${done.filter(rep).map(r => r.char).join('')}`,
    `跨交点连桥 ${done.filter(cro).length}（已验收 ${acc.filter(cro).length}；已验收且非草稿路径 ${acc.filter(r => cro(r) && r.method !== 'saved_bridges').length}）：${done.filter(cro).map(r => r.char).join('')}`,
    `跨切刀交点的长桥 ${done.filter(r => r.longBridges.length).length}（已验收 ${acc.filter(r => r.longBridges.length).length}；桥长 ≥2×较短原生 ${done.filter(r => r.longBridges.some(h => h.ratio >= 2)).length}，已验收 ${acc.filter(r => r.longBridges.some(h => h.ratio >= 2)).length}）：${done.filter(r => r.longBridges.some(h => h.ratio >= 2)).map(r => r.char).join('')}`,
    `并块处可补的端点对 ${done.filter(r => r.pairs.length).length}（已验收 ${acc.filter(r => r.pairs.length).length}）：${done.filter(r => r.pairs.length).map(r => r.char).join('')}`,
  ].join('\n');
}

// ---------- 入口（被别的脚本 import 时不跑命令行）----------
const invoked = isMainThread && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const {chars: given, options} = parseArgs(process.argv.slice(2), {flagOptions: ['--all-drafts', '--verbose', '--accepted', '--backlog'], valueOptions: ['--json', '--jobs', '--stored']});
  const jobs = Math.max(1, Math.min(Number(options.jobs) || 1, 8));
  let chars = given, mode = 'diff';
  if (options['all-drafts']) chars = allDraftChars();
  else if (options.stored !== undefined) { mode = 'stored'; chars = options.stored === 'accepted' ? acceptedChars() : charlist([options.stored]).chars; }
  else if (options.accepted) { mode = 'stored'; chars = acceptedChars(); }
  else if (options.backlog) { mode = 'stored'; chars = fs.readdirSync(path.join(root, 'data/auto')).filter(f => f.endsWith('.json')).map(f => String.fromCodePoint(parseInt(f.slice(0, -5), 16))).filter(c => ctx.catalog.characters[c] && !candidates.accepted(candidates.stored(c))).sort(); }
  if (!chars.length) throw Error('用法：node scripts/candidate-inspection/draft-diff.mjs 字… [--verbose] [--json 文件] | --all-drafts [--jobs N] | --stored 字…|@字表|accepted');
  const work = mode === 'stored' ? storedFeatures : compareChar;
  let results;
  if (jobs === 1 || chars.length === 1) {
    results = [];
    for (const char of chars) { const r = await work(char); results.push(r); if (r.skipped) continue; if (mode === 'diff') printReport(r, {verbose: !!options.verbose}); else if (r.replaces.length || r.crosses.length || r.pairs.length || r.longBridges.length) console.log(`${r.char} ${r.accepted ? 'acc' : r.status} ${r.method} 替原生 ${r.replaces.length} 跨交点 ${r.crosses.length} 端点对 ${r.pairs.length} 长桥 ${r.longBridges.length}`); }
  } else {
    // 多线程：每个字一个任务，按队列分发；结果按字表顺序汇总。
    const queue = [...chars], collected = new Map();
    await Promise.all(Array.from({length: jobs}, () => new Promise((resolve, reject) => {
      const w = new Worker(new URL(import.meta.url), {workerData: {mode}});
      w.on('message', r => { collected.set(r.char, r); console.log(r.skipped ? `${r.char} 跳过（${r.skipped}${r.error ? '：' + r.error : ''}）` : mode === 'diff' ? `${r.char} ${r.passed ? '✓' : '✗'} 替原生 ${r.replaces.length} 跨交点 ${r.crosses.length} 二选一 ${r.triangles.length} 方向反 ${r.reversedStrokes.join(',') || '-'} 偏>${TOLERANCE} ${r.badStrokes.join(',') || '-'}` : `${r.char} ${r.accepted ? 'acc' : r.status} ${r.method} 替原生 ${r.replaces.length} 跨交点 ${r.crosses.length}`); const next = queue.shift(); if (next) w.postMessage(next); else { w.terminate(); resolve(); } });
      w.on('error', reject);
      w.postMessage(queue.shift());
    })));
    results = chars.map(c => collected.get(c)).filter(Boolean);
  }
  console.log('\n=== 汇总 ===\n' + (mode === 'diff' ? summarize(results) : summarizeStored(results)));
  if (options.json) { const file = path.resolve(options.json); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(results, null, 1)); console.log(`\n→ ${file}`); }
} else if (!isMainThread) {
  parentPort.on('message', async char => {
    try { parentPort.postMessage(await (workerData.mode === 'stored' ? storedFeatures(char) : compareChar(char))); }
    catch (error) { parentPort.postMessage({char, skipped: 'error', error: error.message}); }
  });
}
