// 交点处的三道后置守卫（OpenSpec complete-stroke-junction-cuts），都接在 generate() 的守卫①之后、守卫②之前，各自开关独立：
//   ①′ junction_owner_repair   三条原生切刀围成三角、位置是「竖挂在撇上」（亻肩，含嵌套的单人旁）而默认结果把肩块分给了撇时，
//                               改取另一条原生切刀重切，让竖拿到肩块。约定来自已验收单人旁字（survey-junction-blocks.mjs：亻肩 64/67＝95.5%）；
//                               其余位置（撇×竖起笔 还 遂 一类）没有约定，不动。JUNCTION_OWNER_REPAIR=off 关闭。
//   ②′ junction_pair_repair    直笔名的区域里中线却有明显转折（并进了邻笔的一段）时，找区域内未被采用的原生凹角端点对（相距 ≤60）补刀重切，
//                               补后同一折笔在折角处仍被一条原生切刀拆成两段时删掉那条切刀再重切。JUNCTION_PAIR_REPAIR=off 关闭。
//   ③′ projected_cut_repair    跨过已切交点的长桥换回原生切刀后，竖类笔的顶仍带着别笔时，从两条原生切刀的公共端点向被落笔的边投影得切点，
//                               连成竖刀重切。PROJECTED_CUT_REPAIR=off 关闭。
// 本模块只做判定、候选枚举与评分，重切由调用方回调完成；几何在 junction-cuts.mjs。
import {distance} from './shared.mjs';
import {nativeTriangles, adjacentStrokes, trianglePosition, unusedCornerPairs, longBridgesOverCutJunction, near, length, sameBridge, pathsTouch, pointNearPath} from './junction-cuts.mjs';
import {strokeShapeFlags, turns, polylineLength} from './stroke-shape.mjs';
import {shapeViolations, priorViolations, betterScore} from './native-cut-repair.mjs';
import {resample, fit} from './shared.mjs';
import {componentTree, strokeNodes} from '../stroke-prior.mjs';
import {bridgeAbove, applyExtraEndpoints} from '../bridge-core.mjs';

export const JUNCTION_OWNER_VERSION = 'junction-owner-2026-12-07.1';
export const JUNCTION_PAIR_VERSION = 'junction-pair-2026-12-07.1';
export const PROJECTED_CUT_VERSION = 'projected-cut-2026-12-07.1';
// 亻肩约定：已验收单人旁字里肩块归竖 64/67（95.5%，survey-junction-blocks.mjs 2026-12-07）；门槛 95%，低于门槛的位置不做。
export const SHOULDER_CONVENTION = Object.freeze({kind: '亻肩', measured: '64/67', consistency: 0.955, threshold: 0.95});
export const MAX_PAIRS_PER_SITE = 3;
const MATCH = 1.5;
const fmt = b => b.map(p => p.map(v => +v.toFixed(1)).join(',')).join('→');
// 守卫采用重切结果时，把原结果里前面各道守卫的记录与模板记录带过去（重切结果只有自己那次的 log）。
const RECORDS = ['native_cut_repair', 'junction_owner_repair', 'junction_pair_repair', 'projected_cut_repair', 'convention_repair', 'convention_fallback', 'direction_repair', 'contour_correspondence', 'crossing_bands', 'enclosure_cuts', 'deferred_bands', 'rejected_components'];
export const withRecords = (out, current, extra = {}) => {
  const carried = {};
  for (const key of RECORDS) if (key in out && !(key in current)) carried[key] = out[key];
  return {...current, ...carried, ...(out.component_template ? {component_template: out.component_template} : {}), ...(out.component_templates ? {component_templates: out.component_templates} : {}), ...extra};
};
const contains = (set, b) => set.some(x => sameBridge(x, b));

// 候选里第一个包含该笔的区域（一基笔号），没有返回 0。contains(path, point) 由调用方给（crossing-bands.mjs 的 containsPoint）。
function makeStrokeAt(out, containsPoint) {
  const strokes = out.order.map((region, k) => ({path: out.raw[region], k: k + 1}));
  return point => { for (const {path, k} of strokes) if (containsPoint(path, point)) return k; return 0; };
}

