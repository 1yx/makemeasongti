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
export function measurementDiff(browser, node) {
  if (!browser || !node) return null;
  const judge = m => [m.fragmented_strokes.join(), m.empty_strokes.join(), m.strokes.reduce((a, s) => a + s.median_points_outside, 0)].join('|');
  const diff = {missing_px: node.missing_px - browser.missing_px, overflow_px: node.overflow_px - browser.overflow_px};
  if (Math.abs(diff.missing_px) <= 3 && Math.abs(diff.overflow_px) <= 3 && judge(browser) === judge(node)) return null;
  return {...diff, same_judgement: judge(browser) === judge(node)};
}
