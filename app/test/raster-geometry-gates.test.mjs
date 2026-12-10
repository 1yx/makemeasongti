// 栅格几何门禁口径（change: coverage-based-median-pull-and-fragment-threshold）。
// 样本：app/test/fixtures/raster-gates-samples-20261128.json（口径变更前落盘候选的 82 越界字／34 噪声碎片字／166 真碎片字）。
// 2.x 审查端：碎片只计 ≥20 px 的连通分量；3.x 生成端：按像素覆盖收点（纯 Node 单元测试 + 栅格器复测）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import {launchBrowser, withStaticServer} from '../../scripts/validation-browser.mjs';

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/raster-gates-samples-20261128.json', import.meta.url), 'utf8'));
const GEOMETRY = '/scripts/technical-validation/geometry.js';

// 在 Chromium 页面里运行 fn，fn 可 import 审查页同一份 geometry.js。
async function inBrowser(fn, arg) {
  return withStaticServer(0, async origin => {
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage();
      await page.goto(origin + GEOMETRY);
      return await page.evaluate(fn, arg);
    } finally { await browser.close(); }
  });
}

test('冻结样本计数：82 越界（42 只有端点／40 中间点）、34 噪声碎片、166 真碎片', () => {
  assert.deepEqual(fixture.counts, {outside: 82, outside_endpoint_only: 42, outside_interior: 40, noise_fragments: 34, real_fragments: 166});
  for (const set of Object.values(fixture.sets)) for (const e of set) assert.ok(e.char && e.code && e.revision, 'sample entry has char/code/revision');
});

test('基线：82 字冻结的旧中线与其笔画路径，在审查端栅格下仍判越界（113 个越界点）', async () => {
  const rows = await inBrowser(async items => {
    const {rasterize, measure} = await import('/scripts/technical-validation/geometry.js');
    return items.map(({path, median}) => ({outside: measure([path], rasterize([path], 1024), [median], 1024).strokes[0].median_points_outside}));
  }, fixture.sets.outside.flatMap(e => e.outside_points.map(p => ({path: p.path, median: e.medians[p.stroke - 1]}))));
  let i = 0, total = 0;
  for (const e of fixture.sets.outside) {
    const expected = e.outside_points.length; total += expected;
    for (const p of e.outside_points) assert.ok(rows[i++].outside >= 1, `${e.char} 第 ${p.stroke} 笔的旧中线判越界`);
    assert.equal(e.outside_points.length, expected);
  }
  assert.equal(total, 113, '冻结时共 113 个越界点');
});

test('geometry.js selfCheck 通过（含新增 1024 栅格噪声岛用例）', async () => {
  assert.equal(await inBrowser(async () => (await import('/scripts/technical-validation/geometry.js')).selfCheck()), 'passed');
});

test('34 个噪声碎片字：冻结的碎片笔画按新口径不再判碎片，components_4／small_components 原样保留', async () => {
  const perStroke = await inBrowser(async paths => {
    const {rasterize, measure} = await import('/scripts/technical-validation/geometry.js');
    return paths.map(path => measure([path], rasterize([path], 1024), [[]], 1024));
  }, fixture.sets.noise_fragments.flatMap(e => e.fragmented.map(f => f.path)));
  let i = 0;
  for (const e of fixture.sets.noise_fragments) for (const f of e.fragmented) {
    const m = perStroke[i++];
    assert.equal(m.strokes[0].components_4, f.components_4, `${e.char} 第 ${f.stroke} 笔 components_4 不变`);
    assert.equal(m.strokes[0].small_components, f.small_components, `${e.char} 第 ${f.stroke} 笔 small_components 不变`);
    assert.deepEqual(m.fragmented_strokes, [], `${e.char} 第 ${f.stroke} 笔的噪声岛不计碎片`);
    assert.equal(f.components_4 - f.small_components, 1, '冻结时该笔的额外分量全部小于 20 px');
  }
});

test('166 个真碎片字：冻结的真碎片笔画仍判碎片（其中混有的噪声岛笔不再计），笔号与基线相同', async () => {
  const perStroke = await inBrowser(async paths => {
    const {rasterize, measure} = await import('/scripts/technical-validation/geometry.js');
    return paths.map(path => measure([path], rasterize([path], 1024), [[]], 1024));
  }, fixture.sets.real_fragments.flatMap(e => e.fragmented.map(f => f.path)));
  let i = 0;
  for (const e of fixture.sets.real_fragments) for (const f of e.fragmented) {
    const m = perStroke[i++], real = f.components_4 - f.small_components > 1;
    assert.deepEqual(m.fragmented_strokes, real ? [1] : [], `${e.char} 第 ${f.stroke} 笔${real ? '仍判碎片' : '的噪声岛不计碎片'}`);
  }
  assert.ok(fixture.sets.real_fragments.every(e => e.fragmented.some(f => f.components_4 - f.small_components > 1)), '每个真碎片字至少有一笔真断开');
});

