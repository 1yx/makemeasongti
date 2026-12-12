// 部件切法约定（component-cut-conventions）：口、日 的左竖到顶、到底；口的右下角按位置；艹、木 的横竖交叉块归竖。
// 约定来自已验收数据的统计（scripts/convention-validation/）：已验收数据里违反 1–3%，积压候选里 15–24%。
// 只判这四类部件；部件树或轮廓对不上就不判。每条命中给一基笔号、规则名、度量与置信档。本模块不在算法哈希清单里，不改候选。
import {componentTree, strokeNodes} from './stroke-prior.mjs';
import {pathToSegments, rasterize} from '../../scripts/technical-validation/raster-node.mjs';

export const CONVENTION_VERSION = 'conventions-2026-12-12.1';
// 伸到外框某条边：离边不到部件高的 10%。分布是双峰的——已验收与积压里正确的切法都在 8% 以内（p95 6%），错的在 40% 以上；
// 10% 把两者分开，也不碰 群 那种 6% 的边缘情形。
export const EDGE_RATIO = 0.10;
// 口作左旁（⿰ 的第 0 个操作数）时是窄口：横折的竖脚落在底横上缘，离底不超过 max(高度的 12%, 底横粗细的 1.6 倍)。
export const FOOT_RATIO = 0.10, FOOT_THICKNESS = 2.2;
const RULES = {
  '口': {features: ['竖', '横折', '横'], checks: ['topLeft', 'bottomLeft', 'bottomRight']},
  '日': {features: ['竖', '横折', '横', '横'], checks: ['topLeft', 'bottomLeft']},
  '艹': {features: ['横', '竖', '竖'], checks: ['crossing']},
  '木': {features: ['横', '竖', '撇', '捺'], checks: ['crossing']},
};
const round3 = v => Math.round(v * 1000) / 1000;
const pct = v => Math.round(v * 100) + '%';

function outlineBox(paths) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const path of paths) {
    if (typeof path !== 'string' || !path) return null;
    for (const [x0, y0, x1, y1] of pathToSegments(path)) {
      box[0] = Math.min(box[0], x0, x1); box[1] = Math.min(box[1], y0, y1);
      box[2] = Math.max(box[2], x0, x1); box[3] = Math.max(box[3], y0, y1);
    }
  }
  return box.every(Number.isFinite) ? box : null;
}

const isUnder = (node, ancestor) => { for (let current = node; current; current = current.parent) if (current === ancestor) return true; return false; };

// 候选里符合约定检查条件的部件组：节点名在 RULES 里、笔画数与笔名都对得上。
export function conventionGroups(char, sequence, catalog) {
  const tree = componentTree(char, catalog.models);
  const located = tree ? strokeNodes(sequence, tree, catalog.models) : null;
  if (!located?.ok) return null;
  const groups = [];
  for (const node of located.nodes) {
    const rule = RULES[node.name];
    if (!rule) continue;
    const strokes = located.strokeNode.map((owner, i) => owner && isUnder(owner, node) ? i : -1).filter(i => i >= 0);
    if (strokes.length !== rule.features.length || strokes.some(i => sequence[i][0] !== rule.features[strokes.indexOf(i)])) continue;
    groups.push({name: node.name, strokes, rule, left: node.parent?.operator === '⿰' && node.slot === 0});
  }
  return groups;
}

// 逐笔标签图（256 栅格）：返回某点落在哪一笔（Glyph 笔画序号，0 为空）。
// 标签图取值：-1 空白或出界，≥0 为组内笔画序号。
function ownerAt(label, size, [x, y]) {
  const px = Math.floor(x * size / 1024), py = Math.floor((900 - y) * size / 1024);
  return px >= 0 && py >= 0 && px < size && py < size ? label[py * size + px] : -1;
}
function labelMap(strokes, size) {
  const label = new Int16Array(size * size).fill(-1);
  strokes.forEach((path, i) => { const mask = rasterize([path], size); for (let q = 0; q < mask.length; q++) if (mask[q] && label[q] < 0) label[q] = i; });
  return label;
}

