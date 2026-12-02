// 仍越界的笔画中线（OpenSpec repair-residual-outside-medians）：中线某个采样点落在本笔轮廓之外（端点或中段），页面只把端点沿中线收进笔画；
// 这里对每个越界点沿「相邻采样点」的方向（局部笔势）二分收，判据与测量同口径：点所在栅格像素被本笔填上（1024 栅格、像素中心落入），
// ；其余点不动；
// 连续多点越界（整段离开本笔）多半是对应错误，不在这里硬拉，返回 unresolved 交人。用进程内栅格测量复核：越界归零、其余指标不变。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {rasterize} from '../../../scripts/technical-validation/raster-node.mjs';

const inside = (polys, p) => polys.filter(poly => tool.svg.polygonContainsPoint(poly, p)).length % 2 === 1;
const MAX_PULL = 4; // 与审查页端点修复共用的字形单位上限。

// strokes／medians 按笔序槽位；返回 {medians, pulled:[{stroke,point,from,to}]} 或 {resolved:false, ...}。
export function pullOutsideMedianPoints(strokes, medians) {
  const out = medians.map(m => m ? m.map(p => [...p]) : m), pulled = [], unresolved = [];
  for (const s of strokes.keys()) {
    const line = out[s];
    if (!line || line.length < 2) continue;
    const polys = tool.svg.convertSVGPathToPaths(strokes[s]).map(r => tool.svg.getPolygonApproximation(r, 4));
    let mask = null;const filled = p => {if (!mask) mask = rasterize([strokes[s]], 1024);const px = Math.floor(p[0]), py = Math.floor(900 - p[1]);return px >= 0 && py >= 0 && px < 1024 && py < 1024 && mask[py * 1024 + px] === 1;};
    // 判据与测量同口径：点在本笔多边形内且所在像素已填（细尖处像素覆盖可能 <50%，沿笔势挪到已填像素即可）。
    const okCover = p => inside(polys, p) && filled(p);
    // 连续越界（相邻两点都在外）视为整段离开本笔：不拉。
    const outside = line.map(p => !filled(p));
    for (let k = 0; k < line.length; k++) {
      if (!outside[k]) continue;
      if ((k > 0 && outside[k - 1]) || (k + 1 < line.length && outside[k + 1])) {unresolved.push({stroke: s + 1, point: k, reason: 'consecutive_outside'}); continue;}
      const anchor = k === 0 ? line[1] : k === line.length - 1 ? line[k - 1] : (!outside[k - 1] ? line[k - 1] : line[k + 1]);
      const distance = Math.hypot(anchor[0] - line[k][0], anchor[1] - line[k][1]);
      let lo = 0, hi = Math.min(1, MAX_PULL / distance);
      const at = t => line[k].map((v, axis) => v + (anchor[axis] - v) * t);
      let bestT = okCover(at(hi)) ? hi : null;
      for (let it = 0; it < 12; it++) {const t = (lo + hi) / 2, p = [line[k][0] + (anchor[0] - line[k][0]) * t, line[k][1] + (anchor[1] - line[k][1]) * t];if (okCover(p)) {bestT = t; hi = t;} else lo = t;}
      if (bestT === null) {unresolved.push({stroke: s + 1, point: k, reason: 'no_coverage_along_direction'}); continue;}
      const t = bestT, to = [line[k][0] + (anchor[0] - line[k][0]) * t, line[k][1] + (anchor[1] - line[k][1]) * t];
      pulled.push({stroke: s + 1, point: k, from: line[k].map(v => +v.toFixed(2)), to: to.map(v => +v.toFixed(2))});
      line[k] = to;
    }
  }
  return unresolved.length ? {resolved: false, pulled, unresolved} : {resolved: pulled.length > 0, medians: out, pulled};
}
