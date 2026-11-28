// 折笔（撇折、横撇）中线重建：追踪中线在锐角折角处会提前转弯（撇还没走到笔尖就折回，或在折尖处绕圈）。
// 规则：中线沿本段中心线一直走到笔尖区域的正中（笔尖帽中心），再折回沿另一段的中心线走。
//   两段沿用追踪中线自己的采样点（它们在笔画中心线上），只把追踪中线自己的折角附近（其折尖方向最远点周围 60px）的点去掉，
//   换成笔尖帽中心这一顶点；被拉长的段按垂直弦中点补点（弦的中点在中心线上，弧形的折段一条直线会穿出笔画或贴边）。
//   折尖帽中心：区域在折尖方向（撇折最左、横撇最右）最远顶点往里 10px 那一列里、贴着该顶点高度的那段连续区间的中点（不够宽就再往里）；
//   两腿从折尖出发的夹角须是回头折（<80°）。所有点须在区域内，每段不能来回折返；不满足就返回 null，沿用原中线。
// 横撇的追踪中线只描到「右端→汇合点→撇」（横的左段整段缺失）或在汇合处绕行（先下探再回到右端）时，原规则不够用：
//   原规则失败且追踪中线有此缺陷（pieFoldDefect）时改用 buildFoldPie——把中线统一成 横左端→撇尖 再分腿，横段按区域自己量
//   （从折尖沿横的中心行向左），撇段只收横带以下的点，汇合点作转折，返回时换回原方向（reversed 标志按原方向算）。
//   原规则能重建的字（祭）和追踪中线本来可用的字（鲍 多 夕）都不受影响。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';

export function acuteFoldMedian(feature, path, median, debug = null) {
 const pie = () => buildFoldPie(feature, path, median, debug, false) || buildFoldPie(feature, path, median, debug, true);
 // 横撇的追踪中线有缺陷（只描到「右端→撇」、或在汇合处绕行）时先用 buildFoldPie：原规则按追踪中线的顺序分腿，遇到这种中线会把绕行原样拼回去。
 if (feature === '横撇' && pieFoldDefect(median)) { const p = pie(); if (p) return p; }
 // 先按原规则（紧挨折尖的整段直连、弦上点须在区域内）重建。
 const strict = buildFold(feature, path, median, null, false);
 // 横撇：追踪中线从撇尖起时原规则把两腿颠倒，拼出来的线会在汇合处绕行（鱼 第 2 笔）——这种结果不采用，改用 buildFoldPie。
 if (strict && !(feature === '横撇' && pieFoldDefect(strict))) return strict;
 // 失败时再用放宽规则（折尖 60px 以外按弦中点补点、弦上点出区时沿法向找回）；放宽规则只给「直角折进笔尖」的追踪中线用
 // （系 的撇折：先竖直落到折段下沿、再水平伸到笔尖）；追踪中线本身可用的字（已验收的 练，区域最左是交叉矩形的共享部分）保持原样。
 if (foldApproachDefect(median)) {
  const relaxed = buildFold(feature, path, median, debug, true);
  if (relaxed && !(feature === '横撇' && pieFoldDefect(relaxed))) return relaxed;
 }
 if (feature === '横撇' && strict) { const p = pie(); if (p) return p; }
 if (debug) debug('tracer-kept');
 return null;
}