// 一基笔号 → 部件叶节点名（按 hanzi-chai 展开）；取不到返回 null。
export function strokeNodeNames(char, sequence, models) {
  const tree = componentTree(char, models);
  const located = tree ? strokeNodes(sequence, tree, models) : null;
  return located?.ok ? located.strokeNode.map(n => n?.name ?? null) : null;
}

// 守卫①′：亻肩三角的肩块没归竖时，逐条试改取另两条原生切刀，只在重切后肩块归竖、只动了这两笔、名形不变差、结构与栅格门禁通过时采用。
export function junctionOwnerRepair({input, entry, out, models, native, containsPoint, rerun, structural, raster, countOf}) {
  if (!out?.bridges?.length || out.glyph?.medians?.length !== entry.count) return out;
  if (out.reasons.some(r => ['stroke_count_mismatch', 'extraction_error', 'median_failed', 'crossing_misassigned'].includes(r))) return out;
  const debug = !!process.env.XG_DEBUG;
  const strokeAt = makeStrokeAt(out, containsPoint);
  const names = entry.sequence.map(s => s[0]);
  const strokeNode = strokeNodeNames(input.char, entry.sequence, models);
  if (!strokeNode) return out;
  const shapeOf = (candidate, k) => strokeShapeFlags(names[k - 1], candidate.glyph.medians[k - 1]).length;
  const sites = [];
  let current = out;
  for (const t of nativeTriangles(native)) {
    const kept = t.cuts.filter(c => contains(current.bridges, c));
    if (kept.length !== 1) continue;
    const adj = adjacentStrokes(t, p => { for (const [region, k] of current.order.map((r, i) => [r, i + 1])) if (containsPoint(current.raw[region], p)) return k; return 0; });
    const pos = trianglePosition({names, adjacent: adj, medians: current.glyph.medians, strokeNode});
    if (pos.kind !== SHOULDER_CONVENTION.kind || !pos.vertical || !pos.slanted) continue;
    const owner = adj.length ? strokeAt(t.centroid) : 0;
    if (owner === pos.vertical) continue;
    if (owner !== pos.slanted) { if (debug) console.error(`[junction-owner] 亻肩三角 ${t.centroid.map(v => v.toFixed(0))} 肩块归第 ${owner} 笔（不是撇），不处理`); continue; }
    const base = {vertical: shapeOf(current, pos.vertical), slanted: shapeOf(current, pos.slanted)};
    let adopted = null;
    for (const cut of t.cuts) {
      if (cut === kept[0]) continue;
      const set = [...current.bridges.filter(b => !sameBridge(b, kept[0])), cut];
      const n = countOf(set);
      if (n !== entry.count) { if (debug) console.error(`[junction-owner] 改取 ${fmt(cut)}：笔数 ${n}/${entry.count} 不符`); continue; }
      const trial = rerun(set);
      if (!structural(current, trial)) { if (debug) console.error(`[junction-owner] 改取 ${fmt(cut)}：结构不合格`); continue; }
      const ownerAfter = makeStrokeAt(trial, containsPoint)(t.centroid);
      const changed = changedStrokes(entry.sequence, current, trial);
      const local = changed.every(k => k === pos.vertical || k === pos.slanted);
      const shape = {vertical: shapeOf(trial, pos.vertical), slanted: shapeOf(trial, pos.slanted)};
      // 竖拿到肩块要变长，撇不能被削短：另一条候选（撇竖直连的那刀）虽也让质心归竖，却切掉了撇尾。
      // 撇的容差 20（原 10）：中线按轮廓量（OpenSpec recompute-medians-from-outline）后撇的长度算法变了，腋 的正确切法撇短 11；
      // 错误的那条要短 400 多，容差放到 20 不影响区分。
      const len = k => polylineLength(trial.glyph.medians[k - 1]) - polylineLength(current.glyph.medians[k - 1]);
      const grows = len(pos.vertical) > 10 && len(pos.slanted) >= -20;
      const ok = ownerAfter === pos.vertical && local && grows && shape.vertical <= base.vertical && shape.slanted <= base.slanted;
      if (debug) console.error(`[junction-owner] 改取 ${fmt(cut)}（去 ${fmt(kept[0])}）：肩块归第 ${ownerAfter} 笔，改动笔 ${changed.join(',') || '-'}，竖长 ${len(pos.vertical).toFixed(0)} 撇长 ${len(pos.slanted).toFixed(0)}，名形 竖 ${base.vertical}→${shape.vertical} 撇 ${base.slanted}→${shape.slanted} → ${ok ? '可采用' : '不采用'}`);
      if (!ok) continue;
      if (!raster(trial)) { if (debug) console.error('[junction-owner]   栅格门禁不过'); continue; }
      adopted = {trial, cut};
      break;
    }
    if (!adopted) continue;
    sites.push({triangle: [t.P, t.Q, t.R], removed: kept[0], kept: adopted.cut, strokes: [pos.vertical, pos.slanted], component: strokeNode[pos.vertical - 1] ?? null});
    current = adopted.trial;
    if (debug) console.error(`[junction-owner]   采用：第 ${pos.vertical} 笔拿到肩块`);
  }
  if (!sites.length) return out;
  return withRecords(out, current, {junction_owner_repair: {version: JUNCTION_OWNER_VERSION, sites}});
}

