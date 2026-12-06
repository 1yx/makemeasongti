// 角部构造切点（corner-endpoint-construction）：口、日的左上／左下角没有原生端点对时，按约定构造切点。
// 前提：该部件除这个角之外切得对——洞在部件外框里四边的留白大致均匀（留白悬殊说明别的笔并进来了，该修的是那边，不在这里猜）。
// 内角＝部件洞轮廓离洞包围盒左上（左下）角最近的顶点；外角＝外轮廓在内角正上（下）方、部件外框顶边（底边）上的切分点（splitPathAtPoint）。
// 调用方经 applyExtraEndpoints 切开轮廓后把两点连成桥重切，并按笔数／提取／约定／几何门禁校验后才采用。
// 只对约定能确定切线位置的角构造；改本文件要递增版本号，让算法哈希变化。
import {splitPathAtPoint} from '../bridge-core.mjs';
import {conventionGroups} from '../conventions.mjs';
import {pathToSegments} from '../../../scripts/technical-validation/raster-node.mjs';

export const CORNER_CONSTRUCTION_VERSION = 'corner-construction-2026-12-06.2';
const MIN_CUT = 18, MAX_CUT = 160, MAX_EDGE_DISTANCE = 6;
// 洞到外框的留白：被切那边的留白不超过其他边最小留白的 2.2 倍、左右留白之比不超过 2.5，否则判定部件框被邻笔撑大。
const FAR_RATIO = 2.2, SIDE_RATIO = 2.5;

function boxOf(paths) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const path of paths) for (const [x0, y0, x1, y1] of pathToSegments(path)) {
    box[0] = Math.min(box[0], x0, x1); box[1] = Math.min(box[1], y0, y1);
    box[2] = Math.max(box[2], x0, x1); box[3] = Math.max(box[3], y0, y1);
  }
  return box.every(Number.isFinite) ? box : null;
}
const inside = (inner, outer, margin) => inner[0] >= outer[0] + margin && inner[2] <= outer[2] - margin && inner[1] >= outer[1] + margin && inner[3] <= outer[3] - margin;
const contains = (outer, inner, slack) => inner[0] >= outer[0] - slack && inner[2] <= outer[2] + slack && inner[1] >= outer[1] - slack && inner[3] <= outer[3] + slack;

function nearestVertex(path, target) {
  let best = null;
  for (const [x0, y0, x1, y1] of pathToSegments(path)) for (const p of [[x0, y0], [x1, y1]]) {
    const d = Math.hypot(p[0] - target[0], p[1] - target[1]);
    if (!best || d < best.d) best = {d, p};
  }
  return best;
}

// 外轮廓在内角正上（下）方那条边上的点：竖线 x＝内角横坐标与外轮廓各段的交点里，部件外框顶边（底边）附近的最高（低）者。
function edgeTarget(outer, x, top, box) {
  let y = top ? -Infinity : Infinity;
  for (const [x0, y0, x1, y1] of pathToSegments(outer)) {
    if (x < Math.min(x0, x1) - 1 || x > Math.max(x0, x1) + 1 || Math.abs(x1 - x0) < 1e-6) continue;
    const py = y0 + (x - x0) * (y1 - y0) / (x1 - x0);
    if (top ? py > box[3] + 4 || py < box[3] - 95 : py < box[1] - 4 || py > box[1] + 95) continue;
    y = top ? Math.max(y, py) : Math.min(y, py);
  }
  return Number.isFinite(y) ? [x, y] : null;
}