function buildFoldPie(feature, path, median, debug, relaxed) {
 const fail = reason => { if (debug) debug(reason); return null; };
 if (!['撇折', '横撇'].includes(feature) || !path || !median || median.length < 3) return fail('not-fold');
 const sign = feature === '横撇' ? 1 : -1;
 // 横撇的追踪中线可从任一端起（撇尖→横左端，或右端→撇尖）：按「横段在上」把工作副本统一成 横左端→…→撇尖 再分腿，返回时再换回原方向（reversed 标志是按原方向算的）。
 const flipped = feature === '横撇' && median[0][1] < median.at(-1)[1];
 if (flipped) median = [...median].reverse();
 const paths = tool.svg.convertSVGPathToPaths(path);
 if (!paths.length) return fail('no-path');
 const polys = paths.map(p => tool.svg.getPolygonApproximation(p, 4));
 const inside = point => polys.filter(poly => tool.svg.polygonContainsPoint(poly, point)).length % 2 === 1;
 const vertices = tool.svg.getPolygonApproximation(paths[0], 2);
 const unit = v => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };
 // 折尖帽中心
 const extreme = vertices.reduce((best, p) => sign * p[0] > sign * best[0] ? p : best, vertices[0]);
 const ys = vertices.map(p => p[1]);
 let fold = null;
 for (const inset of [10, 14, 18, 24, 30, 40]) {
  const x = extreme[0] - sign * inset, runs = [];
  let run = null;
  for (let y = Math.min(...ys); y <= Math.max(...ys); y += 1) {
   if (inside([x, y])) { if (!run) run = [y, y]; else run[1] = y; }
   else if (run) { runs.push(run); run = null; }
  }
  if (run) runs.push(run);
  const hit = runs.filter(([lo, hi]) => hi - lo >= 12 && hi - lo < 120).sort((a, b) => Math.abs((a[0] + a[1]) / 2 - extreme[1]) - Math.abs((b[0] + b[1]) / 2 - extreme[1]))[0];
  if (hit) { fold = [x, (hit[0] + hit[1]) / 2]; break; }
 }
 if (!fold) return fail('no-fold');
 // 追踪中线自己的折角 = 其最左（横撇：最右）点；去掉它周围 60px 内的点。
 const c = median.reduce((best, p, i) => sign * p[0] > sign * median[best][0] ? i : best, 0);
 const far = p => Math.hypot(p[0] - median[c][0], p[1] - median[c][1]) > 60;
 let leg1 = median.slice(0, c).filter(far), leg2 = median.slice(c + 1).filter(far);
 let joint = null, measured = false;
 if (feature === '横撇') {
  // 横撇的横段压在撇段上：追踪中线在汇合处会先下探再回到右端（鱼 第 2 笔）。横带 = 折尖处竖直内含区段，左腿只收横带内的点、右腿只收横带外的点；
  // 折角之后留在横带里的最后一个追踪点（撇从横下方离开处）作为进入撇段的转折点——从笔头直接连到撇段会穿出笔画。
  let lo = 0, hi = 0;
  while (lo < 120 && inside([fold[0], fold[1] - lo - 1])) lo++;
  while (hi < 120 && inside([fold[0], fold[1] + hi + 1])) hi++;
  const bandHalf = (lo + hi) / 2 + 3;
  const inBand = p => Math.abs(p[1] - fold[1]) <= bandHalf;
  joint = median.slice(c + 1).filter(p => !far(p) || inBand(p)).at(-1) ?? null;
  leg1 = leg1.filter(inBand);
  leg2 = leg2.filter(p => !inBand(p));
  // 横的左端：从折尖沿横的中心行向左量到出区处。
  let x0 = fold[0];
  while (x0 > fold[0] - 400 && inside([x0 - 1, fold[1]])) x0--;
  const span = fold[0] - x0;
  // 追踪左腿没伸到横的左端（追踪中线只描到「右端→撇」或横段中段：鳞 第 16 笔、鱼 第 2 笔）时，横段按区域自己量：
  // 每隔约 60px 取一点，纵坐标取该列横带上沿加上横带厚度的一半（厚度在折尖左侧 40px 处量，那里没有撇段）。
  if (span >= 80 && (!leg1.length || leg1[0][0] > x0 + 40)) {
   measured = true;
   let cx = fold[0] - 40;
   if (!inside([cx, fold[1]])) cx = fold[0];
   let up = 0, down = 0;
   while (up < 120 && inside([cx, fold[1] - up - 1])) up++;
   while (down < 120 && inside([cx, fold[1] + down + 1])) down++;
   const thickness = up + down;
   leg1 = [];
   for (let x = x0 + 6; x < fold[0] - 40; x += 60) {
    let top = 0;
    while (top < 120 && inside([x, fold[1] - top - 1])) top++;
    leg1.push([x, fold[1] - top + Math.min(thickness, 2 * top + 1) / 2]);
   }
   // 量出来的点须仍在横带里（鱼 自动路径的第 2 笔区域只有撇的上段和笔头、没有横：斜带被当成横段），否则放弃重建、沿用原中线。
   if (leg1.some(p => Math.abs(p[1] - fold[1]) > 2 * bandHalf)) leg1 = [];
  }
 }
 if (!leg1.length || !leg2.length) return fail('short-leg');
 const start = leg1[0], end = leg2.at(-1);
 const u1 = unit([start[0] - fold[0], start[1] - fold[1]]), u2 = unit([end[0] - fold[0], end[1] - fold[1]]);
 if (u1[0] * u2[0] + u1[1] * u2[1] < Math.cos(80 * Math.PI / 180)) return fail('not-hairpin');
 // 两腿近乎共线（撇腿其实还是横：夤 第 2 笔的区域里没有撇）时不重建。
 if (u1[0] * u2[0] + u1[1] * u2[1] > Math.cos(20 * Math.PI / 180)) return fail('flat-legs');
 // 两段上保留的追踪点各自挪到该处垂直于本段轴线的弦中点：宽窄不一的折段里追踪中线常贴一侧（鳞 第 16 笔横撇的撇段贴右缘）。
 // 挪动后须都在区域内且不朝折尖方向折返，否则该段保留追踪点。
 const centered = (points, from) => {
  const axis = unit([points.at(-1)[0] - from[0], points.at(-1)[1] - from[1]]), normal = [-axis[1], axis[0]];
  const measure = pt => {
   if (!inside(pt)) return null;
   let lo = 0, hi = 0;
   while (lo < 200 && inside([pt[0] - normal[0] * (lo + 1), pt[1] - normal[1] * (lo + 1)])) lo++;
   while (hi < 200 && inside([pt[0] + normal[0] * (hi + 1), pt[1] + normal[1] * (hi + 1)])) hi++;
   return {width: lo + hi, mid: [pt[0] + normal[0] * (hi - lo) / 2, pt[1] + normal[1] * (hi - lo) / 2]};
  };
  const all = points.map(measure), widths = all.filter(Boolean).map(c => c.width).sort((x, y) => x - y);
  if (!widths.length) return points;
  // 弦比本段常态宽度宽得多处（两段合并、横撇的横段压在撇段上）不挪，保留追踪点。
  const typical = widths[Math.floor(widths.length / 2)];
  const moved = points.map((pt, i) => all[i] && all[i].width <= 2 * typical ? all[i].mid : pt);
  const dir = unit([points.at(-1)[0] - from[0], points.at(-1)[1] - from[1]]);
  const monotone = moved.every((pt, i) => { if (!i) return true; const a = [pt[0] - moved[i - 1][0], pt[1] - moved[i - 1][1]]; const l = Math.hypot(a[0], a[1]) || 1; return (a[0] * dir[0] + a[1] * dir[1]) / l > -0.1; });
  return monotone && moved.every(inside) ? moved : points;
 };
 // 量出来的横段点已在横带中点，不再向弦中点挪（汇合处竖直弦会伸进撇段，中点被拉下去）。
 const leg1c = measured ? leg1 : centered(leg1, fold), leg2c = centered(leg2, fold);
 // 长段补点：在两点之间按垂直于该段的弦的中点插点；弦中点须在区域内。
 const densify = points => {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
   const a = out.at(-1), b = points[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]), pieces = Math.ceil(d / 60);
   for (let j = 1; j < pieces; j++) {
    const t = j / pieces, axis = unit([b[0] - a[0], b[1] - a[1]]), normal = [-axis[1], axis[0]];
    // 从线段上的点沿法向两侧量到边界，取中点；线段上的点本身不在区域内时放弃补点（由出区检查兜底）。
    let base = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    // 放宽规则：弦上的点不在区域内（折段中心线是弯的，系 的撇折）时，沿法向找最近的区域内点再量两侧边。
    if (!inside(base) && relaxed) {
     let found = null;
     for (let k = 1; k <= 200 && !found; k++) for (const sgn of [1, -1]) { const q = [base[0] + normal[0] * k * sgn, base[1] + normal[1] * k * sgn]; if (inside(q)) { found = q; break; } }
     if (!found) { out.push(base); continue; }
     base = found;
    }
    if (!inside(base)) { out.push(base); continue; }
    // 紧挨折尖 60px 以内不向两侧边的中点靠：折尖处斜段与折段相交，沿法向量到的「中点」会偏到折段一侧（哟 的撇折直角折进笔尖）；
    // 以外的部分照常补点（系 的撇折折段中心线是弯的，整段直连会穿出笔画）。
    const nearFold = a === fold || b === fold;
    if (nearFold && (!relaxed || Math.hypot(b[0] - a[0], b[1] - a[1]) * t <= 60)) { out.push(base); continue; }
    let lo = 0, hi = 0;
    while (lo < 200 && inside([base[0] - normal[0] * (lo + 1), base[1] - normal[1] * (lo + 1)])) lo++;
    while (hi < 200 && inside([base[0] + normal[0] * (hi + 1), base[1] + normal[1] * (hi + 1)])) hi++;
    base = [base[0] + normal[0] * (hi - lo) / 2, base[1] + normal[1] * (hi - lo) / 2];
    out.push(base);
   }
   out.push(b);
  }
  return out;
 };
 // 两段各自补点、各自检查（折尖处本来就是折返，不能整条线一起查）；出区检查只针对新插入的点，追踪中线自己的端点可能在近似多边形边缘外一丝。
 const first = densify([...leg1c, fold]), second = densify([fold, ...(joint ? [joint] : []), ...leg2c]);
 const added = [...first.slice(leg1.length - 1), ...second.slice(1, -1)];
 if (!added.every(inside)) { if (debug) debug('outside ' + JSON.stringify(added.filter(p => !inside(p)).map(p => p.map(Math.round)))); return fail('point-outside'); }
 const straight = points => { for (let i = 2; i < points.length; i++) { const a = [points[i - 1][0] - points[i - 2][0], points[i - 1][1] - points[i - 2][1]], b = [points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]]; if (a[0] * b[0] + a[1] * b[1] < 0) return false; } return true; };
 if (!straight(first) || !straight(second)) return fail('zigzag');
 const line = [...first, ...second.slice(1)];
 // 换回追踪中线原来的方向。
 return flipped ? [...line].reverse() : line;
}