// 改动的笔：重采样后同序点到点距离超过 10 的笔。
export function changedStrokes(sequence, before, after) {
  const changed = [];
  for (const [k] of sequence.entries()) {
    const a = before.glyph?.medians?.[k], b = after.glyph?.medians?.[k];
    if (!a || !b || a.length < 2 || b.length < 2) continue;
    const x = resample24(a), y = resample24(b);
    if (Math.max(...x.map((p, i) => distance(p, y[i]))) > 10) changed.push(k + 1);
  }
  return changed;
}
function resample24(m) {
  const cumulative = [0];
  for (let i = 1; i < m.length; i++) cumulative.push(cumulative.at(-1) + distance(m[i - 1], m[i]));
  if (!cumulative.at(-1)) return Array.from({length: 24}, () => [...m[0]]);
  return Array.from({length: 24}, (_, i) => {
    const d = cumulative.at(-1) * i / 23;
    let j = 1;
    while (j < cumulative.length - 1 && cumulative[j] < d) j++;
    const span = cumulative[j] - cumulative[j - 1], t = span ? (d - cumulative[j - 1]) / span : 0;
    return [m[j - 1][0] + (m[j][0] - m[j - 1][0]) * t, m[j - 1][1] + (m[j][1] - m[j - 1][1]) * t];
  });
}

const STRAIGHT_NAMES = new Set(['横', '竖', '撇', '捺', '点', '提', '平撇', '平点', '竖撇']);
const foldNamed = name => /折|弯|撇点|横撇/.test(name) && name !== '竖撇';
const midpoint = pair => [(pair[0][0] + pair[1][0]) / 2, (pair[0][1] + pair[1][1]) / 2];

