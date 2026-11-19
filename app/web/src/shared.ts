// Shared client helpers: fetch wrappers, labels, SVG rendering with the
// adaptive reveal corridor (short strokes must show their direction).

export const colors = ['#c0392b', '#2980b9', '#16804a', '#884ea0', '#b56500', '#006b70', '#bd3e79'];

export const labels: Record<string, string> = {
  stale: '需要重新生成', candidate_outdated: '来源或算法版本已变化', failed: '生成失败',
  generation_failed: '生成过程失败', not_generated: '尚未生成', awaiting_geometry: '待检查',
  machine_pass: '自动检查通过', needs_review: '需要修复', pending: '待人工审查',
  reviewed_pass: '人工验收通过', automatic_pass: '自动验收通过', skipped: '已跳过',
  crossing_misassigned: '横竖交叉错切，横画的一侧并入竖画',
  stroke_count_mismatch: '笔数不符', median_failed: '中线生成失败', extraction_error: '拆笔报告错误',
  uncertain_stroke_correspondence: '笔画对应不确定', skeleton_layout_failed: '骨架定位暂不支持',
  component_contour_not_isolated: '部件与其他轮廓相连', large_anchor_displacement: '交叉位置偏移较大',
  composite_difference: '合成差异', empty_strokes: '空笔画', fragmented_strokes: '碎片笔画',
  median_points_outside: '中线采样点偏离',
};

export async function api<T = any>(route: string, body?: any): Promise<T> {
  const response = await fetch(route, body === undefined ? undefined : {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  });
  const value = await response.json();
  if (!response.ok || (value as any)?.ok === false) throw Error((value as any)?.error || `请求失败（${response.status}）`);
  return value as T;
}

export const esc = (s: string) => String(s).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

/** 运笔揭示走廊宽度：随笔画长度自适应（下限 90、上限 280）。 */
export function corridorWidth(median: number[][] | null | undefined): number {
  if (!median || median.length < 2) return 280;
  let length = 0;
  for (let i = 1; i < median.length; i++) length += Math.hypot(median[i][0] - median[i - 1][0], median[i][1] - median[i - 1][1]);
  return Math.max(90, Math.min(280, length * 0.9));
}

/** SVG path 属性：沿中线的揭示遮罩（pathLength=1 归一化 + dashoffset）。 */
export function revealMask(median: number[][], progress: number, id = 'reveal') {
  const width = corridorWidth(median);
  return `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="-124" width="1024" height="1024">` +
    `<path d="M ${median.map(p => p.join(' ')).join(' L ')}" fill="none" stroke="white" stroke-width="${width}" ` +
    `stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="${1 - progress}"/></mask>`;
}

/** 中线折线的 SVG path。 */
export const medianPath = (median: number[][]) => `M ${median.map(p => p.join(' ')).join(' L ')}`;

export const flipGroup = (body: string) => `<g transform="translate(0 900) scale(1 -1)">${body}</g>`;