// 对每个「竖不到顶／不到底」命中给出构造结果：可用的给 bridge／extra／note，不可用的给 failed 原因（只用于诊断，不猜）。
export function constructCornerCuts(input, entry, models, out, hits) {
  const groups = conventionGroups(input.char, entry.sequence, {models});
  if (!groups?.length || !Array.isArray(input.contours) || !input.contours.length) return [];
  const results = [];
  const reject = (hit, failed, detail) => results.push({stroke: hit.stroke, rule: hit.rule, component: hit.component, failed, ...(detail !== undefined ? {detail} : {})});
  for (const hit of hits) {
    if (!/竖不到顶|竖不到底/.test(hit.rule)) continue;
    const group = groups.find(g => g.name === hit.component && g.strokes.includes(hit.stroke - 1));
    if (!group) continue;
    const box = boxOf(group.strokes.map(i => out.glyph.strokes[i]));
    if (!box) { reject(hit, '部件轮廓为空'); continue; }
    const top = /不到顶/.test(hit.rule), width = Math.max(1, box[2] - box[0]), height = Math.max(1, box[3] - box[1]);
    const contours = input.contours.map(path => ({path, box: boxOf([path])})).filter(c => c.box);
    const holes = contours.filter(c => inside(c.box, box, 6) && (c.box[2] - c.box[0]) * (c.box[3] - c.box[1]) >= 0.04 * width * height);
    if (!holes.length) { reject(hit, '部件框里没有洞'); continue; }
    // 日有两个洞：左上角用上洞，左下角用下洞。
    const hole = top ? holes.reduce((a, b) => a.box[3] > b.box[3] ? a : b) : holes.reduce((a, b) => a.box[1] < b.box[1] ? a : b);
    const margins = {left: hole.box[0] - box[0], right: box[2] - hole.box[2], top: box[3] - hole.box[3], bottom: hole.box[1] - box[1]};
    const far = top ? margins.top : margins.bottom, thinnest = Math.min(...Object.values(margins));
    // 四边留白要大致均匀：被切那边不能太厚，任何一边不能撑得太高太宽（否则是别的笔并进来了，该修的是那边）。
    if (far > FAR_RATIO * thinnest || Math.max(...Object.values(margins)) > SIDE_RATIO * thinnest) {
      reject(hit, '部件框被邻笔撑大（别的笔并进来了）', Object.fromEntries(Object.entries(margins).map(([k, v]) => [k, Math.round(v)]))); continue;
    }
    const outer = contours.filter(c => c !== hole && contains(c.box, hole.box, 2)).sort((a, b) => (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]) - (a.box[2] - a.box[0]) * (a.box[3] - a.box[1]))[0];
    if (!outer) { reject(hit, '没有包住洞的外轮廓'); continue; }
    const corner = top ? [hole.box[0], hole.box[3]] : [hole.box[0], hole.box[1]];
    const inner = nearestVertex(hole.path, corner);
    if (!inner || inner.d > 24) { reject(hit, '洞角没有顶点', inner?.d); continue; }
    const target = edgeTarget(outer.path, inner.p[0], top, box);
    if (!target) { reject(hit, '外框该处没有边'); continue; }
    const split = splitPathAtPoint(input.path, target);
    if (!split || split.distance > MAX_EDGE_DISTANCE) { reject(hit, '切分点离目标边太远', split?.distance?.toFixed?.(1)); continue; }
    const cut = Math.hypot(split.point[0] - inner.p[0], split.point[1] - inner.p[1]);
    if (cut < MIN_CUT || cut > MAX_CUT) { reject(hit, '切线长度不合常理', Math.round(cut)); continue; }
    const key = [inner.p, split.point].map(p => p.map(v => (+v).toFixed(3)).join(',')).sort().join('|');
    if (out.bridges.some(b => b.map(p => p.map(v => (+v).toFixed(3)).join(',')).sort().join('|') === key)) { reject(hit, '这条桥已在桥集里'); continue; }
    // 换刀：把角块分给横折（底横）的那条旧桥多半就从这个洞角出发、横向出去，补新刀时要去掉它，否则角块自成一体、笔数多一。
    const stale = out.bridges.filter(b => b.some(p => Math.hypot(p[0] - inner.p[0], p[1] - inner.p[1]) < 3)
      && b.some(p => top ? p[1] < split.point[1] - 4 && Math.hypot(p[0] - inner.p[0], p[1] - inner.p[1]) < MAX_CUT : p[1] > split.point[1] + 4 && Math.hypot(p[0] - inner.p[0], p[1] - inner.p[1]) < MAX_CUT));
    // 外角点落在部件顶边（底边）之下（上）超过 4 单位：带撇式衬线的角，切口止于衬线下的豁口，竖顶离框顶会留下一截衬线的高度（已验收 话 即如此，9.5%）。
    const flared = top ? split.point[1] < box[3] - 4 : split.point[1] > box[1] + 4;
    results.push({stroke: hit.stroke, rule: hit.rule, component: hit.component, bridge: [[inner.p[0], inner.p[1]], [split.point[0], split.point[1]]], extra: [[split.point[0], split.point[1]]], stale, flared,
      note: `内角 ${inner.p.map(Math.round).join(',')}（离洞角 ${Math.round(inner.d)}）→ 外角 ${split.point.map(Math.round).join(',')}（离边 ${split.distance.toFixed(1)}），切线长 ${Math.round(cut)}；留白 ${Object.values(margins).map(Math.round).join('/')}`});
  }
  return results;
}