// 守卫②′：直笔名的区域里中线却有明显转折（并进了邻笔的一段）时，找区域内未被采用的原生凹角端点对补刀重切；
// 补后笔数多一时，再删掉把同一折笔在折角处拆成两段的原生切刀重切。两步都只在结构合格、栅格门禁通过、只动了这两笔、
// 两笔名形不变差且其中一笔的名形旗标减少时采用。记 junction_pair_repair。
export function junctionPairRepair({input, entry, out, models, native, endpoints, rerun, structural, raster, extractWith, containsPoint}) {
  if (!out?.bridges?.length || out.glyph?.medians?.length !== entry.count) return out;
  if (out.reasons.some(r => ['stroke_count_mismatch', 'extraction_error', 'median_failed', 'crossing_misassigned'].includes(r))) return out;
  const debug = !!process.env.XG_DEBUG;
  const names = entry.sequence.map(s => s[0]);
  const shapeOf = (candidate, k) => strokeShapeFlags(names[k - 1], candidate.glyph.medians[k - 1]).length;
  // 并成一块的笔：直笔名、中线有 ≥50° 的转折且两侧各 ≥40 单位。
  const merged = [];
  out.order.forEach((region, k) => {
    const [name] = entry.sequence[k], m = out.glyph.medians[k];
    if (!STRAIGHT_NAMES.has(name) || !m || m.length < 3) return;
    const turn = turns(m);
    if (turn.angle >= 50 && Math.min(turn.before, turn.after) >= 40) merged.push({k: k + 1, turn: +turn.angle.toFixed(0)});
  });
  if (!merged.length) return out;
  const pairs = unusedCornerPairs(endpoints, native, {maxDistance: 60});
  if (!pairs.length) return out;
  const count = set => { const r = extractWith.extract(set); return r.log.some(l => l.cls === 'error') ? -1 : r.raw.length; };
  const sites = [];
  let current = out;
  for (const m of merged) {
    const k = m.k, regionPath = current.raw[current.order[k - 1]];
    // 折笔邻笔：折笔名、区域与并块相接，且有一条原生切刀两端同时落在它和并块的边上——那就是把折笔拆开的那刀。
    const removals = [];
    for (const j of current.order.map((r, j) => j + 1).filter(j => j !== k && foldNamed(names[j - 1]) && pathsTouch(current.raw[current.order[j - 1]], regionPath))) {
      const jPath = current.raw[current.order[j - 1]];
      for (const c of current.bridges.filter(b => contains(native, b))) if ([c[0], c[1]].every(p => pointNearPath(jPath, p) && pointNearPath(regionPath, p))) removals.push({j, c});
    }
    const base = {k: shapeOf(current, k)};
    let best = null;
    const candidates = pairs.filter(({pair}) => containsPoint(regionPath, midpoint(pair))).sort((a, b) => a.length - b.length).slice(0, MAX_PAIRS_PER_SITE);
    for (const {pair, length} of candidates) {
      const withPair = [...current.bridges, pair];
      const n1 = count(withPair);
      if (n1 < 0) continue;
      const trials = [];
      if (n1 === entry.count) trials.push({set: withPair, removed: null, foldJ: null, base});
      else if (n1 === entry.count + 1 && removals.length) {
        // 删掉把折笔拆开的那刀，笔数凑回；离端点对近的先试。
        for (const {j, c} of removals) {
          const set = withPair.filter(b => !sameBridge(b, c));
          if (count(set) === entry.count) trials.push({set, removed: c, foldJ: j, base: {...base, j: shapeOf(current, j)}});
        }
        for (const t of trials) t.near = Math.min(distance(t.removed[0], midpoint(pair)), distance(t.removed[1], midpoint(pair)));
        trials.sort((a, b) => a.near - b.near);
        trials.length = Math.min(trials.length, MAX_PAIRS_PER_SITE);
      } else continue;
      for (const {set, removed, foldJ, base} of trials) {
        const trial = rerun(set);
        if (!structural(current, trial)) { if (debug) console.error(`[junction-pair] 补 ${fmt(pair)}${removed ? ' 删 ' + fmt(removed) : ''}：结构不合格`); continue; }
        const changed = changedStrokes(entry.sequence, current, trial);
        const local = changed.every(s => s === k || removed && s === foldJ);
        const shape = {k: shapeOf(trial, k), j: removed ? shapeOf(trial, foldJ) : null};
        const improves = shape.k < base.k || removed && shape.j < base.j;
        const ok = local && improves && shape.k <= base.k && (!removed || shape.j <= base.j);
        if (debug) console.error(`[junction-pair] 补 ${fmt(pair)}（${length.toFixed(0)}）${removed ? ' 删 ' + fmt(removed) : ''} → 区 ${trial.raw.length} 改动笔 ${changed.join(',') || '-'} 名形 第${k}笔 ${base.k}→${shape.k}${removed ? ` 第${foldJ}笔 ${base.j}→${shape.j}` : ''} → ${ok ? '可采用' : '不采用'}`);
        if (!ok) continue;
        if (!raster(trial)) { if (debug) console.error('[junction-pair]   栅格门禁不过'); continue; }
        const score = shape.k + (shape.j ?? 0);
        if (!best || score < best.score) best = {trial, pair, removed, changed, score, foldJ};
      }
    }
    if (!best) continue;
    sites.push({pair: best.pair, strokes: [k, ...(best.removed ? [best.foldJ] : [])], removed: best.removed, changed: best.changed});
    if (debug) console.error(`[junction-pair]   采用：改动笔 ${best.changed.join(',') || '-'}`);
    current = best.trial;
  }
  if (!sites.length) return out;
  return withRecords(out, current, {junction_pair_repair: {version: JUNCTION_PAIR_VERSION, sites}});
}