// ---- 3.x 生成端：按像素覆盖收点 ----
import {strokeCoverage, pullEndpoint, pullMedianByCoverage, MEDIAN_PIXEL_COVERAGE, pixelBox} from '../lib/bridges/median-coverage.mjs';
import {generate} from '../lib/production-core.mjs';
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';

const polygonsOf = p => tool.svg.convertSVGPathToPaths(p).map(x => tool.svg.getPolygonApproximation(x, 4));
const outsidePoly = (polys, pt) => polys.filter(poly => tool.svg.polygonContainsPoint(poly, pt)).length % 2 !== 1;
const settledOf = polys => q => !outsidePoly(polys, q) && [[3, 0], [-3, 0], [0, 3], [0, -3], [2, 2], [-2, 2], [2, -2], [-2, -2]].every(d => !outsidePoly(polys, [q[0] + d[0], q[1] + d[1]]));
// 与 generate.mjs 相同的收点调用（默认路径：无语义边距、无人工端点）
const pullLikeGenerate = (path, line) => pullMedianByCoverage(line, strokeCoverage(path), settledOf(polygonsOf(path)), {extraInterior: pt => outsidePoly(polygonsOf(path), pt)});

test('3.1 像素覆盖估计：整像素 1、像素外 0、半像素三角形 ≈0.5、带孔路径按奇偶计；像素框与栅格行列一致', () => {
  assert.deepEqual(pixelBox(533.2, 308.4), [533, 308, 534, 309]);
  assert.deepEqual(pixelBox(533, 308), [533, 307, 534, 308]);
  const rect = strokeCoverage('M 100 100 L 110 100 L 110 110 L 100 110 Z');
  assert.equal(rect(105.5, 105.5), 1); assert.equal(rect(99.5, 105.5), 0); assert.equal(rect(110.5, 105.5), 0);
  const triangle = strokeCoverage('M 100 100 L 101 100 L 101 101 Z');
  assert.ok(Math.abs(triangle(100.5, 100.5) - 0.5) < 1e-3, '半像素三角形');
  const hole = strokeCoverage('M 100 100 L 102 100 L 102 102 L 100 102 Z M 100 101 L 100 100 L 101 100 L 101 101 Z');
  assert.ok(Math.abs(hole(101.5, 101.5) - 1) < 1e-6 && hole(100.5, 100.5) < 1e-6, '外轮廓加孔：孔内 0、实体 1');
  assert.ok(![NaN, Infinity].includes(strokeCoverage('M 0 0 L 1 0 L 1 1 Z')(NaN, 0)) && strokeCoverage('M 0 0 L 1 0 L 1 1 Z')(NaN, 0) === 0, '非有限坐标按 0');
});

test('3.1 带三次曲线（C）的轮廓也能量像素覆盖：上游解析器只认 M／L／Q／Z，曲线按两单位一段展平（早期产物 万 的第 2、3 笔）', () => {
  // 四段三次曲线拼成的「圆」，圆心覆盖 1、圆外 0；原先 closeContours 只带走命令字母，解析器抛错，这类已验收字整字保留旧中线
  const k = 0.5523 * 50, c = 200, r = 50;
  const circle = `M ${c} ${c + r} C ${c + k} ${c + r} ${c + r} ${c + k} ${c + r} ${c} C ${c + r} ${c - k} ${c + k} ${c - r} ${c} ${c - r} C ${c - k} ${c - r} ${c - r} ${c - k} ${c - r} ${c} C ${c - r} ${c + k} ${c - k} ${c + r} ${c} ${c + r} Z`;
  const cov = strokeCoverage(circle);
  assert.equal(cov(c, c), 1); assert.equal(cov(c + 70, c), 0); assert.equal(cov(c + 48, c), 1);
  assert.ok(cov(c + 49, c) >= 0.5 && cov(c + 52, c) === 0, `圆边内外：${cov(c + 49, c)}／${cov(c + 52, c)}`);
  const g = JSON.parse(fs.readFileSync(new URL('../../data/reviewed/万.json', import.meta.url), 'utf8'));
  assert.ok(g.strokes[1].includes(' C ') && g.strokes[2].includes(' C '), '万 的第 2、3 笔带三次曲线');
  for (const [i, d] of [1, 2].map(i => [i, g.strokes[i]])) {
    const inside = strokeCoverage(d);
    assert.ok([0, 1].includes(inside(0, 0)) && !Number.isNaN(inside(500, 500)), `第 ${i + 1} 笔可量`);
  }
});

test('3.1 端点收点规则：向邻点整数步进，首个覆盖达标即采用；4 单位内收不进保持原值', () => {
  const cov = strokeCoverage('M 0 0 L 300 0 L 300 60 L 0 60 Z');
  assert.deepEqual(pullEndpoint([-2, 30], [50, 30], cov), [0, 30]);
  assert.deepEqual(pullEndpoint([-30, 30], [50, 30], cov), [-30, 30]);
  assert.deepEqual(pullEndpoint([150, 30], [200, 30], cov), [150, 30], '已达标不动');
  assert.deepEqual(pullEndpoint([299, 30], [150, 30], cov), [299, 30], '端点像素 [299,300] 全在体内');
});

