// 生成侧守卫①（OpenSpec keep-native-cuts-and-stroke-direction）：默认路径出结果后核对每条后加的桥，它与同一交点上被弃用的原生切刀
// 共用端点时，去掉它、换回共端点的原生切刀，按草稿路径重切并照常对应；换回后笔数不符时再用提取器枚举「去掉一对共端点的原生切刀／
// 一条原生切刀」凑回笔数的方案（邀：三条切刀围成的面被提取器排除，19 桥只切出 15 区，人工同时去掉了 方 右下角一对切刀）。
// 采用条件：结构上与 acceptsRepair 同口径（笔数、提取、不新增阻断）加 1024 栅格门禁，并且逐笔违例分严格下降——
// 违例分＝名形旗标数（stroke-shape.mjs）＋同部件先验里判为不符的笔数（verifyStrokePrior，只在前者分不出胜负时才算；
// 没有先验索引时只比名形）。本模块只做判定与候选枚举，重切由调用方（generate.mjs）回调完成；NATIVE_CUT_REPAIR=off 关闭。
import path from 'node:path';
import {distance, resample, bridgeKey} from './shared.mjs';
import {strokeShapeFlags} from './stroke-shape.mjs';
import {loadStrokePriors, verifyStrokePrior, DEFAULT_ROOT} from '../stroke-prior.mjs';

export const NATIVE_CUT_REPAIR_VERSION = 'native-cut-2026-12-06.1';
// 每字至多试的争议处数、每处至多完整重切的候选数。
export const MAX_SITES = 3;
export const MAX_CANDIDATES = 6;
// 笔的改动判定：重采样后同序点到点距离超过此值。
export const CHANGED_GAP = 10;
const MATCH = 1.5;

const length = b => distance(b[0], b[1]);
export const sameBridge = (a, b) => [[0, 0], [0, 1]].some(([i, j]) => distance(a[i], b[j]) < MATCH && distance(a[1 - i], b[1 - j]) < MATCH);
export const sharesEndpoint = (a, b) => a.some(p => b.some(q => distance(p, q) < MATCH));
const contains = (set, b) => set.some(x => sameBridge(x, b));
const fmt = b => b.map(p => p.map(v => +v.toFixed(1)).join(',')).join('→');

// 争议处：后加桥与至少一条被弃用的原生切刀共用端点。被替换的切刀多、桥长的排前。
export function nativeCutSites(bridges, native) {
  const dropped = native.filter(n => !contains(bridges, n));
  return bridges.filter(b => !contains(native, b))
    .map(b => ({bridge: b, restored: dropped.filter(n => sharesEndpoint(n, b))}))
    .filter(site => site.restored.length)
    .sort((a, b) => b.restored.length - a.restored.length || length(b.bridge) - length(a.bridge));
}

// 换回后的桥集：去掉争议桥，加回与它共端点的原生切刀。
export function restoredSet(bridges, site) {
  return [...bridges.filter(b => b !== site.bridge), ...site.restored];
}

// 笔数不符时的补偿方案：再去掉一对共端点的原生切刀（先）或一条原生切刀（后），只要提取器切出笔数且无错误；换回的切刀不动。
// countOf(桥集) 返回区域数，提取出错返回 -1。
export function compensationSets(set, site, native, entry, countOf) {
  const restoredKeys = new Set(site.restored.map(bridgeKey));
  const kept = set.filter(b => contains(native, b) && !restoredKeys.has(bridgeKey(b)));
  const pairs = [], singles = [];
  for (let i = 0; i < kept.length; i++) {
    const single = set.filter(b => b !== kept[i]);
    if (countOf(single) === entry.count) singles.push({bridges: single, compensation: [kept[i]]});
    for (let j = i + 1; j < kept.length; j++) if (sharesEndpoint(kept[i], kept[j])) {
      const pair = set.filter(b => b !== kept[i] && b !== kept[j]);
      if (countOf(pair) === entry.count) pairs.push({bridges: pair, compensation: [kept[i], kept[j]]});
    }
  }
  return [...pairs, ...singles];
}

