// 中线拟合的公共入口。轮廓和笔名决定候选路径，导引线用于无笔名时定向和限制长度。

import {
  MEDIAN_PIXEL_COVERAGE,
  pullMedianByCoverage,
  strokeCoverage,
} from "./median-coverage.mjs";
import { polylineLength } from "./median/polyline.mjs";
import { outlineMedian } from "./median/trace.mjs";
export { pathToRings } from "./median/grid.mjs";
export { outlineMedian } from "./median/trace.mjs";

const MEDIAN_LENGTH_RATIO = [0.7, 1.3];

const MEDIAN_LENGTH_SLACK = 40; // 给圆头和尖端留出固定的字形单位余量。

export function outlineMedianForStroke(path, feature = null, old) {
  let res;
  try {
    res = outlineMedian(
      path,
      feature,
      feature ? {} : { direction: { start: old[0] } },
    );
  } catch (error) {
    if (
      error instanceof TypeError ||
      error instanceof ReferenceError ||
      error instanceof SyntaxError
    )
      throw error;
    return { line: null, reason: `算不出：${error.message}` };
  }
  if (!res.points)
    return { line: null, reason: `算不出：${res.notes.at(-1) ?? ""}` };
  let line = res.points;
  // 提的起笔瓣增加额外路程，长度约束只比较实际笔身。
  const oldLength = polylineLength(old),
    length = polylineLength(line) - (res.detour ?? 0),
    reported = polylineLength(line),
    detour = res.detour ?? 0;
  // 原导引线可能沿邻笔延伸。主路径或交叉点处已经收回本笔时，允许较短的中线。
  const low = res.bodyLimited
    ? Math.min(0.35, MEDIAN_LENGTH_RATIO[0])
    : MEDIAN_LENGTH_RATIO[0];
  if (
    length < oldLength * low - MEDIAN_LENGTH_SLACK - detour ||
    length > oldLength * MEDIAN_LENGTH_RATIO[1] + MEDIAN_LENGTH_SLACK
  )
    return {
      line: null,
      reason: `长度 ${Math.round(reported)} 是原中线 ${Math.round(oldLength)} 的 ${(length / oldLength).toFixed(2)} 倍`,
    };
  let coverage;
  try {
    coverage = strokeCoverage(path);
  } catch {
    return { line: null, reason: "路径上游解析不支持，无法按像素覆盖核对" };
  }
  const settled = (q) =>
    [
      [3, 0],
      [-3, 0],
      [0, 3],
      [0, -3],
      [2, 2],
      [-2, 2],
      [2, -2],
      [-2, -2],
    ].every((d) => coverage(q[0] + d[0], q[1] + d[1]) >= MEDIAN_PIXEL_COVERAGE);
  const pulled = pullMedianByCoverage(line, coverage, settled, {});
  if (pulled) line = pulled.line;
  if (line.length < 2) return { line: null, reason: "收点后不足两点" };
  // 收点可能让多个点重合。过短的中线无法支持后续重采样。
  if (polylineLength(line) < 20)
    return {
      line: null,
      reason: `中线退化（总长 ${Math.round(polylineLength(line))}）`,
    };
  if (line.some((p) => coverage(p[0], p[1]) < MEDIAN_PIXEL_COVERAGE))
    return { line: null, reason: "按像素覆盖收点后仍有采样点所在像素覆盖不足" };
  // 剖面以收点后的最终中线为参考
  const profile = { ...res.profile, out: line };
  return { line, reason: null, profile };
}
