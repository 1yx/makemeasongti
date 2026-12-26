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

const MEDIAN_LENGTH_SLACK = 40; // 短笔的绝对余量（单位）：点的圆头尾巴沿中心线多走二三十单位是规则本身，不能按比例卡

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
  // 提的起笔瓣绕一圈加的长度不算在长度比里（资 第 2 笔：绕一圈多了 280，原中线 509）；原中线若已带着这一圈（刷新过的产物），下限也按同样长度放宽
  const oldLength = polylineLength(old),
    length = polylineLength(line) - (res.detour ?? 0),
    reported = polylineLength(line),
    detour = res.detour ?? 0;
  // 按笔身中线走出来的（区域里并进了别笔墨、原中线连那块墨一起描了：中 1、史 1 的竖连着口的两截横，原中线 950、笔身 443）：下限放宽到 0.35——
  // 这条线就是按笔名取的笔身，不是量漏了；上限照旧
  // 端头落在十字交叉块里、从块的内侧边起（止）的也一样放宽（瀣 5：原中线连着那根竖描了 295，笔身 134）
  const bodyLine = res.notes.some(
    (n) => n.startsWith("主路径盖不住笔身") || n.includes("落在十字交叉块里"),
  );
  const low = bodyLine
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
  // 退化的中线（各点重合、总长不足 20 单位）：名形旗标等消费方会按固定偏移取点，长度为零的重采样只剩一个点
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
