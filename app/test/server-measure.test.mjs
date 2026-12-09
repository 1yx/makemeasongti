// 进程内栅格测量的服务端接入（OpenSpec in-process-raster-measurement）：/api/measure 不靠浏览器出与页面同口径的指标并落盘（measurement_source=node）；
// /api/check 以页面为准并记与进程内的差别（回退）；drive-node.mjs 无浏览器完成生成→量→升级→再量。隔离 DATA_DIR。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import {measurementDiff} from '../server/measure.mjs';
import {spawn, execFileSync} from 'node:child_process';
import {test} from 'node:test';

const root = new URL('../../', import.meta.url).pathname;
async function freePort() {const probe = net.createServer(); await new Promise((r, j) => {probe.once('error', j); probe.listen(0, '127.0.0.1', r);}); const port = probe.address().port; await new Promise(r => probe.close(r)); return port;}

test('服务端：/api/measure 自测落盘且与冻结的浏览器指标一致；/api/check 页面为准并记差别；drive-node 无浏览器闭环', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-measure-'));
  const port = await freePort(), base = 'http://127.0.0.1:' + port;
  for (const d of ['reviews', 'reviewed', 'auto', 'bridges']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  const child = spawn(process.execPath, ['app/server/index.mjs'], {cwd: root, env: {...process.env, PORT: String(port), DATA_DIR: dir}, stdio: ['ignore', 'pipe', 'pipe']});
  const call = async (route, body) => {const r = await fetch(base + route, body ? {method: 'POST', headers: {'Content-Type': 'application/json', Origin: base}, body: JSON.stringify(body)} : undefined); return {status: r.status, value: await r.json()};};
  try {
    await new Promise((res, rej) => {child.once('error', rej); child.stdout.once('data', res);});
    // ① /api/measure：十 与冻结的 Chromium 指标同口径。
    const frozen = JSON.parse(fs.readFileSync(path.join(root, 'app/test/fixtures/raster-samples/5341.json'), 'utf8'));
    const gen = (await call('/api/generate', {char: '十'})).value;
    assert.notEqual(gen.status, 'failed', gen.error);
    // 冻结指标里的 median_points 是老中线的点数；候选的中线按轮廓量（OpenSpec recompute-medians-from-outline）点数不同，/api/check 要逐笔核对点数，按候选更新
    const frozenMetrics={...frozen.metrics,strokes:frozen.metrics.strokes.map((s,i)=>({...s,median_points:gen.glyph.medians[i].length}))};
    const measured = await call('/api/measure', {char: '十', revision: gen.revision});
    assert.equal(measured.status, 200, JSON.stringify(measured.value).slice(0, 200));
    assert.equal(measured.value.measurement_source, 'node');
    assert.ok((measured.value.measurement_ms ?? measured.value.geometry?.measurement_ms) > 0, '应记测量耗时');
    assert.ok(Math.abs(measured.value.geometry.missing_px - frozen.metrics.missing_px) <= 3 && Math.abs(measured.value.geometry.overflow_px - frozen.metrics.overflow_px) <= 3, `十 进程内 ${measured.value.geometry.missing_px}/${measured.value.geometry.overflow_px} vs 浏览器 ${frozen.metrics.missing_px}/${frozen.metrics.overflow_px}`);
    assert.deepEqual([measured.value.geometry.fragmented_strokes, measured.value.geometry.empty_strokes], [frozen.metrics.fragmented_strokes, frozen.metrics.empty_strokes]);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'auto/5341.json'), 'utf8')).measurement_source, 'node', '落盘候选记 measurement_source');
    assert.equal(measured.value.status, 'awaiting_geometry');
    assert.ok(!fs.existsSync(path.join(dir,'reviewed/十.json')));
    const regenerated = (await call('/api/generate', {char:'十'})).value;
    assert.equal(regenerated.status,'awaiting_geometry');
    assert.ok(!fs.existsSync(path.join(dir,'reviewed/十.json')));
    // ② /api/check：页面指标为准；页面与进程内差 ≤3 时不记差别，差 >3 时记 measurement_diff 且几何仍取页面值。
    const agree = await call('/api/check', {char: '十', revision: measured.value.revision, metrics: frozenMetrics});
    assert.equal(agree.status, 200, JSON.stringify(agree.value).slice(0, 200));
    assert.equal(agree.value.measurement_diff, undefined);
    const wrong = JSON.parse(JSON.stringify(frozenMetrics)); wrong.missing_px += 10; wrong.missing_ratio = wrong.missing_px / wrong.ink_px;
    const diverged = await call('/api/check', {char: '十', revision: agree.value.revision, metrics: wrong});
    assert.equal(diverged.value.geometry.missing_px, wrong.missing_px, '以页面为准');
    assert.ok(diverged.value.measurement_diff && diverged.value.measurement_diff.missing_px < -3, JSON.stringify(diverged.value.measurement_diff));
    const preserved = (await call('/api/measure',{char:'十',revision:agree.value.revision})).value;
    assert.deepEqual(preserved.geometry,diverged.value.geometry);
    assert.deepEqual(preserved.measurement_diff,diverged.value.measurement_diff);
    assert.ok(preserved.reasons.includes('composite_difference'));
    // ③ drive-node：无浏览器，炘 郓 馉 生成→量→升级→再量，结果带 measurement_source=node。
    const out = execFileSync(process.execPath, ['scripts/production/drive-node.mjs', '炘郓馉', '--port', String(port)], {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim().split('\n').map(JSON.parse);
    assert.deepEqual(out.map(r => r.char), ['炘', '郓', '馉']);
    for (const r of out) {assert.ok(!r.error, r.error); assert.equal(r.measurement_source, 'node'); assert.ok(r.steps.length >= 1 && r.steps.every(s => typeof s.missing === 'number')); assert.ok(r.ms < 60000);}
  } finally {child.kill(); fs.rmSync(dir, {recursive: true, force: true});}
});

test('容差内的几何门禁翻转仍记分歧',()=>{
  const metrics={missing_px:3,overflow_px:1,strokes:[],fragmented_strokes:[],empty_strokes:[]};
  assert.equal(measurementDiff(metrics,{...metrics,missing_px:4}).same_judgement,false);
  assert.equal(measurementDiff(metrics,{...metrics,overflow_px:4}).same_judgement,false);
});

test('无升级时驱动只请求一次生成',async()=>{
  let generated=0;
  const candidate={char:'十',revision:'fixture',status:'awaiting_geometry',glyph:{strokes:['a','b']},
    geometry:{missing_px:0,overflow_px:0},reasons:[]};
  const server=http.createServer((req,res)=>{
    if(req.url==='/api/generate') generated++;
    res.end(JSON.stringify(req.url.startsWith('/api/character')?{}:candidate));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  try {
    const child=spawn(process.execPath,['scripts/production/drive-node.mjs','十','--port',String(server.address().port)],{cwd:root});
    const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
    assert.equal(code,0);
    assert.equal(generated,1);
  } finally { await new Promise(r=>server.close(r)); }
});
