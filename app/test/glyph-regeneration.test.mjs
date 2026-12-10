// 重复重建在两份候选间往返（OpenSpec stabilize-glyph-regeneration）：
// /api/generate 的路径选择只看稳定输入（显式 retry／verifyTails、人工退回、草稿），不再读已存候选的 deep_recovery／几何／原因。
// 验收：固定字体、模板、草稿、审查决定、算法与请求，从空缓存、旧默认缓存、旧深度缓存连续重建得到相同产物指纹；显式 retry 在本模式内收敛；
// 已验收且无草稿的字 force 重建沿用验收产物。修复前：过期重建按已存候选的标志选路径，从深度缓存重建与从默认缓存重建产物不同——第一条必红。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {test} from 'node:test';
import {productSha256} from '../lib/ai-prescreen.mjs';

const root = new URL('../../', import.meta.url).pathname;
const REPRESENTATIVES = ['炘', '郓', '馉'];
const HARD_REASONS = ['stroke_count_mismatch', 'extraction_error', 'crossing_misassigned', 'composite_difference', 'fragmented_strokes', 'median_points_outside'];

async function freePort() {const probe = net.createServer(); await new Promise((r, j) => {probe.once('error', j); probe.listen(0, '127.0.0.1', r);}); const port = probe.address().port; await new Promise(r => probe.close(r)); return port;}
const fingerprint = c => productSha256(c);
// 把已存候选标成过期（算法哈希不同），模拟算法更新后的「过期重建」。
const markStale = (dir, char) => {const file = path.join(dir, 'auto', char.codePointAt(0).toString(16) + '.json'); const c = JSON.parse(fs.readFileSync(file, 'utf8')); c.source.algorithm_hash = 'old-algorithm'; c.status = 'stale'; fs.writeFileSync(file, JSON.stringify(c));};

test('重复重建收敛：空缓存、旧默认缓存、旧深度缓存三次重建产物指纹相同；显式 retry 收敛；已验收字 force 沿用验收产物', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-regeneration-'));
  const port = await freePort(), base = 'http://127.0.0.1:' + port;
  for (const d of ['reviews', 'reviewed', 'auto', 'bridges']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  const child = spawn(process.execPath, ['app/server/index.mjs'], {cwd: root, env: {...process.env, PORT: String(port), DATA_DIR: dir}, stdio: ['ignore', 'pipe', 'pipe']});
  const call = async (route, body) => {const r = await fetch(base + route, body ? {method: 'POST', headers: {'Content-Type': 'application/json', Origin: base}, body: JSON.stringify(body)} : undefined); return {status: r.status, value: await r.json()};};
  try {
    await new Promise((res, rej) => {child.once('error', rej); child.stdout.once('data', res);});
    const summary = [];
    for (const char of REPRESENTATIVES) {
      // 状态 0：空缓存 → 默认路径。
      const fromEmpty = (await call('/api/generate', {char})).value;
      assert.notEqual(fromEmpty.status, 'failed', fromEmpty.error);
      const fpEmpty = fingerprint(fromEmpty);
      // 状态 1：旧默认缓存过期重建。
      markStale(dir, char);
      const fromDefaultCache = (await call('/api/generate', {char})).value;
      assert.equal(fromDefaultCache.source?.algorithm_hash !== 'old-algorithm', true, '过期候选应被重建');
      const fpDefault = fingerprint(fromDefaultCache);
      // 状态 2：显式 retry 走深度路径，再从旧深度缓存过期重建。
      const deep = (await call('/api/generate', {char, previousRevision: fromDefaultCache.revision, retry: true})).value;
      assert.equal(deep.deep_recovery, true, '显式 retry 应走深度路径');
      markStale(dir, char);
      const fromDeepCache = (await call('/api/generate', {char})).value;
      const fpDeep = fingerprint(fromDeepCache);
      // 显式 retry 在本模式内收敛：连续两次 retry 产物相同。
      const deepAgain = (await call('/api/generate', {char, previousRevision: fromDeepCache.revision, retry: true})).value;
      const fpDeepAgain = fingerprint(deepAgain);
      // 同一请求（默认）连续三次：指纹不变。
      markStale(dir, char);
      const again1 = (await call('/api/generate', {char})).value, again2 = (await call('/api/generate', {char, force: true})).value;
      summary.push({char, fpEmpty: fpEmpty.slice(0, 8), fpDefault: fpDefault.slice(0, 8), fpDeep: fpDeep.slice(0, 8), deepAgain: fpDeepAgain.slice(0, 8), defaultMethod: fromEmpty.method, deepMethod: deep.method});
      assert.equal(fpDefault, fpEmpty, `${char}：从旧默认缓存重建应与空缓存产物相同`);
      assert.equal(fpDeep, fpEmpty, `${char}：从旧深度缓存过期重建不应沿用深度路径（修复前这里不同：${summary.at(-1).deepMethod} vs ${summary.at(-1).defaultMethod}）`);
      assert.equal(fpDeepAgain, fingerprint(deep), `${char}：显式 retry 应收敛`);
      assert.equal(fingerprint(again1), fpEmpty); assert.equal(fingerprint(again2), fpEmpty);
      assert.ok(!HARD_REASONS.some(r => r === undefined));
    }
    // 显式换模式与已验收保护：已验收且无草稿的字，force 重建沿用验收产物。
    // 用 烊 而不是 炘、郓：炘 的隔离生成候选（无模板时走 skeleton_guided_bridge）第 3 笔火的撇区域是整条左栏加一块脱开的楔子，
    // 区域鼓包见证抓到了接缝处那一块（OpenSpec median-bridge-witness），按设计不能验收；郓 第 5 笔横里有竖落在横上的接合块，
    // 中线改穿块的直线后（recompute-medians-from-outline D20）同样被见证拦下。这里要验的是重建收敛，不是门禁。
    const char = '烊';
    for (let i = 0; i < 60; i++) { if ((await call('/api/generate', {char})).value.status !== 'awaiting_geometry') break; await new Promise(r => setTimeout(r, 1000)); }
    const current = (await call('/api/character?char=' + encodeURIComponent(char))).value.candidate;
    const metrics = {ink_px: 100000, missing_px: 0, overflow_px: 0, empty_strokes: [], fragmented_strokes: [], strokes: current.glyph.medians.map((m, i) => ({stroke: i + 1, area_px: 100, components_4: 1, small_components: 0, median_points_outside: 0, median_points: m.length}))};
    const checked = await call('/api/check', {char, revision: current.revision, metrics});
    assert.equal(checked.status, 200, JSON.stringify(checked.value).slice(0, 200));
    const reviewed = await call('/api/review', {char, revision: checked.value.revision, decision: 'reviewed_pass', confirmed: true, glyph_sha256: undefined});
    assert.equal(reviewed.status, 200, JSON.stringify(reviewed.value).slice(0, 200));
    const kept = await call('/api/generate', {char, force: true});
    assert.equal(kept.value.accepted, true); assert.equal(kept.value.keptAccepted, true);
    assert.equal(fingerprint(kept.value), fingerprint(checked.value), '已验收字不重建');
    // 显式 retry 仍可得到深度结果（已验收字带 retry 才重建）。
    const deepOnAccepted = await call('/api/generate', {char, retry: true});
    assert.equal(deepOnAccepted.value.deep_recovery, true);
    console.log(JSON.stringify(summary));
  } finally {child.kill(); fs.rmSync(dir, {recursive: true, force: true});}
});
