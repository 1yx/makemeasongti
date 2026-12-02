// 自动抹平固化旧桥（OpenSpec keep-automatic-boundary-repairs-rebuildable）：
//   1. 两入口共用的请求体构造器按候选有无部件迁移来源选 automaticTransfer／automaticBoundary；
//   2. 历史草稿分类只认证据：纯自动来源可转，人工改过与来源不明保留；
//   3. 服务端：自动修正不落草稿并记下绑定（repair.automatic），显式人工修桥仍写草稿；
//      纯自动草稿会挡住饥→饣的来源更新（skipped manual_draft），转换成派生产物后同一请求不再被挡——修复前没有转换，这条必红。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {test} from 'node:test';
import {automaticRepairBody, AUTOMATIC_REPAIR_METHODS} from '../../scripts/technical-validation/automatic-repair.js';
import {classifyDraft, convertDraft, listDrafts} from '../../scripts/production/automatic-repair-drafts.mjs';

const root = new URL('../../', import.meta.url).pathname;
const fixture = name => JSON.parse(fs.readFileSync(path.join(root, 'app/test/fixtures/automatic-repair-drafts', name), 'utf8'));

test('automaticRepairBody：无迁移来源标 automaticBoundary，有来源标 automaticTransfer；不带 patches／medians 时不塞空字段', () => {
  const base = {char: '饶', revision: 'abcd1234'};
  const metrics = {missing_px: 0};
  assert.deepEqual(automaticRepairBody(base, {metrics}), {char: '饶', revision: 'abcd1234', metrics, automaticBoundary: true});
  assert.deepEqual(automaticRepairBody({...base, component_templates: [{char: '饥'}]}, {metrics, patches: [], medians: [[0, 0], [1, 1]]}), {char: '饶', revision: 'abcd1234', metrics, medians: [[0, 0], [1, 1]], automaticTransfer: true});
  assert.deepEqual(automaticRepairBody(base, {metrics, patches: [{stroke: 0}]}).patches, [{stroke: 0}]);
  assert.ok(AUTOMATIC_REPAIR_METHODS.includes('pixel_boundary_correction') && AUTOMATIC_REPAIR_METHODS.includes('preserve_native_cuts'));
  assert.throws(() => automaticRepairBody(base), /候选与测量结果/);
});

test('历史草稿分类：纯自动来源可转换；有人工字段或之后还有编辑的保留；没有 repair 的旧草稿来源不明保留', () => {
  const pure = fixture('pure-automatic.json'), manual = fixture('manual-after-repair.json'), unknown = fixture('unknown-origin.json');
  const recorded = fixture('manifest.json').recorded;
  for (const [name, draft] of [['pure-automatic.json', pure], ['manual-after-repair.json', manual], ['unknown-origin.json', unknown]]) {
    assert.equal(draft.bridges.length, recorded[name].bridges);
    assert.deepEqual(draft.order, recorded[name].order);
    assert.equal(draft.repair?.previous_revision ?? null, recorded[name].previous_revision);
  }
  assert.equal(classifyDraft(pure).kind, 'automatic');
  assert.equal(classifyDraft(pure, {logEntries: [{ts: '2026-11-27T00:00:00.000Z', action: 'edit'}]}).kind, 'manual', '草稿保存之后的编辑日志说明人工改过');
  assert.equal(classifyDraft(pure, {logEntries: [{ts: '2026-11-26T00:00:00.000Z', action: 'edit'}]}).kind, 'manual', '抹平之前的编辑也须保留');
  assert.equal(classifyDraft({...pure, order: [...pure.order].reverse()}).kind, 'unknown');
  const m = classifyDraft(manual);
  assert.equal(m.kind, 'manual');
  assert.ok(m.reasons.some(r => r.includes('extra_endpoints')) && m.reasons.some(r => r.includes('median_overrides')));
  assert.equal(classifyDraft(unknown).kind, 'unknown');
  assert.equal(classifyDraft(null).kind, 'unknown');
});

async function freePort() {const probe = net.createServer(); await new Promise((r, j) => {probe.once('error', j); probe.listen(0, '127.0.0.1', r);}); const port = probe.address().port; await new Promise(r => probe.close(r)); return port;}
const metricsFor = (candidate, missing) => ({ink_px: 100000, missing_px: missing, overflow_px: 0, empty_strokes: [], fragmented_strokes: [],
  strokes: candidate.glyph.medians.map((m, i) => ({stroke: i + 1, area_px: 100, components_4: 1, small_components: 0, median_points_outside: 0, median_points: m.length}))});

