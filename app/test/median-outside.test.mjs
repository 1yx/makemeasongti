// 仍越界的笔画中线（OpenSpec repair-residual-outside-medians）：佽 第 8 笔捺的一个采样点落在覆盖 <50% 的细尖像素里（几何上在多边形内、
// 栅格上未填）——沿相邻采样点方向亚单位挪到已填像素，越界归零、其余指标不变；连续越界（整段离开本笔）不拉、保留阻断；
// 服务端 /api/measure、/api/check 判出 median_points_outside 时自动收点并记 median_pull。隔离 DATA_DIR。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {test} from 'node:test';
import {generate} from '../lib/production-core.mjs';
import {extract} from '../lib/bridge-core.mjs';
import {rasterize, measure} from '../../scripts/technical-validation/raster-node.mjs';
import {pullOutsideMedianPoints} from '../lib/bridges/median-outside.mjs';

const root = new URL('../../', import.meta.url).pathname;
const catalog = JSON.parse(fs.readFileSync(root + 'data/catalog.json', 'utf8'));
const inputOf = char => JSON.parse(fs.readFileSync(root + 'data/font-inputs/' + char.codePointAt(0).toString(16) + '.json', 'utf8'));
const build = (char, flags = {deep_recovery: true, semantic_recovery: true}) => generate({...inputOf(char), ...flags}, catalog.characters[char], catalog.models, null, null, null, null);
const measureGlyph = (c, medians = c.glyph.medians) => measure(c.glyph.strokes, rasterize([c.path], 1024), medians.map(m => m || []), 1024);

test('佽：第 8 笔的孤立越界点沿笔势收进已填像素，越界 1→0，缺失／溢出／uncovered 不变；连续越界不拉', () => {
  // 按轮廓量的中线在定稿前已按像素覆盖收点，不再有越界点；这条用例验的是追踪中线上 pullOutsideMedianPoints 的行为，
  // 所以把候选的中线换回提取器直接描出来的追踪中线（按笔序槽位、套上方向标记）。
  const built=build('佽'),traced=extract(inputOf('佽'),built.bridges);
  const c={...built,glyph:{...built.glyph,medians:built.order.map(region=>built.reversed?.[region]?[...traced.medians[region]].reverse():traced.medians[region])}};
  const m0 = measureGlyph(c);
  assert.equal(m0.strokes.reduce((a, s) => a + s.median_points_outside, 0), 1, '修复前恰有 1 个越界点');
  const r = pullOutsideMedianPoints(c.glyph.strokes, c.glyph.medians);
  assert.equal(r.resolved, true); assert.equal(r.pulled.length, 1); assert.equal(r.pulled[0].stroke, 8);
  const m1 = measureGlyph(c, r.medians);
  assert.equal(m1.strokes.reduce((a, s) => a + s.median_points_outside, 0), 0);
  assert.equal(m1.missing_px, m0.missing_px); assert.equal(m1.overflow_px, m0.overflow_px); assert.equal(m1.median_uncovered_px, m0.median_uncovered_px);
  // 其余点逐点不变。
  for (const k of catalog.characters['佽'].sequence.keys()) if (k !== 7) assert.equal(JSON.stringify(r.medians[k]), JSON.stringify(c.glyph.medians[k]), `第 ${k+1} 笔`);
  assert.equal(JSON.stringify(r.medians[7].filter((_, i) => i !== 1)), JSON.stringify(c.glyph.medians[7].filter((_, i) => i !== 1)), '第 8 笔只动那一点');
  // 连续越界：把第 1 笔的前两个点都挪到区域外 → 不拉，报 unresolved。
  const broken = c.glyph.medians.map(m => m.map(p => [...p])); broken[0][0] = [broken[0][0][0] + 300, broken[0][0][1]]; broken[0][1] = [broken[0][1][0] + 300, broken[0][1][1]];
  const neg = pullOutsideMedianPoints(c.glyph.strokes, broken);
  assert.equal(neg.resolved, false); assert.ok(neg.unresolved.some(u => u.reason === 'consecutive_outside'));
  // 已干净的字符不动手。
  assert.deepEqual(pullOutsideMedianPoints(build('冰').glyph.strokes, build('冰').glyph.medians).pulled, []);
});

test('孤立越界点远离本笔时保留阻断', () => {
  const path = 'M 200 300 L 300 300 L 300 400 L 200 400 L 200 300 Z';
  const far = pullOutsideMedianPoints([path], [[[20,350], [230,350], [280,350]]]);
  assert.equal(far.resolved, false);
  assert.deepEqual(far.pulled, []);
});

test('服务端：/api/measure 与 /api/check 判出越界时自动收点并记 median_pull；越界归零', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-median-'));
  const probe = net.createServer(); await new Promise(r => probe.listen(0, '127.0.0.1', r)); const port = probe.address().port; await new Promise(r => probe.close(r));
  const base = 'http://127.0.0.1:' + port;
  for (const d of ['reviews', 'reviewed', 'auto', 'bridges']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  const child = spawn(process.execPath, ['app/server/index.mjs'], {cwd: root, env: {...process.env, PORT: String(port), DATA_DIR: dir}, stdio: ['ignore', 'pipe', 'pipe']});
  const call = async (route, body) => {const r = await fetch(base + route, body ? {method: 'POST', headers: {'Content-Type': 'application/json', Origin: base}, body: JSON.stringify(body)} : undefined); return {status: r.status, value: await r.json()};};
  try {
    await new Promise((res, rej) => {child.once('error', rej); child.stdout.once('data', res);});
    const gen = (await call('/api/generate', {char: '佽', retry: true})).value;
    const pre = measure(gen.glyph.strokes, rasterize([gen.path], 1024), gen.glyph.medians.map(m => m || []), 1024);
    const measured = await call('/api/measure', {char: '佽', revision: gen.revision});
    assert.equal(measured.status, 200, JSON.stringify(measured.value).slice(0, 200));
    if (pre.strokes.some(s => s.median_points_outside)) {
      assert.ok(measured.value.median_pull && measured.value.median_pull.length >= 1, '应记 median_pull');
      assert.equal(measured.value.geometry.strokes.reduce((a, s) => a + s.median_points_outside, 0), 0);
      assert.ok(!measured.value.reasons.includes('median_points_outside'));
      const saved = JSON.parse(fs.readFileSync(path.join(dir, 'auto/' + gen.char.codePointAt(0).toString(16) + '.json'), 'utf8'));
      assert.equal(saved.geometry.strokes.reduce((a, s) => a + s.median_points_outside, 0), 0, '落盘');
    } else assert.equal(measured.value.median_pull, undefined, '服务端候选若无越界不记 median_pull');
  } finally {child.kill(); fs.rmSync(dir, {recursive: true, force: true});}
});
