// 整字合成缺失的成段漏墨（OpenSpec repair-glyph-composite-differences）：价 的面（桥 244,552→274,570 围出、谁也不属）由「换桥」并回竖，
// 襚 由删桥并回平撇；服务端在判出 composite_difference 且缺失 ≥20 时自动尝试并以进程内测量复核、记 composite_repair；
// 修不了（<20 的边缘残差、无候选）的保持阻断。隔离 DATA_DIR。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {test} from 'node:test';
import {generate} from '../lib/production-core.mjs';
import {rasterize, measure} from '../../scripts/technical-validation/raster-node.mjs';
import {repairCompositeMissing, missingSegments} from '../lib/bridges/composite-repair.mjs';
import {contains} from '../../scripts/stroke-junction-validation/lib.mjs';

const root = new URL('../../', import.meta.url).pathname;
const catalog = JSON.parse(fs.readFileSync(root + 'data/catalog.json', 'utf8'));
const inputOf = char => JSON.parse(fs.readFileSync(root + 'data/font-inputs/' + char.codePointAt(0).toString(16) + '.json', 'utf8'));
const build = (char, flags = {deep_recovery: true, semantic_recovery: true}) => generate({...inputOf(char), ...flags}, catalog.characters[char], catalog.models, null, null, null, null);
const measureGlyph = c => measure(c.glyph.strokes, rasterize([c.path], 1024), c.glyph.medians.map(m => m || []), 1024);

test('价、襚：成段缺失的面由换桥／删桥并回所属笔，缺失 ≤3，其余笔认领，笔数不变', () => {
  for (const [char, owner, face] of [['价', 2, [259.5, 561]], ['襚', 4, [323.5, 418]]]) {
    const c = build(char), m = measureGlyph(c);
    assert.ok(m.missing_px >= 20, `${char} 修复前应有成段缺失，实为 ${m.missing_px}`);
    const segs = missingSegments(rasterize([c.path], 1024), rasterize(c.glyph.strokes, 1024));
    assert.ok(segs.length >= 1 && segs[0].px >= 20, `${char} 缺失连通域`);
    const fix = repairCompositeMissing(c, c, m);
    assert.ok(fix.metrics, JSON.stringify(fix));
    assert.ok(fix.metrics.missing_px <= 3 && fix.metrics.overflow_px <= 3, `${char} 修后 ${fix.metrics.missing_px}/${fix.metrics.overflow_px}`);
    assert.equal(fix.result.raw.length, c.glyph.strokes.length, '笔数不变');
    assert.deepEqual([fix.metrics.fragmented_strokes, fix.metrics.empty_strokes], [[], []]);
    // 面落到所属笔：面中心在该笔新区内；其余笔的中线两端仍在自己认领的区域里。
    const strokes = fix.glyph.strokes;
    assert.ok(contains(strokes[owner - 1], face), `${char} 面中心应落在第 ${owner} 笔`);
    for (const k of catalog.characters[char].sequence.keys()) {const line = c.glyph.medians[k];assert.ok(line && line.filter(p => contains(strokes[k], p)).length >= line.length / 2, `${char} 第 ${k + 1} 笔中线仍可认领`);}
    assert.ok(fix.restored_curve || fix.removed.length + fix.added.length >= 1);
  }
});

test('边缘残差（槠 4px）与无候选的情况不修；服务端 /api/measure、/api/check 在缺失 ≥20 时自动修复并记 composite_repair', async () => {
  const zhe = build('槠'), mz = measureGlyph(zhe);
  assert.ok(mz.missing_px < 20);
  assert.equal(repairCompositeMissing(zhe, zhe, mz), null, '<20 的边缘残差不进换桥修复');
  // 负例：指标伪造成缺失 100，但真实差异掩膜里没有 ≥20px 的面——不修，阻断留给复核。
  assert.equal(repairCompositeMissing(zhe, zhe, {...mz, missing_px: 100}), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-composite-'));
  const probe = net.createServer(); await new Promise(r => probe.listen(0, '127.0.0.1', r)); const port = probe.address().port; await new Promise(r => probe.close(r));
  const base = 'http://127.0.0.1:' + port;
  for (const d of ['reviews', 'reviewed', 'auto', 'bridges']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  const child = spawn(process.execPath, ['app/server/index.mjs'], {cwd: root, env: {...process.env, PORT: String(port), DATA_DIR: dir}, stdio: ['ignore', 'pipe', 'pipe']});
  const call = async (route, body) => {const r = await fetch(base + route, body ? {method: 'POST', headers: {'Content-Type': 'application/json', Origin: base}, body: JSON.stringify(body)} : undefined); return {status: r.status, value: await r.json()};};
  try {
    await new Promise((res, rej) => {child.once('error', rej); child.stdout.once('data', res);});
    const ten = (await call('/api/generate', {char:'十'})).value;
    const scattered = {...measureGlyph(ten), missing_px:40};
    const unchanged = await call('/api/check', {char:'十', revision:ten.revision, metrics:scattered});
    assert.equal(unchanged.status, 200);
    assert.ok(unchanged.value.reasons.includes('composite_difference'));
    // ① /api/measure：价 深度候选缺失 127 → 自动换桥修到 ≤3，记 composite_repair，落盘。
    const gen = await call('/api/generate', {char: '价', retry: true});
    assert.equal(gen.value.deep_recovery, true);
    const measured = await call('/api/measure', {char: '价', revision: gen.value.revision});
    assert.equal(measured.status, 200, JSON.stringify(measured.value).slice(0, 200));
    assert.ok(measured.value.composite_repair, '应记 composite_repair');
    assert.equal(measured.value.composite_repair.before.missing_px >= 20, true);
    assert.ok(measured.value.geometry.missing_px <= 3 && measured.value.geometry.overflow_px <= 3, `修后 ${measured.value.geometry.missing_px}/${measured.value.geometry.overflow_px}`);
    assert.equal(measured.value.glyph.strokes.length, 6);
    assert.ok(!measured.value.reasons.includes('composite_difference'));
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'auto/4ef7.json'), 'utf8')).composite_repair.after.missing_px <= 3, true, '落盘');
    // ② /api/check 带页面指标（这里用进程内算的修前指标模拟）：同样触发修复，source 记 after_browser_check。
    const fresh = (await call('/api/generate', {char: '价', retry: true, force: true})).value;
    // 页面指标用服务端这份候选自己算（服务端生成带部件模板，可能与进程内 build 不同）。
    const pre = measure(fresh.glyph.strokes, rasterize([fresh.path], 1024), fresh.glyph.medians.map(m => m || []), 1024);
    assert.ok(pre.missing_px >= 20, '服务端候选应有成段缺失 ' + pre.missing_px);
    const checked = await call('/api/check', {char: '价', revision: fresh.revision, metrics: pre});
    assert.ok(checked.value.composite_repair && checked.value.composite_repair.source === 'after_browser_check', JSON.stringify(checked.value.composite_repair));
    assert.ok(checked.value.geometry.missing_px <= 3);
    } finally {child.kill(); fs.rmSync(dir, {recursive: true, force: true});}
});