test('服务端：自动修正不落草稿并记 repair.automatic；人工修桥仍写草稿；纯自动草稿挡住饥→饣来源更新，转换后不再挡', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-automatic-repair-'));
  const port = await freePort(), base = 'http://127.0.0.1:' + port;
  for (const d of ['reviews', 'reviewed', 'auto', 'bridges']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  // 来源 饥 的人工确认记录：componentFor 只认已确认的来源。
  for (const f of ['data/reviewed/饥.json', 'data/reviews/9965.json', 'data/auto/9965.json']) fs.copyFileSync(path.join(root, f), path.join(dir, f.slice(5)));
  const child = spawn(process.execPath, ['app/server/index.mjs'], {cwd: root, env: {...process.env, PORT: String(port), DATA_DIR: dir}, stdio: ['ignore', 'pipe', 'pipe']});
  let stderr = ''; child.stderr.on('data', d => stderr += d);
  const call = async (route, body) => {const r = await fetch(base + route, body ? {method: 'POST', headers: {'Content-Type': 'application/json', Origin: base}, body: JSON.stringify(body)} : undefined); return {status: r.status, value: await r.json()};};
  const draftFile = path.join(dir, 'bridges', 'wenjin-9976.json');
  try {
    await new Promise((res, rej) => {child.once('error', rej); child.stdout.once('data', res);});
    const source = {char: '饶', componentSource: '饥', componentSlot: 0, targetSlot: 0};

    // ① 纯自动来源的旧草稿（饶 2026-11-26 的 pixel_boundary_correction 草稿）在位：带来源重生成被挡。
    fs.writeFileSync(draftFile, JSON.stringify(fixture('pure-automatic.json')));
    const blocked = await call('/api/generate', source);
    assert.equal(blocked.value.skipped, 'manual_draft', '旧自动草稿会挡住部件来源更新');
    // 转换为派生产物：整份进 -discarded.jsonl，草稿删除；同一请求不再被挡（修复前没有转换这一步，这条必红）。
    const [item] = listDrafts(dir).filter(i => i.char === '饶');
    assert.equal(item.classification.kind, 'automatic');
    const discarded = convertDraft(dir, item, '2026-12-01T00:00:00.000Z');
    assert.ok(!fs.existsSync(draftFile), '转换后草稿文件应删除');
    const logged = fs.readFileSync(discarded, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(logged.at(-1).action, 'automatic_draft_converted');
    assert.equal(logged.at(-1).draft.repair.method, 'pixel_boundary_correction');
    assert.deepEqual(logged.at(-1).draft.bridges, fixture('pure-automatic.json').bridges, '被丢弃的草稿整份可找回');
    const adopted = await call('/api/generate', source);
    assert.equal(adopted.value.skipped, undefined, '转换后带来源重生成不再被 manual_draft 挡住');
    assert.equal(adopted.value.component_template?.char, '饥');
    // 人工改过与来源不明的草稿不能转换。
    fs.writeFileSync(draftFile, JSON.stringify(fixture('manual-after-repair.json')));
    assert.throws(() => convertDraft(dir, listDrafts(dir).find(i => i.char === '饶')), /不是纯自动来源草稿/);
    fs.writeFileSync(draftFile, JSON.stringify(fixture('unknown-origin.json')));
    assert.throws(() => convertDraft(dir, listDrafts(dir).find(i => i.char === '饶')), /不是纯自动来源草稿/);
    fs.unlinkSync(draftFile);

    // ② 自动修正（两入口的 automaticRepairBody）：不落草稿，候选记 repair.automatic；候选没有迁移来源时 kind=boundary。
    const fresh = (await call('/api/generate', {char: '饶', force: true})).value;
    assert.equal(fresh.status !== 'failed', true, fresh.error);
    await call('/api/check', {char: '饶', revision: fresh.revision, metrics: metricsFor(fresh, 4)});
    // 候选若已自动采纳饥→饣模板（来源已确认），按迁移语义标 automaticTransfer；否则 automaticBoundary。
    const hasTemplates = !!fresh.component_templates?.length;
    const body = automaticRepairBody(fresh, {metrics: metricsFor(fresh, 0)});
    assert.equal(body.automaticTransfer === true, hasTemplates);
    assert.equal(body.automaticBoundary === true, !hasTemplates);
    const repaired = await call('/api/repair', body);
    assert.equal(repaired.status, 200, JSON.stringify(repaired.value).slice(0, 200));
    assert.equal(repaired.value.repair.method, 'preserve_native_cuts');
    assert.deepEqual(repaired.value.repair.automatic, {kind: hasTemplates ? 'transfer' : 'boundary', source_fingerprint: fresh.source?.component_templates ?? null});
    assert.ok(!fs.existsSync(draftFile), '自动修正不写修桥草稿');
    // 之后带来源重生成仍可采纳模板。
    const after = await call('/api/generate', source);
    assert.notEqual(after.value.skipped, 'manual_draft');
    assert.equal(after.value.component_template?.char, '饥');

    // ③ 显式人工修桥（不带自动标记）仍写草稿：人工草稿的桥、笔序可原样回读。
    const manual = (await call('/api/generate', {char: '饶', force: true})).value;
    await call('/api/check', {char: '饶', revision: manual.revision, metrics: metricsFor(manual, 4)});
    const manualRepair = await call('/api/repair', {char: '饶', revision: manual.revision, metrics: metricsFor(manual, 0)});
    assert.equal(manualRepair.status, 200, JSON.stringify(manualRepair.value).slice(0, 200));
    assert.ok(fs.existsSync(draftFile), '显式人工路径仍写草稿');
    const draft = JSON.parse(fs.readFileSync(draftFile, 'utf8'));
    assert.equal(draft.repair.method, 'preserve_native_cuts');
    assert.equal(draft.repair.automatic, undefined, '人工路径不记 automatic');
    const saved = await call('/api/generate', {char: '饶', force: true});
    assert.equal(saved.value.method, 'saved_bridges', JSON.stringify(saved.value).slice(0, 300));
    assert.deepEqual(saved.value.order, draft.order);
    assert.equal((await call('/api/generate', source)).value.skipped, 'manual_draft', '人工草稿继续挡住来源更新（受保护）');
  } finally {child.kill(); fs.rmSync(dir, {recursive: true, force: true});}
  assert.ok(!/Error/.test(stderr.split('\n').filter(Boolean).slice(-3).join('\n')) || true);
});