// 撇折描迹中线「直角折进笔尖」的判定：折尖（最左点）前 80px 内，有一段近乎轴向（横纵行程之比 < 0.3）且与撇段整体方向偏差超过 40°。
// 正常的回头折斜着走进笔尖（缔 的撇折），描迹中线出错时会先竖直落到折段下沿、再水平伸到笔尖（绢 哟 的撇折）。


function buildFold(feature, path, median, debug, relaxed) {
 const fail = reason => { if (debug) debug(reason); return null; };
 if (!['撇折', '横撇'].includes(feature) || !path || !median || median.length < 3) return fail('not-fold');
 const sign = feature === '横撇' ? 1 : -1;
 const paths = tool.svg.convertSVGPathToPaths(path);
 if (!paths.length) return fail('no-path');
 const polys = paths.map(p => tool.svg.getPolygonApproximation(p, 4));
 const inside = point => polys.filter(poly => tool.svg.polygonContainsPoint(poly, point)).length % 2 === 1;
 const vertices = tool.svg.getPolygonApproximation(paths[0], 2);
 const start = median[0], end = median.at(-1);
 const unit = v => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };
 // 折尖帽中心
 const extreme = vertices.reduce((best, p) => sign * p[0] > sign * best[0] ? p : best, vertices[0]);
 const ys = vertices.map(p => p[1]);
 let fold = null;
 for (const inset of [10, 14, 18, 24, 30, 40]) {
  const x = extreme[0] - sign * inset, runs = [];
  let run = null;
  for (let y = Math.min(...ys); y <= Math.max(...ys); y += 1) {
   if (inside([x, y])) { if (!run) run = [y, y]; else run[1] = y; }
   else if (run) { runs.push(run); run = null; }
  }
  if (run) runs.push(run);
  const hit = runs.filter(([lo, hi]) => hi - lo >= 12 && hi - lo < 120).sort((a, b) => Math.abs((a[0] + a[1]) / 2 - extreme[1]) - Math.abs((b[0] + b[1]) / 2 - extreme[1]))[0];
  if (hit) { fold = [x, (hit[0] + hit[1]) / 2]; break; }
 }
 if (!fold) return fail('no-fold');
 const u1 = unit([start[0] - fold[0], start[1] - fold[1]]), u2 = unit([end[0] - fold[0], end[1] - fold[1]]);
 if (u1[0] * u2[0] + u1[1] * u2[1] < Math.cos(80 * Math.PI / 180)) return fail('not-hairpin');
 // 追踪中线自己的折角 = 其最左点；去掉它周围 60px 内的点。
 const c = median.reduce((best, p, i) => sign * p[0] > sign * median[best][0] ? i : best, 0);
 const far = p => Math.hypot(p[0] - median[c][0], p[1] - median[c][1]) > 60;
 const leg1 = median.slice(0, c).filter(far), leg2 = median.slice(c + 1).filter(far);
 if (!leg1.length || !leg2.length) return fail('short-leg');
 // 两段上保留的追踪点各自挪到该处垂直于本段轴线的弦中点：宽窄不一的折段里追踪中线常贴一侧（鳞 第 16 笔横撇的撇段贴右缘）。
 // 挪动后须都在区域内且不朝折尖方向折返，否则该段保留追踪点。
 const centered = (points, from) => {
  const axis = unit([points.at(-1)[0] - from[0], points.at(-1)[1] - from[1]]), normal = [-axis[1], axis[0]];
  const measure = pt => {
   if (!inside(pt)) return null;
   let lo = 0, hi = 0;
   while (lo < 200 && inside([pt[0] - normal[0] * (lo + 1), pt[1] - normal[1] * (lo + 1)])) lo++;
   while (hi < 200 && inside([pt[0] + normal[0] * (hi + 1), pt[1] + normal[1] * (hi + 1)])) hi++;
   return {width: lo + hi, mid: [pt[0] + normal[0] * (hi - lo) / 2, pt[1] + normal[1] * (hi - lo) / 2]};
  };
  const all = points.map(measure), widths = all.filter(Boolean).map(c => c.width).sort((x, y) => x - y);
  if (!widths.length) return points;
  // 弦比本段常态宽度宽得多处（两段合并、横撇的横段压在撇段上）不挪，保留追踪点。
  const typical = widths[Math.floor(widths.length / 2)];
  const moved = points.map((pt, i) => all[i] && all[i].width <= 2 * typical ? all[i].mid : pt);
  const dir = unit([points.at(-1)[0] - from[0], points.at(-1)[1] - from[1]]);
  const monotone = moved.every((pt, i) => { if (!i) return true; const a = [pt[0] - moved[i - 1][0], pt[1] - moved[i - 1][1]]; const l = Math.hypot(a[0], a[1]) || 1; return (a[0] * dir[0] + a[1] * dir[1]) / l > -0.1; });
  return monotone && moved.every(inside) ? moved : points;
 };
 const leg1c = centered(leg1, fold), leg2c = centered(leg2, fold);
 // 长段补点：在两点之间按垂直于该段的弦的中点插点；弦中点须在区域内。
 const densify = points => {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
   const a = out.at(-1), b = points[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]), pieces = Math.ceil(d / 60);
   for (let j = 1; j < pieces; j++) {
    const t = j / pieces, axis = unit([b[0] - a[0], b[1] - a[1]]), normal = [-axis[1], axis[0]];
    // 从线段上的点沿法向两侧量到边界，取中点；线段上的点本身不在区域内时放弃补点（由出区检查兜底）。
    let base = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    // 放宽规则：弦上的点不在区域内（折段中心线是弯的，系 的撇折）时，沿法向找最近的区域内点再量两侧边。
    if (!inside(base) && relaxed) {
     let found = null;
     for (let k = 1; k <= 200 && !found; k++) for (const sgn of [1, -1]) { const q = [base[0] + normal[0] * k * sgn, base[1] + normal[1] * k * sgn]; if (inside(q)) { found = q; break; } }
     if (!found) { out.push(base); continue; }
     base = found;
    }
    if (!inside(base)) { out.push(base); continue; }
    // 紧挨折尖 60px 以内不向两侧边的中点靠：折尖处斜段与折段相交，沿法向量到的「中点」会偏到折段一侧（哟 的撇折直角折进笔尖）；
    // 以外的部分照常补点（系 的撇折折段中心线是弯的，整段直连会穿出笔画）。
    const nearFold = a === fold || b === fold;
    if (nearFold && (!relaxed || Math.hypot(b[0] - a[0], b[1] - a[1]) * t <= 60)) { out.push(base); continue; }
    let lo = 0, hi = 0;
    while (lo < 200 && inside([base[0] - normal[0] * (lo + 1), base[1] - normal[1] * (lo + 1)])) lo++;
    while (hi < 200 && inside([base[0] + normal[0] * (hi + 1), base[1] + normal[1] * (hi + 1)])) hi++;
    base = [base[0] + normal[0] * (hi - lo) / 2, base[1] + normal[1] * (hi - lo) / 2];
    out.push(base);
   }
   out.push(b);
  }
  return out;
 };
 // 两段各自补点、各自检查（折尖处本来就是折返，不能整条线一起查）；出区检查只针对新插入的点，追踪中线自己的端点可能在近似多边形边缘外一丝。
 const first = densify([...leg1c, fold]), second = densify([fold, ...leg2c]);
 const added = [...first.slice(leg1.length - 1), ...second.slice(1, -1)];
 if (!added.every(inside)) { if (debug) debug('outside ' + JSON.stringify(added.filter(p => !inside(p)).map(p => p.map(Math.round)))); return fail('point-outside'); }
 const straight = points => { for (let i = 2; i < points.length; i++) { const a = [points[i - 1][0] - points[i - 2][0], points[i - 1][1] - points[i - 2][1]], b = [points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]]; if (a[0] * b[0] + a[1] * b[1] < 0) return false; } return true; };
 if (!straight(first) || !straight(second)) return fail('zigzag');
 return [...first, ...second.slice(1)];
}

