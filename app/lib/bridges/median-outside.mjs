// 仍越界的笔画中线（OpenSpec repair-residual-outside-medians）：中线某个采样点落在本笔轮廓之外（端点或中段），页面只把端点沿中线收进笔画；
// 这里对每个越界点沿「相邻采样点」的方向（局部笔势）二分收到覆盖充足处（点在本笔多边形内，且向两侧各偏 1.5 单位仍在内），其余点不动；
// 连续多点越界（整段离开本笔）多半是对应错误，不在这里硬拉，返回 unresolved 交人。用进程内栅格测量复核：越界归零、其余指标不变。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';

const inside = (polys, p) => polys.filter(poly => tool.svg.polygonContainsPoint(poly, p)).length % 2 === 1;
const covered = (polys, p) => inside(polys, p) && [[1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]].every(d => inside(polys, [p[0] + d[0], p[1] + d[1]]));

// strokes／medians 按笔序槽位；返回 {medians, pulled:[{stroke,point,from,to}]} 或 {resolved:false, ...}。
export function pullOutsideMedianPoints(strokes, medians) {
  const out = medians.map(m => m ? m.map(p => [...p]) : m), pulled = [], unresolved = [];
  for (const s of strokes.keys()) {
    const line = out[s], polys = tool.svg.convertSVGPathToPaths(strokes[s]).map(r => tool.svg.getPolygonApproximation(r, 4));
    if (!line || line.length < 2) continue;
    // 连续越界（相邻两点都在外）视为整段离开本笔：不拉。
    const outside = line.map(p => !inside(polys, p));
    for (let k = 0; k < line.length; k++) {
      if (!outside[k]) continue;
      if ((k > 0 && outside[k - 1]) || (k + 1 < line.length && outside[k + 1])) {unresolved.push({stroke: s + 1, point: k, reason: 'consecutive_outside'}); continue;}
      const anchor = k === 0 ? line[1] : k === line.length - 1 ? line[k - 1] : (!outside[k - 1] ? line[k - 1] : line[k + 1]);
      let lo = 0, hi = 1, bestT = null;
      for (let it = 0; it < 12; it++) {const t = (lo + hi) / 2, p = [line[k][0] + (anchor[0] - line[k][0]) * t, line[k][1] + (anchor[1] - line[k][1]) * t];if (covered(polys, p)) {bestT = t; hi = t;} else lo = t;}
      if (bestT === null) {unresolved.push({stroke: s + 1, point: k, reason: 'no_coverage_along_direction'}); continue;}
      const t = bestT, to = [line[k][0] + (anchor[0] - line[k][0]) * t, line[k][1] + (anchor[1] - line[k][1]) * t];
      pulled.push({stroke: s + 1, point: k, from: line[k].map(v => +v.toFixed(2)), to: to.map(v => +v.toFixed(2))});
      line[k] = to;
    }
  }
  return unresolved.length ? {resolved: false, pulled, unresolved} : {resolved: pulled.length > 0, medians: out, pulled};
}