// 收不进而保持原值的 9 笔：5 笔端点 4 单位内仍覆盖不足（针尖比 4 单位还长），3 笔中间点整条中线都不在笔画内找不到锚点
// （垧 第 9 笔 23 点全部出界，属真错），1 笔估计覆盖 0.658 而 Canvas 判 0.486（湫 第 7 笔起点，估计误差残余）。按设计仍判越界交人工。
const RESIDUAL = ['佽第8笔', '垧第9笔', '攥第20笔', '湫第7笔', '燋第9笔', '癖第10笔', '绗第8笔', '訇第9笔', '辌第7笔'];

test('3.2 冻结的 113 个越界点：按覆盖收点后 81 笔经审查端栅格复测越界 0，9 笔收不进保持原值（单列）；覆盖充足的点逐点不变', async () => {
  const items = [];
  for (const e of fixture.sets.outside) {
    const byStroke = new Map();
    for (const p of e.outside_points) { if (!byStroke.has(p.stroke)) byStroke.set(p.stroke, []); byStroke.get(p.stroke).push(p); }
    for (const [stroke, pts] of byStroke) items.push({char: e.char, stroke, path: pts[0].path, line: e.medians[stroke - 1], points: pts});
  }
  assert.equal(items.length, 90, '113 个越界点分布在 90 笔上');
  const pulled = items.map(it => ({...it, pulled: pullLikeGenerate(it.path, it.line)}));
  const unchanged = pulled.filter(it => !it.pulled).map(it => `${it.char}第${it.stroke}笔`);
  assert.deepEqual(unchanged, RESIDUAL, '收不进的笔单列');
  for (const it of pulled.filter(x => x.pulled)) {
    const moved = it.pulled.line.filter((pt, k) => pt[0] !== it.line[k][0] || pt[1] !== it.line[k][1]).length;
    assert.equal(moved, it.pulled.changed, `${it.char} 第 ${it.stroke} 笔改动点数与记录一致`);
    assert.ok(moved <= it.pulled.endpoints + it.pulled.interior, '改动点不超过触发点');
    const cov = strokeCoverage(it.path), polys = polygonsOf(it.path);
    it.line.forEach((pt, k) => { if (cov(pt[0], pt[1]) >= MEDIAN_PIXEL_COVERAGE && !outsidePoly(polys, pt)) assert.equal(it.pulled.line[k], pt, `${it.char} 第 ${it.stroke} 笔第 ${k} 点覆盖充足不动`); });
    for (const p of it.points) assert.ok(cov(it.pulled.line[p.k][0], it.pulled.line[p.k][1]) >= MEDIAN_PIXEL_COVERAGE, `${it.char} 第 ${it.stroke} 笔第 ${p.k} 点收进后覆盖达标`);
  }
  const measured = await inBrowser(async rows => {
    const {rasterize, measure} = await import('/scripts/technical-validation/geometry.js');
    return rows.map(({path, line}) => ({before: measure([path], rasterize([path], 1024), [line.old], 1024).strokes[0].median_points_outside,
      after: measure([path], rasterize([path], 1024), [line.next], 1024).strokes[0].median_points_outside}));
  }, pulled.map(it => ({path: it.path, line: {old: it.line, next: it.pulled ? it.pulled.line : it.line}})));
  pulled.forEach((it, i) => {
    assert.ok(measured[i].before >= 1, `${it.char} 第 ${it.stroke} 笔旧中线判越界`);
    if (it.pulled) assert.equal(measured[i].after, 0, `${it.char} 第 ${it.stroke} 笔收点后审查端越界 0`);
    else assert.ok(measured[i].after >= 1, `${it.char} 第 ${it.stroke} 笔收不进仍判越界`);
  });
});

test('3.2 焚：草稿去掉中线覆盖后生成，第 12 笔 [533,308] 所在像素覆盖 <0.6 被收进，候选经栅格复测越界 0，log 记录收点笔号', async () => {
  const {font_input, draft} = fixture.samples[0];
  const catalog = JSON.parse(fs.readFileSync(new URL('../../data/catalog.json', import.meta.url), 'utf8'));
  const result = generate({...font_input, expected_count: 12}, catalog.characters['焚'], catalog.models, draft, null, null, []);
  assert.equal(result.glyph.strokes.length, 12);
  const coverage = strokeCoverage(result.glyph.strokes[11]);
  assert.ok(coverage(533, 308) < MEDIAN_PIXEL_COVERAGE, `焚 第 12 笔 [533,308] 的像素覆盖 ${coverage(533, 308)} 低于阈值`);
  const outside = await inBrowser(async ({strokes, path, medians}) => {
    const {rasterize, measure} = await import('/scripts/technical-validation/geometry.js');
    return measure(strokes, rasterize([path], 1024), medians, 1024).strokes.map(s => s.median_points_outside);
  }, {strokes: result.glyph.strokes, path: result.path, medians: result.glyph.medians});
  assert.deepEqual(outside, new Array(12).fill(0), '全字中线越界 0');
  assert.ok(result.log.some(l => l.cls === 'info' && l.message.includes('第 12 笔')), 'log 记录收点笔号');
});