// 约定检查。返回 {criterion, hits, missing}；hits 的 stroke 是 Glyph 里的一基笔号。
export function conventionChecks({char, glyph, sequence, catalog}) {
  const result = {criterion: CONVENTION_VERSION, hits: [], missing: []};
  if (!glyph?.strokes?.length || !Array.isArray(sequence) || glyph.strokes.length !== sequence.length) { result.missing.push('glyph'); return result; }
  const groups = conventionGroups(char, sequence, catalog);
  if (!groups) { result.missing.push('tree'); return result; }
  for (const group of groups) {
    const {name, strokes, rule} = group;
    const paths = strokes.map(i => glyph.strokes[i]);
    const box = outlineBox(paths), boxes = paths.map(p => outlineBox([p]));
    if (!box || boxes.some(b => !b)) { result.missing.push(name); continue; }
    const height = Math.max(1, box[3] - box[1]);
    const hit = (stroke, ruleName, detail, confidence, measure) => result.hits.push({stroke: stroke + 1, feature: sequence[stroke][0], rule: ruleName, detail, confidence, component: name, measure});
    if (rule.checks.includes('topLeft')) {
      const gap = box[3] - boxes[0][3];
      if (gap >= EDGE_RATIO * height) hit(strokes[0], `${name}左上角竖不到顶`, `竖顶离部件顶 ${pct(gap / height)}（约定：竖到顶，角块归竖）`, 'high', round3(gap / height));
    }
    if (rule.checks.includes('bottomLeft')) {
      const gap = boxes[0][1] - box[1];
      if (gap >= EDGE_RATIO * height) hit(strokes[0], `${name}左下角竖不到底`, `竖底离部件底 ${pct(gap / height)}（约定：竖到底）`, 'high', round3(gap / height));
    }
    if (rule.checks.includes('bottomRight')) {
      const gap = boxes[1][1] - box[1], thickness = Math.max(1, boxes[2][3] - boxes[2][1]);
      if (group.left) {
        if (gap > Math.max(FOOT_RATIO * height, FOOT_THICKNESS * thickness)) hit(strokes[1], '口右下角横折脚悬空', `左旁的口：横折的竖脚离底 ${pct(gap / height)}（约定：落在底横上缘）`, 'suspect', round3(gap / height));
      } else {
        // 「底」以底横的下缘为准，不以部件外框的底为准：撇穿过口左壁的字（石 右 占 的口），左壁的区域连着撇的尾巴伸到口底以下，
        // 外框的底跟着下移，横折明明到了自己的底（底横的下缘）却按「离底 11%」报不到底（破，用户 2026-12-12）。底横贴着口的下边，是稳的参照。
        // 「底」以底横的下缘为准（横折自己的底）：竖脚到了底横下缘就不算不到底——左壁伸得更低是别的笔（撇尾、下方的横）并进了左壁，不是横折的错
        // （破 的 石：撇穿过左壁，用户 2026-12-12；苟 同理）。竖脚在底横下缘以上时才量它离部件底多远。
        const footGap = boxes[1][1] - boxes[2][1];
        const gap = boxes[1][1] - box[1];
        if (footGap > EDGE_RATIO * height && gap >= EDGE_RATIO * height) hit(strokes[1], '口右下角横折不到底', `横折的竖脚离底 ${pct(gap / height)}（约定：横折到底，角块归横折）`, 'suspect', round3(gap / height));
      }
    }
    if (rule.checks.includes('crossing')) {
      const size = 256, label = labelMap(paths, size), horizontal = boxes[0];
      const cy = (horizontal[1] + horizontal[3]) / 2;
      const verticals = name === '艹' ? [1, 2] : [1];
      for (const k of verticals) {
        const cx = (boxes[k][0] + boxes[k][2]) / 2, owner = ownerAt(label, size, [cx, cy]);
        // 落在竖自己身上是对的；落在空白（细横处采样落空）不判。
        if (owner === -1 || owner === k) continue;
        const ownerStroke = strokes[owner];
        hit(ownerStroke, `${name}交叉块归${sequence[ownerStroke][0]}（约定归竖）`, `交叉中心 (${Math.round(cx)},${Math.round(cy)}) 落在第 ${ownerStroke + 1} 笔${sequence[ownerStroke][0]}上`, 'high', owner);
      }
    }
  }
  return result;
}
