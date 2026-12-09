// 生成端中线与人工产物中线的比对（check-generated.mjs 与测试共用）。
// 中线按轮廓量（OpenSpec recompute-medians-from-outline）开启后，生成端的中线换了来源：横竖贴正、从笔身顶端中心起笔（旧的从起笔头头顶起）、
// 撇折按两腿量不到笔尖、钩沿自身中心线……与老算法的产物中线不再逐点相同。所以只有生成端与产物是同一套规则时才逐点比：
//   开关关闭且产物未刷新（data/reviews 里没有 median_refresh）／开关开启且产物已按轮廓量刷新 → 严格（逐点相同，或按容差的有向距离）；
//   否则（开关开启、产物是老算法；或开关关闭、产物已刷新）→ 只验同向、全在本笔轮廓内、起收端与产物中线对应端相近。
import fs from 'node:fs';
import path from 'node:path';
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';
import {resample, distance} from './bridges/shared.mjs';
import {pathToRings} from './bridges/outline-median.mjs';

export const outlineMediansOn = () => process.env.OUTLINE_MEDIANS !== 'off';
export const productRefreshed = review => Boolean(review?.median_refresh);
export const strictMedianCompare = review => outlineMediansOn() === productRefreshed(review);

// 逐笔中线距离：各自重采样后的 Hausdorff 距离（与 scripts/candidate-inspection/draft-diff.mjs 同口径）。
export const gap = (a, b) => { const x = resample(a), y = resample(b); return Math.max(...x.map(p => Math.min(...y.map(q => distance(p, q)))), ...y.map(p => Math.min(...x.map(q => distance(p, q))))); };
export const sameDirection = (a, b) => { const x = resample(a), y = resample(b); const f = x.reduce((s, p, i) => s + distance(p, y[i]), 0), r = [...x].reverse().reduce((s, p, i) => s + distance(p, y[i]), 0); return f <= r; };
export const insideStroke = (line, strokePath) => {
  if (!Array.isArray(line) || line.length < 2) return false;
  try {
    const polys = tool.svg.convertSVGPathToPaths(strokePath).map(p => tool.svg.getPolygonApproximation(p, 4));
    return line.every(pt => polys.filter(poly => tool.svg.polygonContainsPoint(poly, pt)).length % 2 === 1);
  } catch {
    // 上游解析不支持的路径（含三次曲线）：按轮廓折线做偶奇判定
    const rings = pathToRings(strokePath);
    return line.every(pt => {
      let c = 0;
      for (const ring of rings) for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        if ((a[1] <= pt[1] && pt[1] < b[1]) || (b[1] <= pt[1] && pt[1] < a[1])) { const x = a[0] + (pt[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]); if (x > pt[0]) c++; }
      }
      return c % 2 === 1;
    });
  }
};

// 读某字的验收记录（没有时为 null）。
export const readReview = (dir, char) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'reviews', char.codePointAt(0).toString(16) + '.json'), 'utf8')); } catch { return null; } };

// line：生成端中线；expected：产物里的中线；strokePath：该笔的轮廓（宽松时新中线须在它内）。
// 返回 null 表示一致；否则返回说明。strict：exact 为真时逐点相同（允许倒序并说明「方向相反」），否则 gap ≤ tolerance。
export function medianDifference(line, expected, strokePath, {strict, tolerance = 10, endTolerance = 80, exact = false} = {}) {
  if (!Array.isArray(line) || line.length < 2) return '中线不足两点';
  if (!Array.isArray(expected) || expected.length < 2) return '作对照的产物中线不足两点';
  if (strict) {
    if (!exact) { const g = gap(line, expected); return g <= tolerance ? null : `中线有向距离 ${g.toFixed(1)} 超过 ${tolerance}`; }
    if (JSON.stringify(line) === JSON.stringify(expected)) return null;
    return JSON.stringify([...line].reverse()) === JSON.stringify(expected) ? '中线方向相反' : '有序中线不同';
  }
  if (!insideStroke(line, strokePath)) return '新中线不全在本笔内';
  if (!sameDirection(line, expected)) return '中线方向与产物不同';
  const ends = Math.max(Math.hypot(line[0][0] - expected[0][0], line[0][1] - expected[0][1]), Math.hypot(line.at(-1)[0] - expected.at(-1)[0], line.at(-1)[1] - expected.at(-1)[1]));
  return ends <= endTolerance ? null : `中线起收端离产物对应端 ${ends.toFixed(1)} 超过 ${endTolerance}`;
}
