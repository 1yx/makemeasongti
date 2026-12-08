// 折笔中线两腿按区域量（OpenSpec measure-fold-median-legs-from-region 2.1）：以帽中心为顶点、从腿的末端向顶点取垂直截面中点，
// 截面在笔尖楔子处变宽就停、用弦中点接回顶点。夹具取 红 绚 绵 两笔撇折的默认路径区域与追踪中线（追踪中线折回得早或抄进凹口）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';
import {foldCapCenter, measureFoldLegs} from '../../app/lib/bridges/acute-fold-median.mjs';

const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/fold-legs/regions.json', import.meta.url), 'utf8'));
const geometry = ({feature, path}) => {
  const paths = tool.svg.convertSVGPathToPaths(path);
  return {paths, polys: paths.map(p => tool.svg.getPolygonApproximation(p, 4))};
};
const length = pts => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
const projection = (p, a, b) => ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / Math.hypot(b[0] - a[0], b[1] - a[1]);

test('两腿按区域量：量出的中线全在区域内、到得了笔尖帽中心、两腿各自单调、起止端与长度沿用追踪中线', () => {
  for (const [char, strokes] of Object.entries(fixtures)) for (const [k, stroke] of strokes.entries()) {
    const {paths, polys} = geometry(stroke);
    const cap = foldCapCenter(stroke.feature, paths, polys);
    const median = stroke.median;
    const result = measureFoldLegs(polys, cap, median[0], median.at(-1));
    assert.ok(result, `${char} 第 ${k + 1} 笔应量出两腿`);
    const inside = p => polys.filter(poly => tool.svg.polygonContainsPoint(poly, p)).length % 2 === 1;
    assert.ok(result.points.every(inside), `${char} 第 ${k + 1} 笔量出的点应全在区域内`);
    assert.deepEqual(result.points[0], median[0]);
    assert.deepEqual(result.points.at(-1), median.at(-1));
    assert.ok(result.points.some(p => p[0] === cap[0] && p[1] === cap[1]), '顶点应是帽中心');
    const at = result.points.findIndex(p => p[0] === cap[0] && p[1] === cap[1]);
    const leg1 = result.points.slice(0, at + 1), leg2 = result.points.slice(at);
    assert.ok(leg1.every((p, j) => !j || projection(p, median[0], cap) >= projection(leg1[j - 1], median[0], cap) - 0.5), `${char} 第 ${k + 1} 笔腿1应沿轴线单调`);
    assert.ok(leg2.every((p, j) => !j || projection(p, cap, median.at(-1)) >= projection(leg2[j - 1], cap, median.at(-1)) - 0.5), `${char} 第 ${k + 1} 笔腿2应沿轴线单调`);
    const ratio = length(result.points) / length(median);
    assert.ok(ratio > 0.9 && ratio < 1.15, `${char} 第 ${k + 1} 笔长度比 ${ratio.toFixed(2)} 应在 0.9–1.15`);
  }
});

test('两腿分不开或接不回顶点时返回 null', () => {
  const stroke = fixtures.绚[1];
  const {paths, polys} = geometry(stroke);
  const cap = foldCapCenter(stroke.feature, paths, polys);
  // 顶点落到区域之外：截面取不到、弦接不回。
  assert.equal(measureFoldLegs(polys, [cap[0] - 200, cap[1]], stroke.median[0], stroke.median.at(-1)), null);
  // 两端都在顶点同一侧（不是回头折）：腿太短，量不出截面。
  const near = [[cap[0] + 30, cap[1] + 10], [cap[0] + 60, cap[1] + 20]];
  assert.equal(measureFoldLegs(polys, cap, near[0], near[1]), null);
});
