// 嵌套操作数（OpenSpec nested-operand-templates）：部件树自顶向下选套用单位、按骨架路径取笔、按引导线归属取范围、范围一致性与 ⿰ 范围完整性的判据。
// 只做几何与归属，不读候选、不认「已确认」——来源由 app/server/candidates.mjs 给。
import {endpointsFor} from '../bridge-core.mjs';
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {bounds, fit, resample} from './shared.mjs';
import {regionScope} from './region-scope.mjs';

export const TWO_OPERAND = new Set(['⿰', '⿱', '⿸', '⿺', '⿿']);
// 引导线归属：区域里含该操作数至少这么多引导点，或一半以上的引导点属于它，即入选。
export const GUIDE_MIN = 6;
// 每个操作数至多试几个来源、每字至多试几份嵌套模板（1.2 的量测：非 ⿰ 两操作数字 2,234 个，操作数有已确认来源的 4,960/5,190，
// 其中来源 11 个以上的 2,205 个——木 这种独体部件在几百个字里出现，不设上限就成了 森 的 66 个 辶 来源那种规模）。
export const OPERAND_SOURCES = 3;
export const OPERAND_RESCUES = 12;

const note = (notes, stage, detail) => { if (notes) notes.push({stage, detail}); };
export const pathLabel = (char, node) => `${node.component}@${node.path.join('.')}`;

// 沿下标路径在部件树里取操作数：沿途每一级都得是两操作数结构。返回 {component, chain}，chain 是沿途的操作数名（含自身）。
export function resolveOperandPath(models, char, path) {
  let node = models[char]?.glyph;
  const chain = [];
  for (const index of path) {
    if (!TWO_OPERAND.has(node?.operator) || ![0, 1].includes(index) || !node.operandList[index]) return null;
    chain.push(node.operandList[index]);
    node = models[node.operandList[index]]?.glyph;
  }
  return chain.length ? {component: chain.at(-1), chain} : null;
}

// 部件树里某个部件名的全部下标路径（沿途都得是两操作数结构，不含根本身）：给「含它的已确认字」当来源用。
export function operandPathsTo(models, char, component) {
  const out = [];
  const walk = (name, path) => {
    if (path.length && name === component) {out.push(path); return;}
    const glyph = models[name]?.glyph;
    if (!TWO_OPERAND.has(glyph?.operator)) return;
    glyph.operandList.forEach((child, index) => walk(child, [...path, index]));
  };
  walk(char, []);
  return out.map(path => ({path, ...resolveOperandPath(models, char, path)}));
}

// 部件树自顶向下：节点有已确认来源就整体作为一个套用单位（不再下钻），没有才拆到下一级；没有来源的叶子也列出（调用方按来源为空处理）。
// 返回按深度优先排的 {component, path, chain}。
export function operandNodes(models, char, hasSource) {
  const root = models[char]?.glyph, out = [];
  const walk = (name, path, chain) => {
    out.push({component: name, path, chain});
    if (hasSource(name)) return;
    const glyph = models[name]?.glyph;
    if (!TWO_OPERAND.has(glyph?.operator)) return;
    glyph.operandList.forEach((child, index) => walk(child, [...path, index], [...chain, child]));
  };
  if (TWO_OPERAND.has(root?.operator)) root.operandList.forEach((child, index) => walk(child, [index], [child]));
  return out;
}

// 骨架原子里属于该操作数的笔（下标）：atom.path 的前 path.length 项是「名字[下标]」，与路径一一对应，末项是叶子名。
export function operandStrokes(atoms, char, {path, chain}) {
  return atoms.flatMap((atom, i) => atom.path.length > path.length &&
    path.every((index, k) => atom.path[k] === `${k ? chain[k - 1] : char}[${index}]`) ? [i] : []);
}

// 操作数各笔引导线在整字范围里的包围盒宽高比（引导线按整字范围贴附，同 generate.mjs；纵轴翻转不影响宽高比）。
// 没有引导点时为 null。
export function operandRatio(atoms, strokes, target = null) {
  if (!strokes.length) return null;
  const box = bounds(atoms.flatMap(a => a.points));
  const b = bounds(strokes.flatMap(i => target ? fit(atoms[i].points, box, target) : atoms[i].points));
  return (b[2] - b[0]) / (b[3] - b[1]);
}

// 字形范围：轮廓路径的包围盒（与 generate.mjs 的 target 同口径）。
export const glyphBox = path => bounds(tool.svg.convertSVGPathToPaths(path).flat().flatMap(s => [s.start, s.end]));

// 引导线归属：每个区域（result.raw 的下标）里落了哪些笔的多少个引导点。引导线先重采样成 24 点（直笔的骨架只有两个端点）；
// 区域按奇偶包含判断（与审查页同法）；落在不止一个区域（共享边）或没有区域里的点不算。
export function guideOwnership(result, guide) {
  const polys = result.raw.map(path => tool.svg.convertSVGPathToPaths(path).map(ring => tool.svg.getPolygonApproximation(ring, 4)));
  const owners = polys.map(() => new Map());
  guide.forEach((line, stroke) => (line?.length > 1 ? resample(line) : []).forEach(point => {
    let hit = -1;
    polys.forEach((rings, region) => {
      if (rings.filter(poly => tool.svg.polygonContainsPoint(poly, point)).length % 2 === 1) { if (hit >= 0) {hit = -2; return;} hit = region; }
    });
    if (hit >= 0) owners[hit].set(stroke, (owners[hit].get(stroke) ?? 0) + 1);
  }));
  return owners;
}

