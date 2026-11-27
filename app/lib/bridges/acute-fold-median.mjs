// 锐角折笔（撇折、横撇）中线重建：追踪中线在折角处会提前转弯（撇还没走到笔尖就折回，或横撇的撇段缺失）。
// 按区域几何重做两段中心线：
//   折尖——区域在折尖方向上最远的顶点（撇折最左偏下、横撇最右偏上）；
//   折点——折尖往里第一处够宽的垂直弦的中点；
//   两段——各沿自身轴线取垂直弦的中点，弦比本段常态宽度宽得多（两段在折尖附近合并）时只取靠本段的那一侧
//   （撇折的撇段取弦的下部、折段取上部；横撇的横段取上部、撇段取下部）。起止点沿用原中线。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';

const FOLDS = {撇折: {tip: [-1, -0.2], first: 'lower', second: 'upper'}, 横撇: {tip: [1, 0.3], first: 'upper', second: 'lower'}};

export function acuteFoldMedian(feature, path, median, debug = null) {
 const fail = reason => { if (debug) debug(reason); return null; };
 const spec = FOLDS[feature];
 if (!spec || !path || !median || median.length < 4) return fail('not-fold');
 const paths = tool.svg.convertSVGPathToPaths(path);
 if (!paths.length) return fail('no-path');
 const polys = paths.map(p => tool.svg.getPolygonApproximation(p, 4));
 const inside = point => polys.filter(poly => tool.svg.polygonContainsPoint(poly, point)).length % 2 === 1;
 const vertices = tool.svg.getPolygonApproximation(paths[0], 2);
 const start = median[0], end = median.at(-1);
 const unit = v => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };
 const dot = (p, v) => p[0] * v[0] + p[1] * v[1];
 const d = unit(spec.tip);
 const tip = vertices.reduce((best, p) => dot(p, d) > dot(best, d) ? p : best, vertices[0]);
 // 垂直于方向 v、过 base 的弦：返回沿法向的两个端点偏移。
 const chord = (base, v) => {
  if (!inside(base)) return null;
  const n = [-v[1], v[0]];
  let lo = 0, hi = 0;
  while (lo < 200 && inside([base[0] - n[0] * (lo + 1), base[1] - n[1] * (lo + 1)])) lo++;
  while (hi < 200 && inside([base[0] + n[0] * (hi + 1), base[1] + n[1] * (hi + 1)])) hi++;
  return {n, lo, hi, width: lo + hi};
 };
 let fold = null;
 for (const k of [10, 14, 18, 24, 30, 40]) {
  const c = chord([tip[0] - d[0] * k, tip[1] - d[1] * k], d);
  if (c && c.width >= 12) { fold = [tip[0] - d[0] * k + c.n[0] * (c.hi - c.lo) / 2, tip[1] - d[1] * k + c.n[1] * (c.hi - c.lo) / 2]; break; }
 }
 if (!fold) return fail('no-fold');
 // 一段中心线：从折点沿轴向另一端取若干站；弦过宽时只取靠本段的一侧（side：lower 取 y 较小的一侧，upper 取 y 较大的一侧）。
 const leg = (from, to, side) => {
  const axis = unit([to[0] - from[0], to[1] - from[1]]), length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const stations = Math.max(3, Math.min(8, Math.round(length / 45))), raw = [];
  for (let i = 1; i <= stations; i++) {
   const s = length - (length - 10) * i / stations, base = [from[0] + axis[0] * s, from[1] + axis[1] * s];
   const c = chord(base, axis);
   if (c) raw.push({base, ...c});
  }
  if (raw.length < 2) return [];
  const typical = [...raw.map(c => c.width)].sort((a, b) => a - b)[Math.floor(raw.length / 2)];
  return raw.map(c => {
   if (c.width <= 1.6 * typical) return [c.base[0] + c.n[0] * (c.hi - c.lo) / 2, c.base[1] + c.n[1] * (c.hi - c.lo) / 2];
   // 法向 n 的正向是 y 大的一侧还是小的一侧，决定从哪一端截取 typical 的宽度。
   const upperSide = c.n[1] > 0 ? c.hi : c.lo, lowerSide = c.n[1] > 0 ? c.lo : c.hi;
   const offset = side === 'upper' ? upperSide - typical / 2 : lowerSide + typical / 2;
   return [c.base[0] + c.n[0] * offset, c.base[1] + c.n[1] * offset];
  });
 };
 const leg1 = leg(fold, start, spec.first), leg2 = leg(fold, end, spec.second).reverse();
 if (leg1.length < 2 || leg2.length < 2) return fail('short-leg');
 const line = [start, ...leg1, fold, ...leg2, end];
 if (!line.every(inside)) return fail('point-outside');
 const straight = points => { for (let i = 2; i < points.length; i++) { const a = [points[i - 1][0] - points[i - 2][0], points[i - 1][1] - points[i - 2][1]], b = [points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]]; if (a[0] * b[0] + a[1] * b[1] < 0) return false; } return true; };
 if (!straight([start, ...leg1, fold]) || !straight([fold, ...leg2, end])) return fail('zigzag');
 return line;
}