// 名形违例分：各笔名形旗标数之和。
export function shapeViolations(sequence, glyph) {
  return sequence.reduce((sum, [feature], i) => sum + strokeShapeFlags(feature, glyph.medians?.[i]).length, 0);
}

// 同部件先验里判为不符的笔数。索引按服务同一约定取 DATA_DIR（缺省仓库 data/），缺失或读不出返回 null（评分退化为只比名形）。
export function priorViolations({char, glyph, sequence, models, outline, guide}) {
  let index = null;
  try { index = loadStrokePriors(process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(DEFAULT_ROOT, 'data'), {root: DEFAULT_ROOT, rebuild: false}); } catch { index = null; }
  if (!index) return null;
  try {
    const result = verifyStrokePrior({char, glyph, sequence, catalog: {models}, outline, priors: index, guide});
    return result.strokes.filter(s => s.verdict === 'wrong').length;
  } catch { return null; }
}

// 违例分比较：名形严格下降且先验（算得出时）不变差；或名形持平且先验严格下降。先验算不出时只比名形。
export function betterScore(base, trial) {
  const before = base.prior ?? null, after = trial.prior ?? null;
  if (trial.shape < base.shape) return after === null || before === null || after <= before;
  if (trial.shape > base.shape) return false;
  return after !== null && before !== null && after < before;
}

// 改动的笔：重采样后同序点到点距离超过 CHANGED_GAP 的笔。
export function changedStrokes(sequence, before, after) {
  const changed = [];
  for (const [k, [feature]] of sequence.entries()) {
    const a = before.glyph?.medians?.[k], b = after.glyph?.medians?.[k];
    if (!a || !b || a.length < 2 || b.length < 2) continue;
    const x = resample(a), y = resample(b);
    if (Math.max(...x.map((p, i) => distance(p, y[i]))) > CHANGED_GAP) changed.push(k + 1);
  }
  return changed;
}