// 每个区域的端点集合（轮廓上各段的起止点）。
const regionPoints = path => new Set(tool.svg.convertSVGPathToPaths(path).flat().flatMap(s => [s.start.join(','), s.end.join(',')]));
// D1 的区域选择：返回入选区域（result.raw 的下标）或 null（记原因）。
export function selectOperandRegions({bridges, result, guide, strokes, min = GUIDE_MIN}, notes = null) {
  const own = new Set(strokes);
  const rows = guideOwnership(result, guide).map((counts, region) => {
    const mine = [...counts].reduce((sum, [stroke, n]) => own.has(stroke) ? sum + n : sum, 0);
    return {region, mine, total: [...counts.values()].reduce((sum, n) => sum + n, 0)};
  });
  const selected = new Set(rows.filter(r => r.mine >= min || (r.total > 0 && r.mine * 2 > r.total)).map(r => r.region));
  const silent = rows.filter(r => !r.total && !selected.has(r.region));
  if (silent.length) {
    const points = result.raw.map(regionPoints);
    const neighbors = result.raw.map(() => new Set());
    for (const bridge of bridges) {
      const ends = bridge.map(point => point.join(','));
      const touching = points.flatMap((set, region) => ends.every(end => set.has(end)) ? [region] : []);
      for (const a of touching) for (const b of touching) if (a !== b) neighbors[a].add(b);
    }
    const box = selected.size ? bounds(result.raw.filter((_, region) => selected.has(region)).flatMap(path => tool.svg.convertSVGPathToPaths(path).flat().flatMap(s => [s.start, s.end]))) : null;
    for (const {region} of silent) {
      const adjacent = [...neighbors[region]];
      const b = bounds(tool.svg.convertSVGPathToPaths(result.raw[region]).flat().flatMap(s => [s.start, s.end]));
      const enclosed = !!box && b[0] >= box[0] - 1 && b[2] <= box[2] + 1 && b[1] >= box[1] - 1 && b[3] <= box[3] + 1;
      if ((adjacent.length && adjacent.every(r => selected.has(r))) || (!adjacent.length && enclosed)) selected.add(region);
    }
  }
  if (process.env.XG_DEBUG) console.error(`[operand-scope] 笔 ${strokes.map(i => i + 1).join(',')} 引导线归属：${rows.filter(r => r.mine || r.total).map(r => `区${r.region + 1} ${r.mine}/${r.total}`).join(' ')} → 入选 ${[...selected].sort((a, b) => a - b).map(r => r + 1).join(',') || '无'}`);
  if (!selected.size || selected.size === result.raw.length) {
    note(notes, 'scope', `引导线归属选不出范围（入选 ${selected.size}/${result.raw.length} 个区域）`);
    return null;
  }
  return selected;
}

// D1：按引导线归属选区域 → regionScope，得到带接缝的范围。取不到返回 null 并记原因。
export function operandScopeByGuide({input, bridges, result, guide, strokes, min = GUIDE_MIN}, notes = null) {
  const selected = selectOperandRegions({bridges, result, guide, strokes, min}, notes);
  if (!selected) return null;
  let scope;
  try {scope = regionScope({...input, raw: result.raw, bridges}, selected);}
  catch (error) {note(notes, 'scope', `入选区域 [${[...selected].sort((a, b) => a - b).map(r => r + 1)}] 劈轮廓出错：${error?.message ?? error}`); return null;}
  if (!scope) {note(notes, 'scope', `入选区域 [${[...selected].sort((a, b) => a - b).map(r => r + 1)}] 的接缝劈不出单侧轮廓`); return null;}
  return {...scope, byGuide: true, regions: [...selected]};
}

// D7：重切后操作数的引导点落在哪些区域（整字结果里的下标 → 该操作数的点数，不含 0 的）。
export function operandRegions(result, guide, strokes) {
  const own = new Set(strokes);
  return new Map(guideOwnership(result, guide).flatMap((counts, region) => {
    const mine = [...counts].reduce((sum, [stroke, n]) => own.has(stroke) ? sum + n : sum, 0);
    return mine ? [[region, mine]] : [];
  }));
}

// D2：⿰ 原取法给的范围是否明显不完整——凹角端点不到模板切刀凹角端点的一半，或模板有切刀而范围里既没有原生切刀、凹角也不够。
export function scopeIncomplete(template, scope) {
  const corners = scope.endpoints.filter(e => e.corner).length;
  const needed = (template.cornerPairs ?? []).flat().filter(Boolean).length;
  const native = endpointsFor(scope.input).bridges.length;
  return corners * 2 < needed || (!native && template.bridges.length > 0 && corners < needed);
}