// 守卫③′（4.1＋4.2）：跨过已切交点的长桥（与 ≥2 条仍保留的原生切刀共端点、桥长 ≥ 两倍较短的原生）视为替换了原生切刀：
//   去掉长桥重切；竖类笔的顶仍带着别笔（它的区域里有别笔参考的 ≥6/24 个点）时，再从公共端点向正上方最近的边桥投影得切点
//   （垂足须落在该桥上），经 applyExtraEndpoints 注册交点、去掉两条斜刀、连成竖刀重切——与页面「向上投影」同一几何。
//   采用条件同守卫①：结构合格、栅格门禁、逐笔违例分（名形、先验）严格下降。记 projected_cut_repair。
export const LONG_BRIDGE_RATIO = 2;
export function projectedCutRepair({input, entry, out, models, native, containsPoint, rerun, structural, raster, reference}) {
  if (!out?.bridges?.length || out.glyph?.medians?.length !== entry.count) return out;
  if (out.reasons.some(r => ['stroke_count_mismatch', 'extraction_error', 'median_failed', 'crossing_misassigned'].includes(r))) return out;
  const hits = longBridgesOverCutJunction(out.bridges, native).filter(h => h.ratio >= LONG_BRIDGE_RATIO).slice(0, MAX_PAIRS_PER_SITE);
  if (!hits.length) return out;
  const debug = !!process.env.XG_DEBUG;
  const names = entry.sequence.map(s => s[0]);
  const base = {shape: shapeViolations(entry.sequence, out.glyph)};
  base.prior = priorViolations({char: input.char, glyph: out.glyph, sequence: entry.sequence, models, outline: input.path, guide: out.guide});
  // 竖类笔的顶带别笔：交点旁的竖类笔区域里，有别笔参考的 ≥6/24 个点。
  // 返回带别笔的竖类笔号（没有则 0）。候选可以换成败笔后的结果，用来核对「带别笔」是否消失。
  const carriesOther = (h, candidate = out) => {
    if (!reference?.medians || reference.medians.length !== entry.count || candidate.glyph?.medians?.length !== entry.count) return 0;
    const gb = boundsOf(candidate.glyph.medians.flat()), fb = boundsOf(reference.medians.flat());
    const guide = reference.medians.map(m => resample(fit(m, fb, gb)));
    const strokes = candidate.order.map((region, k) => ({k: k + 1, path: candidate.raw[region]}));
    for (const {k, path} of strokes) {
      // 交点周围 10 单位有一点仍在该竖类笔的区域里 = 这个交点在它的顶上。
      if (!names[k - 1].startsWith('竖')) continue;
      const around = Array.from({length: 8}, (_, i) => [h.junction[0] + 10 * Math.cos(i * Math.PI / 4), h.junction[1] + 10 * Math.sin(i * Math.PI / 4)]);
      if (!around.some(p => containsPoint(path, p))) continue;
      if (guide.some((g, j) => j !== k - 1 && g.filter(p => containsPoint(path, p)).length >= 6)) return k;
    }
    return 0;
  };
  // 交点旁的笔：区域触到交点或长桥另一端周围 10 单位的笔（局部性允许改动的范围）。
  const junctionStrokes = (h, candidate = out) => { const pts = p => Array.from({length: 8}, (_, i) => [p[0] + 10 * Math.cos(i * Math.PI / 4), p[1] + 10 * Math.sin(i * Math.PI / 4)]); const probe = [...pts(h.junction), ...pts(h.other)]; return candidate.order.map((region, k) => probe.some(q => containsPoint(candidate.raw[region], q)) ? k + 1 : null).filter(Boolean); };
  const sites = [];
  let current = out;
  for (const h of hits) {
    // 4.1：先只去长桥。
    const setB = current.bridges.filter(b => !sameBridge(b, h.bridge));
    const trialB = rerun(setB);
    const okB = structural(current, trialB);
    const scoreB = okB ? {shape: shapeViolations(entry.sequence, trialB.glyph), prior: priorViolations({char: input.char, glyph: trialB.glyph, sequence: entry.sequence, models, outline: input.path, guide: trialB.glyph})} : null;
    // 4.2：竖类笔顶仍带别笔时投影成竖刀。
    const vertical = carriesOther(h);
    let trialA = null, foot = null, edge = null;
    if (vertical) {
      try {
        const above = bridgeAbove(h.junction, setB.filter(b => !h.natives.some(n => sameBridge(n, b))));
        foot = above.point; edge = above.bridge;
        const setA = [...setB.filter(b => !h.natives.some(n => sameBridge(n, b))), [h.junction, foot]];
        trialA = rerun(setA, applyExtraEndpoints(input, [{point: foot, bridge: edge, projection: 'up'}]));
      } catch (error) { if (debug) console.error(`[projected-cut] 投影落不上：${error.message}`); }
    }
    const scoreA = trialA && structural(current, trialA) ? {shape: shapeViolations(entry.sequence, trialA.glyph), prior: priorViolations({char: input.char, glyph: trialA.glyph, sequence: entry.sequence, models, outline: input.path, guide: trialA.glyph})} : null;
    const better = s => s && betterScore(base, s);
    const notWorse = s => s && s.shape <= base.shape && (s.prior ?? 0) <= (base.prior ?? 0);
    // 投影竖刀：只动交点旁的笔、违例分不变差（「竖顶带别笔」按参考点数在修前修后都成立——楷体参考与文津位置差——只能作触发，不能作采用判据）；去长桥：违例分严格下降（同守卫①）。
    const localA = !!trialA && changedStrokes(entry.sequence, current, trialA).every(k => junctionStrokes(h).includes(k));
    const pick = scoreA && localA && notWorse(scoreA) ? 'A' : scoreB && better(scoreB) ? 'B' : null;
    if (debug) {
      console.error(`[projected-cut] 长桥 ${fmt(h.bridge)}（${h.length.toFixed(0)}，共端点原生 ${h.natives.length}，比值 ${h.ratio.toFixed(2)}）：去长桥 → ${trialB?.method} 区 ${trialB?.raw?.length} 名形 ${base.shape}→${scoreB?.shape} 先验 ${base.prior ?? '-'}→${scoreB?.prior ?? '-'}；带别笔的竖 ${vertical || '-'}${trialA ? `，投影 ${fmt([h.junction, foot])} → ${trialA.method} 区 ${trialA.raw.length} 名形 ${scoreA?.shape} 先验 ${scoreA?.prior ?? '-'}` : ''} → ${pick || '不采用'}`);
    }
    if (!pick) continue;
    const trial = pick === 'A' ? trialA : trialB;
    if (!raster(trial)) { if (debug) console.error('[projected-cut]   栅格门禁不过'); continue; }
    sites.push({long: h.bridge, junction: h.junction, natives: h.natives, foot, edge, strokes: changedStrokes(entry.sequence, current, trial), scores: {shape: [base.shape, pick === 'A' ? scoreA.shape : scoreB.shape], prior: [base.prior ?? null, (pick === 'A' ? scoreA.prior : scoreB.prior) ?? null]}});
    if (debug) console.error(`[projected-cut]   采用（${pick === 'A' ? '投影竖刀' : '去长桥'}）：改动笔 ${sites.at(-1).strokes.join(',') || '-'}`);
    current = trial;
    break;
  }
  if (!sites.length) return out;
  return withRecords(out, current, {projected_cut_repair: {version: PROJECTED_CUT_VERSION, sites}});
}
const boundsOf = points => { const xs = points.map(p => p[0]), ys = points.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
