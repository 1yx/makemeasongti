// 区域身份：两次提取之间按轮廓核对区域。同一组桥下提取的区域编号稳定；桥增删后，轮廓未变的区域按轮廓找回原来的编号，
// 轮廓变过的区域（被切开、合并、挪了刀）留给默认对应。笔序按槽位存（order[槽位]＝区号）、方向按区域存（reversed[区号]），
// 桥集变化时靠这里的映射把上一状态的对应带过来。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';

// 轮廓的规范键：各段起止控制点排序后拼接，与 extract 里识别原始轮廓的键同口径。
export const pathKey = path => tool.svg.convertSVGPathToPaths(path).flat().map(s => JSON.stringify([s.start, s.control || null, s.end])).sort().join(';');

function shape(path) {
  const polys = tool.svg.convertSVGPathToPaths(path).map(p => tool.svg.getPolygonApproximation(p, 4));
  const pts = polys.flat(), n = pts.length || 1;
  const c = pts.reduce((a, p) => [a[0] + p[0] / n, a[1] + p[1] / n], [0, 0]);
  // 质心与包围盒用循环累，不用展开（轮廓点数可达数万，展开会爆栈）。
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  pts.forEach(p => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); });
  return {c, box: [x0, y0, x1, y1], segs: polys.reduce((a, p) => a + p.length, 0)};
}
const boxDiff = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

// 返回 {map, dropped, fresh}：map[旧区号] = 新区号（-1 为没有唯一对应），dropped 旧区号列表，fresh 没有来源的新区号列表。
// 先按轮廓键精确匹配，再对剩下的按质心、包围盒、段数近似匹配（刀挪了几个单位以内的区域仍算同一区域），两方都唯一才成立。
export function matchRegions(previous, next, tolerance = 3) {
  const map = new Array(previous.length).fill(-1);
  const used = new Set();
  const keys = new Map();
  next.forEach((p, j) => { const k = pathKey(p); if (!keys.has(k)) keys.set(k, []); keys.get(k).push(j); });
  previous.forEach((p, i) => {
    const c = (keys.get(pathKey(p)) || []).filter(j => !used.has(j));
    if (c.length === 1) { map[i] = c[0]; used.add(c[0]); }
  });
  const rest = previous.map((p, i) => i).filter(i => map[i] < 0), open = next.map((p, j) => j).filter(j => !used.has(j));
  if (rest.length && open.length) {
    const a = rest.map(i => shape(previous[i])), b = open.map(j => shape(next[j]));
    const near = (s, t) => Math.abs(s.segs - t.segs) <= Math.max(2, s.segs * 0.02) && Math.hypot(s.c[0] - t.c[0], s.c[1] - t.c[1]) <= tolerance && boxDiff(s.box, t.box) <= tolerance;
    const byOld = a.map(s => b.map((t, k) => near(s, t) ? k : -1).filter(k => k >= 0));
    const byNew = b.map(t => a.map((s, k) => near(s, t) ? k : -1).filter(k => k >= 0));
    byOld.forEach((c, i) => {
      const k = c.length === 1 && byNew[c[0]].length === 1 ? c[0] : -1;
      if (k >= 0) { map[rest[i]] = open[k]; used.add(open[k]); }
    });
  }
  // 上游提取器在沙箱里运行，返回数组的原型属于另一个 realm；返回给外部的数组一律用本 realm 的 Array 重建，深比较才不会被原型卡住。
  return {map, dropped: Array.from(previous, (_, i) => i).filter(i => map[i] < 0), fresh: Array.from(next, (_, j) => j).filter(j => !used.has(j))};
}
