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
