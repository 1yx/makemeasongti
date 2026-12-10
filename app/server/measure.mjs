// 服务端进程内测量（OpenSpec in-process-raster-measurement）：用 raster-node 在 Node 里按页面 geometry.js 的口径量候选几何。
// 结果与页面 /api/check 的 metrics 同形（strokes 按笔序槽位），并标 measurement_source:'node'；浏览器仍是权威：
// /api/check 收到页面指标时顺便算一份进程内指标，差超过 3 px 或判定不同就记 measurement_diff（以页面为准）。
import {rasterize, measure} from '../../scripts/technical-validation/raster-node.mjs';

export function measureCandidate(candidate) {
  if (!candidate?.path || !candidate.glyph?.strokes?.length) return null;
  const t0 = performance.now();
  const original = rasterize([candidate.path], 1024);
  const metrics = measure(candidate.glyph.strokes, original, candidate.glyph.medians.map(m => m || []), 1024);
  return {...metrics, measurement_source: 'node', measurement_ms: Math.round(performance.now() - t0)};
}

// 页面指标与进程内指标的差别：只看门禁用到的量（missing／overflow、碎片／空笔／越界判定、逐笔分量数）。
// 播放覆盖面积的两档阈值不再比对（OpenSpec median-bridge-witness：并集覆盖不参与判定）；区域鼓包见证只在服务端算、页面不重算，没有可比的。
export function measurementDiff(browser, node) {
  if (!browser || !node) return null;
  const gates = m => [
    m.missing_px > 3, m.overflow_px > 3, m.fragmented_strokes.join(), m.empty_strokes.join(),
    m.strokes.map(s => s.median_points_outside > 0).join(),
  ].join('|');
  const same = gates(browser) === gates(node);
  const missing_px = node.missing_px - browser.missing_px, overflow_px = node.overflow_px - browser.overflow_px;
  if (same && Math.abs(missing_px) <= 3 && Math.abs(overflow_px) <= 3) return null;
  return {same_judgement:same, missing_px, overflow_px, node:{missing_px:node.missing_px, overflow_px:node.overflow_px,
    median_uncovered_px:node.median_uncovered_px}};
}