// 守卫主体。extractWith.native() 给原生切刀，extractWith.extract(桥集) 用提取器数区域；rerun(bridges) 按草稿路径重切并照常对应；
// structural(current, trial) 是 acceptsRepair 的结构条件；raster(trial) 是 1024 栅格门禁；protectedStrokes 是模板接管槽位的笔号（一基），
// 试切改动了这些笔就不采用。返回采用后的结果（带 native_cut_repair，模板记录从原结果带过去）或原结果。
export function nativeCutRepair({input, entry, out, models, rerun, structural, raster, extractWith, protectedStrokes = null}) {
  if (!out?.bridges?.length || out.glyph?.medians?.length !== entry.count) return out;
  if (out.reasons.some(r => ['stroke_count_mismatch', 'extraction_error', 'median_failed', 'crossing_misassigned'].includes(r))) return out;
  const debug = !!process.env.XG_DEBUG;
  const native = extractWith.native();
  const countOf = set => { const r = extractWith.extract(set); return r.log.some(l => l.cls === 'error') ? -1 : r.raw.length; };
  const sites = [], attempted = [];
  let current = out;
  const priorOf = candidate => priorViolations({char: input.char, glyph: candidate.glyph, sequence: entry.sequence, models, outline: input.path, guide: candidate.guide});
  for (let round = 0; round < MAX_SITES; round++) {
    // 每轮取排在最前、还没试过的争议处；试过不采用的不再重试。
    const site = nativeCutSites(current.bridges, native).find(s => !attempted.some(a => sameBridge(a, s.bridge)));
    if (!site) break;
    attempted.push(site.bridge);
    const base = {shape: shapeViolations(entry.sequence, current.glyph), prior: undefined};
    const set = restoredSet(current.bridges, site);
    const candidates = [];
    if (countOf(set) === entry.count) candidates.push({bridges: set, compensation: []});
    else candidates.push(...compensationSets(set, site, native, entry, countOf));
    if (debug) console.error(`[native-cut] 第 ${round + 1} 处：去 ${fmt(site.bridge)}（${length(site.bridge).toFixed(0)}）换回 ${site.restored.map(n => fmt(n) + `（${length(n).toFixed(0)}）`).join('、')}；直接重切${countOf(set) === entry.count ? '' : '笔数 ' + countOf(set) + ' 不符'}，候选 ${candidates.length}`);
    let best = null;
    for (const candidate of candidates.slice(0, MAX_CANDIDATES)) {
      // 试切抛错（上游求解器对个别桥集报 Malformed cost_matrix）按不采用处理，不能拖垮原本合格的结果。
      let trial = null;
      try { trial = rerun(candidate.bridges); } catch (error) { if (debug) console.error(`[native-cut]   试切抛错：${String(error?.message ?? error).slice(0, 80)}`); continue; }
      if (!structural(current, trial)) {
        if (debug) console.error(`[native-cut]   ${candidate.compensation.length ? '补偿去 ' + candidate.compensation.map(fmt).join(' ') : '直接'} → ${trial?.method} 区 ${trial?.raw?.length}/${entry.count} reasons ${trial?.reasons?.join('|') || '-'} 结构不合格`);
        continue;
      }
      const shape = shapeViolations(entry.sequence, trial.glyph);
      const scored = {trial, shape, prior: undefined, candidate};
      // 名形严格下降：再确认先验不变差；名形持平：只给第一个候选算一次先验（候选已按补偿少到多排序）。
      if (shape < base.shape || (shape === base.shape && !best)) {
        if (base.prior === undefined) base.prior = priorOf(current);
        scored.prior = priorOf(trial);
      }
      const better = betterScore(base, scored);
      if (debug) console.error(`[native-cut]   ${candidate.compensation.length ? '补偿去 ' + candidate.compensation.map(fmt).join(' ') : '直接'} → ${trial.method} 区 ${trial.raw.length} 名形 ${base.shape}→${shape} 先验不符 ${base.prior ?? '-'}→${scored.prior ?? '-'} ${better ? '可采用' : '不采用'}`);
      if (!better) continue;
      const changed = changedStrokes(entry.sequence, current, trial);
      // 局部性：区域没变的笔，中线也不许变，也不能被派到另一个原本就有的区域——草稿路径重切会重做整字对应，
      // 把无关笔对调掉的不是这个交点的修复。
      const existing = new Set(current.raw);
      const reshuffled = changed.filter(k => { const p = trial.glyph.strokes[k - 1], q = current.glyph.strokes[k - 1]; return p === q || existing.has(p); });
      if (reshuffled.length) { if (debug) console.error(`[native-cut]   第 ${reshuffled.join(',')} 笔落回原有区域（区域未变而中线变了，或对应被重排），不采用`); continue; }
      if (protectedStrokes?.size && changed.some(k => protectedStrokes.has(k))) { if (debug) console.error(`[native-cut]   改动了模板接管的槽位（第 ${changed.filter(k => protectedStrokes.has(k)).join(',')} 笔），不采用`); continue; }
      if (!raster(trial)) { if (debug) console.error('[native-cut]   栅格门禁不过'); continue; }
      if (!best || shape + (scored.prior ?? 0) < best.shape + (best.prior ?? 0)) best = {...scored, changed};
      if (best.shape === 0 && (best.prior ?? 0) === 0) break;
    }
    if (!best) continue;
    sites.push({removed: site.bridge, restored: site.restored, compensation: best.candidate.compensation,
      strokes: best.changed, scores: {shape: [base.shape, best.shape], prior: [base.prior ?? null, best.prior ?? null]}});
    if (debug) console.error(`[native-cut]   采用：改动笔 ${best.changed.join(',') || '-'}`);
    // 试切走草稿路径，部件模板的记录只在原结果上；切法没动到模板槽位，记录照旧带过去。
    current = {...best.trial, ...(out.component_template ? {component_template: out.component_template, component_templates: out.component_templates} : {})};
  }
  if (!sites.length) return out;
  // 试切走的是草稿路径，方法名会落成 saved_bridges（被当作人工草稿产物：跳过拓扑修正、计入人工字）；采用后沿用原结果的方法名，修复记录在 native_cut_repair。
  return {...current, method: current.method === 'saved_bridges' ? out.method : current.method, native_cut_repair: {version: NATIVE_CUT_REPAIR_VERSION, sites}};
}
