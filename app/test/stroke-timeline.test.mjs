// 审查页逐笔动画的时间轴（app/web/src/review/timeline.mjs）：运笔按中线弧长匀速——每笔时长＝弧长 × MS_PER_UNIT、
// 短笔下限 MIN_STROKE_MS；starts 累计、total 为总和；不足两点或缺失的中线不产生 NaN；
// locateStroke 在两端夹紧，同一笔内进度随时长线性，累计运笔长度对时间的斜率不超过 1／MS_PER_UNIT。
import test from 'node:test';
import assert from 'node:assert/strict';
import {HOLD_MS, MIN_STROKE_MS, MS_PER_UNIT, locateStroke, medianLength, playhead, strokeTimeline} from '../../app/web/src/review/timeline.mjs';

const horizontal = length => [[100, 500], [100 + length, 500]];

test('medianLength：折线弧长按相邻点欧氏距离累加，不足两点或缺失记 0', () => {
  assert.equal(medianLength([[0, 0], [3, 4]]), 5);
  assert.equal(medianLength([[0, 0], [3, 4], [3, 10]]), 11);
  assert.equal(medianLength([[0, 0]]), 0);
  assert.equal(medianLength([]), 0);
  assert.equal(medianLength(null), 0);
  assert.equal(medianLength(undefined), 0);
});

test('strokeTimeline：每笔时长与弧长成正比，短笔按下限，starts 累计、total 为总和', () => {
  const medians = [horizontal(400), horizontal(100), horizontal(1000)];
  const timeline = strokeTimeline(medians);
  assert.deepEqual(timeline.durations, [400 * MS_PER_UNIT, MIN_STROKE_MS, 1000 * MS_PER_UNIT]);
  assert.deepEqual(timeline.starts, [0, 400 * MS_PER_UNIT, 400 * MS_PER_UNIT + MIN_STROKE_MS]);
  assert.equal(timeline.total, 1400 * MS_PER_UNIT + MIN_STROKE_MS);
  assert.ok(timeline.durations.every(Number.isFinite));
});

test('strokeTimeline：缺失、空或单点的中线按下限计，不产生 NaN；空数组得空时间轴', () => {
  const timeline = strokeTimeline([null, [], [[300, 300]], horizontal(500)]);
  assert.deepEqual(timeline.durations, [MIN_STROKE_MS, MIN_STROKE_MS, MIN_STROKE_MS, 500 * MS_PER_UNIT]);
  assert.ok(timeline.starts.every(Number.isFinite));
  assert.equal(strokeTimeline(undefined).total, 0);
  assert.deepEqual(locateStroke(strokeTimeline([]), 50), {index: 0, progress: 1});
});

test('locateStroke：两端夹紧；每笔起点进度为 0、终点为 1，笔内进度随时长线性', () => {
  const timeline = strokeTimeline([horizontal(300), horizontal(600), horizontal(150)]);
  assert.deepEqual(locateStroke(timeline, -5), {index: 0, progress: 0});
  assert.deepEqual(locateStroke(timeline, 0), {index: 0, progress: 0});
  const half = timeline.durations[0] / 2;
  assert.deepEqual(locateStroke(timeline, half), {index: 0, progress: 0.5});
  for (let i = 1; i < 3; i++) {
    const {index, progress} = locateStroke(timeline, timeline.starts[i]);
    assert.equal(index, i);
    assert.equal(progress, 0);
  }
  const last = locateStroke(timeline, timeline.total);
  assert.deepEqual(last, {index: 2, progress: 1});
  assert.deepEqual(locateStroke(timeline, timeline.total + 9999), last);
  // 短笔（弧长 150 → 180 ms 不足下限）按下限 200 ms 播完。
  assert.equal(timeline.durations[2], MIN_STROKE_MS);
});

test('匀速：累计运笔长度对时间的斜率恒为 1／MS_PER_UNIT，短笔处只慢不快', () => {
  const medians = [horizontal(464), horizontal(120), horizontal(1053), horizontal(289)];
  const timeline = strokeTimeline(medians), lengths = medians.map(medianLength);
  const drawn = t => {
    const {index, progress} = locateStroke(timeline, t);
    return lengths.slice(0, index).reduce((sum, length) => sum + length, 0) + lengths[index] * progress;
  };
  const speed = 1 / MS_PER_UNIT;
  for (let t = 0; t + 25 <= timeline.total; t += 25) {
    const slope = (drawn(t + 25) - drawn(t)) / 25;
    assert.ok(slope <= speed + 1e-9, `t=${t} 斜率 ${slope} 超过匀速`);
  }
  // 长笔内部逐段都是匀速：第 3 笔（1053）起点后整笔内每 100 ms。
  const start3 = timeline.starts[2];
  for (let dt = 0; dt + 100 <= timeline.durations[2]; dt += 100)
    assert.ok(Math.abs(drawn(start3 + dt + 100) - drawn(start3 + dt) - 100 * speed) < 1e-9, `第 3 笔 ${dt}ms 处不是匀速`);
  // 短笔（120 → 不足下限）比匀速慢：下限时长内只走 120 单位。
  assert.ok(drawn(timeline.starts[1] + MIN_STROKE_MS) - drawn(timeline.starts[1]) < MIN_STROKE_MS * speed);
  assert.ok(Math.abs(drawn(timeline.total) - lengths.reduce((sum, length) => sum + length, 0)) < 1e-9);
});

test('标定：中位长度的笔约 0.19 秒，整字中线总长约 5000 单位时约 2 秒', () => {
  assert.equal(strokeTimeline([horizontal(464)]).total, 464 * MS_PER_UNIT);
  const total = strokeTimeline(Array.from({length: 10}, () => horizontal(500))).total;
  assert.ok(total > 1800 && total < 2200, `整字总时长 ${total} ms 偏离预期`);
});

test('playhead：从指过来的第 N 笔起播，播到结尾停顿一轮后照旧从头循环；起播前的负时间按 0 计', () => {
  const timeline = strokeTimeline([horizontal(400), horizontal(100), horizontal(1000)]);
  const {total, starts} = timeline;
  assert.equal(HOLD_MS, 900);
  assert.equal(playhead(0, timeline), 0);
  assert.equal(locateStroke(timeline, playhead(0, timeline, starts[2])).index, 2, '第一帧落在第 3 笔');
  assert.equal(locateStroke(timeline, playhead(-5, timeline, starts[2])).index, 2, '第一帧的时间戳比记下的起播时刻早也不掉回上一笔');
  assert.equal(playhead(50, timeline, starts[2]), starts[2] + 50);
  const firstSpan = total - starts[2] + HOLD_MS;
  assert.equal(playhead(firstSpan - 1, timeline, starts[2]), total, '第一遍的收尾停在整字画完');
  assert.equal(playhead(firstSpan, timeline, starts[2]), 0, '之后从头循环');
  assert.equal(playhead(firstSpan + 10, timeline, starts[2]), 10);
  assert.equal(locateStroke(timeline, playhead(firstSpan, timeline, starts[2])).index, 0);
  // 不带 offset 时与原先的取余一样（收尾停顿里停在整字画完）
  for (const base of [0, 5, total - 1, total, total + HOLD_MS - 1, total + HOLD_MS, total + HOLD_MS + 7, 3 * (total + HOLD_MS) + 11]) {
    const t = base % (total + HOLD_MS);
    assert.equal(playhead(base, timeline), t < total ? t : total, String(base));
  }
});
