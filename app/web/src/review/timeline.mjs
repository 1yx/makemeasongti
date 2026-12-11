// 逐笔动画的时间轴（纯函数，审查页播放器与测试共用）：运笔按中线弧长匀速，
// 每笔时长＝弧长 × MS_PER_UNIT，短笔下限 MIN_STROKE_MS（点、短横仍要看清方向）；
// 整字总时长随中线总长走，不按笔数平均分配。速度按已验收字标定：中线长中位数约 464 → 约 190 ms，
// 整字中线总长中位数约 5000 → 约 2 秒（首版 1.2 ms／单位，先后按要求调快一倍、再快 50%）。
export const MS_PER_UNIT = 0.4;
export const MIN_STROKE_MS = 67;

/** 中线折线的弧长（1024 栅格单位）；不足两点记 0。 */
export function medianLength(median) {
  if (!Array.isArray(median)) return 0;
  let length = 0;
  for (let i = 1; i < median.length; i++) length += Math.hypot(median[i][0] - median[i - 1][0], median[i][1] - median[i - 1][1]);
  return length;
}

/** 逐笔时间轴（毫秒）：durations[i] 第 i 笔运笔时长，starts[i] 其起始时刻，total 整字运笔总时长。 */
export function strokeTimeline(medians) {
  const durations = (medians || []).map(median => Math.max(MIN_STROKE_MS, medianLength(median) * MS_PER_UNIT));
  const starts = [];
  let total = 0;
  for (const duration of durations) {
    starts.push(total);
    total += duration;
  }
  return {durations, starts, total};
}

/** 时刻 elapsed（毫秒）落在第几笔（index）及该笔内进度 progress（0–1）；超出两端按端点计。 */
export function locateStroke(timeline, elapsed) {
  const {durations, starts, total} = timeline;
  if (!durations.length) return {index: 0, progress: 1};
  const t = Math.max(0, Math.min(total, elapsed));
  let index = durations.length - 1;
  while (index > 0 && starts[index] > t) index--;
  return {index, progress: (t - starts[index]) / durations[index]};
}

/** 收尾停顿：整字画完后展示完整字形与差异图层的时长（毫秒）。 */
export const HOLD_MS = 900;

/** 播放开始后经过 base 毫秒时的运笔时刻（毫秒）：第一遍从 offset 起（别的页面指过来、要从第 N 笔看），
 * 播到结尾停顿一轮后照旧从头循环。base 为负（第一帧的时间戳比记下的起播时刻还早）按 0 计。 */
export function playhead(base, timeline, offset = 0) {
  const {total} = timeline, firstSpan = total - offset + HOLD_MS;
  base = Math.max(0, base);
  if (base < firstSpan) return Math.min(total, base + offset);
  return (base - firstSpan) % (total + HOLD_MS);
}
