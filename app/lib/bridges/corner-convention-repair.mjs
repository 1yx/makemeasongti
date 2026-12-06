// 约定驱动的角部补刀（component-cut-conventions，生成侧）：口的左上、左下角被横折或底横带走时（验收侧判「竖不到顶／不到底」），
// 在该角找上下成对的原生凹角端点（与围栏模板同一判据：都是角端点、相距 18–60、横向贴近），把这一对连成桥补进当前桥集重切。
// 只给候选桥；是否采用由调用方按重切结果决定（笔数、错误、约定命中、新阻断）。改本文件或 conventions.mjs 的阈值都要递增版本号，让算法哈希变化。
import {endpointsFor} from '../bridge-core.mjs';
import {conventionGroups} from '../conventions.mjs';
import {pathToSegments} from '../../../scripts/technical-validation/raster-node.mjs';

export const CORNER_REPAIR_VERSION = 'corner-repair-2026-12-06.1';
const MAX_SEPARATION = 60, MIN_SEPARATION = 18;

function outlineBox(paths) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const path of paths) for (const [x0, y0, x1, y1] of pathToSegments(path)) {
    box[0] = Math.min(box[0], x0, x1); box[1] = Math.min(box[1], y0, y1);
    box[2] = Math.max(box[2], x0, x1); box[3] = Math.max(box[3], y0, y1);
  }
  return box.every(Number.isFinite) ? box : null;
}

// 对每个「竖不到顶／不到底」命中给至多几条候选桥，按离角的距离排序。
export function cornerRepairPairs(input, entry, models, out, hits) {
  const groups = conventionGroups(input.char, entry.sequence, {models});
  if (!groups) return [];
  const {endpoints} = endpointsFor({...input, cap_precision: 'native', cut_style: 'straight'});
  const repairs = [];
  for (const hit of hits) {
    if (!/竖不到顶|竖不到底/.test(hit.rule)) continue;
    const group = groups.find(g => g.name === hit.component && g.strokes.some(i => i + 1 === hit.stroke));
    if (!group) continue;
    const box = outlineBox(group.strokes.map(i => out.glyph.strokes[i]));
    if (!box) continue;
    const width = Math.max(1, box[2] - box[0]), top = /不到顶/.test(hit.rule);
    const edge = top ? box[3] : box[1], direction = top ? -1 : 1;
    const near = endpoints.filter(e => e.corner && e.point[0] >= box[0] - 12 && e.point[0] <= box[0] + width * 0.3
      && (top ? e.point[1] <= edge + 12 && e.point[1] >= edge - 95 : e.point[1] >= edge - 12 && e.point[1] <= edge + 95));
    const pairs = [];
    for (const a of near) for (const b of near) {
      if (a === b) continue;
      const dy = Math.abs(a.point[1] - b.point[1]), dx = Math.abs(a.point[0] - b.point[0]);
      if (dy < MIN_SEPARATION || dy > MAX_SEPARATION || dx > Math.max(10, dy * 0.6)) continue;
      const upper = a.point[1] > b.point[1] ? a.point : b.point, lower = upper === a.point ? b.point : a.point;
      if (pairs.some(p => p[0] === upper[0] && p[1] === upper[1] && p[2] === lower[0] && p[3] === lower[1])) continue;
      // 离角越近越好：上端点离顶边（或下端点离底边）的距离
      const gap = Math.abs((top ? upper : lower)[1] - edge) + Math.abs(upper[0] - box[0]) * 0.5;
      pairs.push([upper[0], upper[1], lower[0], lower[1], gap]);
    }
    pairs.sort((p, q) => p[4] - q[4]);
    for (const [x0, y0, x1, y1] of pairs.slice(0, 3)) {
      const bridge = [[x0, y0], [x1, y1]], key = bridge.map(p => p.join(',')).sort().join('|');
      if (out.bridges.some(b => b.map(p => p.join(',')).sort().join('|') === key)) continue;
      repairs.push({stroke: hit.stroke, rule: hit.rule, component: hit.component, bridge});
    }
  }
  return repairs;
}