// 撇折描迹中线「直角折进笔尖」的判定：折尖（最左点）前 80px 内，有一段近乎轴向（横纵行程之比 < 0.3）且与撇段整体方向偏差超过 40°。
// 正常的回头折斜着走进笔尖（缔 的撇折），描迹中线出错时会先竖直落到折段下沿、再水平伸到笔尖（绢 哟 的撇折）。
// 横撇追踪中线的缺陷：横在撇上方，把中线统一成「较高的端点→另一端」看——
// ① 起点就是最右点（只描到「右端→汇合点→撇」，横的左段整段缺失：鳞 第 16 笔）；或
// ② 最右点之前有点离「起点→最右点」这条横的轴线超过 20px（汇合处先下探再回到右端：鱼 第 2 笔；或在横的上沿绕行：鳞 第 16 笔），
//    笔头附近 60px 内不算。横本身可略斜，所以按轴线而不是按最右点的高度量。
// （横没走到笔头不算：鲍 馞 已验收的横撇追踪中线也止于笔头左侧几十像素。）
export function pieFoldDefect(median){
 if(!median||median.length<3)return false;
 const line=median[0][1]<median.at(-1)[1]?[...median].reverse():median;
 let c=0;
 for(let i=1;i<line.length;i++)if(line[i][0]>line[c][0])c=i;
 if(c===0)return true;
 const head=line[c],start=line[0];
 const axisY=x=>start[0]===head[0]?head[1]:start[1]+(head[1]-start[1])*(x-start[0])/(head[0]-start[0]);
 return line.slice(0,c).some((p,i)=>i>0&&Math.hypot(p[0]-head[0],p[1]-head[1])>60&&Math.abs(p[1]-axisY(p[0]))>20);
}

export function foldApproachDefect(median){
 if(!median||median.length<4)return false;
 let c=0;
 for(let i=1;i<median.length;i++)if(median[i][0]<median[c][0])c=i;
 const start=median[0],tip=median[c],overall=Math.atan2(tip[1]-start[1],tip[0]-start[0]);
 let walked=0;
 for(let k=c;k>0;k--){
  const a=median[k-1],b=median[k],dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
  if(walked>80)break;
  walked+=length;
  const ratio=Math.min(Math.abs(dx),Math.abs(dy))/Math.max(Math.abs(dx),Math.abs(dy),1e-9);
  const dev=Math.abs(((Math.atan2(dy,dx)-overall)*180/Math.PI+540)%360-180);
  if(ratio<0.3&&dev>40)return true;
 }
 return false;
}
