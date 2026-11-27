// 折笔（撇折）中线重建：追踪中线在锐角折角处会提前转弯（撇还没走到笔尖就折回，或在折尖处绕圈）。
// 规则：中线沿本段中心线一直走到笔尖区域的正中（笔尖帽中心），再折回沿另一段的中心线走。
//   折尖——区域最左顶点往里 10px 处那条弦的中点（不够宽就再往里）；两腿在折尖的夹角须是回头折（>100°）；
//   两段——各沿「折尖→笔端」的轴线取若干站（离折尖 60px、离笔端 40px 以内不设站），每站取垂直弦的中点；弦明显过宽（两段合并处）的站跳过；
//   相邻点相距超过 70px 时按垂直弦中点补点，弧形的折段一条直线会穿出笔画。
//   起止点沿用原中线；所有点须在区域内，且每段不能来回折返。不满足就返回 null，沿用原中线。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';

export function acuteFoldMedian(feature, path, median, debug = null) {
 const fail = reason => { if (debug) debug(reason); return null; };
 if (feature !== '撇折' || !path || !median || median.length < 3) return fail('not-fold');
 const paths = tool.svg.convertSVGPathToPaths(path);
 if (!paths.length) return fail('no-path');
 const polys = paths.map(p => tool.svg.getPolygonApproximation(p, 4));
 const inside = point => polys.filter(poly => tool.svg.polygonContainsPoint(poly, point)).length % 2 === 1;
 const vertices = tool.svg.getPolygonApproximation(paths[0], 2);
 const start = median[0], end = median.at(-1);
 const unit = v => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };
 const chord = (base, normal) => {
  if (!inside(base)) return null;
  let lo = 0, hi = 0;
  while (lo < 200 && inside([base[0] - normal[0] * (lo + 1), base[1] - normal[1] * (lo + 1)])) lo++;
  while (hi < 200 && inside([base[0] + normal[0] * (hi + 1), base[1] + normal[1] * (hi + 1)])) hi++;
  return {mid: [base[0] + normal[0] * (hi - lo) / 2, base[1] + normal[1] * (hi - lo) / 2], width: lo + hi};
 };
 // 折尖帽中心：最左顶点往里，直到那条弦够宽且不过宽。
 const extreme = vertices.reduce((best, p) => p[0] < best[0] ? p : best, vertices[0]);
 const ys = vertices.map(p => p[1]);
 let fold = null;
 for (const inset of [10, 14, 18, 24, 30, 40]) {
  const x = extreme[0] + inset, hits = [];
  for (let y = Math.min(...ys); y <= Math.max(...ys); y += 1) if (inside([x, y])) hits.push(y);
  if (hits.length >= 12 && hits.length < 120) { fold = [x, (Math.min(...hits) + Math.max(...hits)) / 2]; break; }
 }
 if (!fold) return fail('no-fold');
 const u1 = unit([start[0] - fold[0], start[1] - fold[1]]), u2 = unit([end[0] - fold[0], end[1] - fold[1]]);
 if (u1[0] * u2[0] + u1[1] * u2[1] < Math.cos(80 * Math.PI / 180)) return fail('not-hairpin');
 // 一段：从折尖沿轴向笔端取站（返回按「折尖→笔端」的顺序），弦过宽的站跳过。
 const leg = to => {
  const axis = unit([to[0] - fold[0], to[1] - fold[1]]), normal = [-axis[1], axis[0]], length = Math.hypot(to[0] - fold[0], to[1] - fold[1]);
  const stations = Math.max(3, Math.min(9, Math.round(length / 40))), raw = [];
  for (let i = 1; i <= stations; i++) {
   const s = length - 40 - (length - 100) * i / stations;
   const c = chord([fold[0] + axis[0] * s, fold[1] + axis[1] * s], normal);
   if (c) raw.push(c);
  }
  if (raw.length < 1) return [];
  const typical = [...raw.map(c => c.width)].sort((a, b) => a - b)[Math.floor(raw.length / 2)];
  return raw.filter(c => c.width <= 1.6 * typical).map(c => c.mid).reverse();
 };
 const leg1 = leg(start).reverse(), leg2 = leg(end);
 if (leg1.length < 1 || leg2.length < 1) return fail('short-leg');
 // 长段补点：在两点中点处按垂直于该段的方向取弦中点。
 const densify = points => {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
   let a = out.at(-1);
   const b = points[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]), pieces = Math.ceil(d / 70);
   for (let j = 1; j < pieces; j++) {
    const t = j / pieces, base = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], axis = unit([b[0] - a[0], b[1] - a[1]]);
    const c = chord(base, [-axis[1], axis[0]]);
    out.push(c && c.width < 160 ? c.mid : base);
   }
   out.push(b);
  }
  return out;
 };
 const line = densify([start, ...leg1, fold, ...leg2, end]);
 if (!line.every(inside)) return fail('point-outside');
 const straight = points => { for (let i = 2; i < points.length; i++) { const a = [points[i - 1][0] - points[i - 2][0], points[i - 1][1] - points[i - 2][1]], b = [points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]]; if (a[0] * b[0] + a[1] * b[1] < 0) return false; } return true; };
 if (!straight([start, ...leg1, fold]) || !straight([fold, ...leg2, end])) return fail('zigzag');
 return line;
}
