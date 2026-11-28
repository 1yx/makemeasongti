// AI 预审记录（glyph-ai-prescreen）：只写 reviews 文件的 ai_prescreen，人工字段逐字不变，accepted()／canApprove 不受影响；
// revision 不一致拒写；人工决定写入（/api/review 路径）后仍有效的 ai_prescreen 保留；
// 候选重建而图未变时记录仍有效（人工记录同时记下产物指纹），图变了才过期；没有产物指纹的旧记录只认 revision。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {canApprove} from '../lib/review-policy.mjs';
import {aiPrescreenVerdict, prescreenBinding, productSha256, humanJudgment} from '../lib/ai-prescreen.mjs';
import {buildReviewRecord} from '../server/review-record.mjs';
import {prescreenFromStrokes, writePrescreen, reviewFilePath} from '../../scripts/candidate-inspection/ai-screen.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const char = '那';
const source = JSON.parse(fs.readFileSync(path.join(root, 'data/auto', char.codePointAt(0).toString(16) + '.json'), 'utf8'));
const humanFields = r => ({decision: r.decision, confirmed: r.confirmed, reason: r.reason, revision: r.revision, glyph_sha256: r.glyph_sha256});

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-prescreen-'));
  const ctx = createContext(root, dir), cand = createCandidates(ctx, {canApprove});
  const file = path.join(dir, 'reviews', char.codePointAt(0).toString(16) + '.json');
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.mkdirSync(path.join(dir, 'auto'), {recursive: true});
  fs.writeFileSync(path.join(dir, 'auto', char.codePointAt(0).toString(16) + '.json'), JSON.stringify(source));
  const candidate = JSON.parse(JSON.stringify(source));
  const sha = ctx.hash(JSON.stringify(candidate.glyph));
  const human = {char, glyph_sha256: sha, confirmed_warnings: [], revision: candidate.revision, decision: 'needs_review', reason: '第三笔 第四笔 切分桥不对', confirmed: true, updated_at: '2026-11-27T00:00:00.000Z'};
  fs.writeFileSync(file, JSON.stringify(human, null, 2));
  const io = {candidate: () => candidate, review: () => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null, write: (f, record) => fs.writeFileSync(file, JSON.stringify(record, null, 2))};
  return {dir, ctx, cand, file, candidate, human, io, cleanup: () => fs.rmSync(dir, {recursive: true, force: true})};
}

test('整字判定由逐笔导出；没给的笔按 unsure 补；wrong 必带现象；笔名须与候选一致', () => {
  const ok = n => Array.from({length: n}, (_, i) => ({stroke: i + 1, verdict: 'ok'}));
  assert.equal(prescreenFromStrokes(source, ok(6)).verdict, 'pass');
  assert.equal(prescreenFromStrokes(source, ok(5)).verdict, 'unsure', '少给一笔不能判 pass');
  assert.equal(prescreenFromStrokes(source, [...ok(5), {stroke: 6, verdict: 'unsure', issue: '待看'}]).verdict, 'unsure');
  assert.equal(prescreenFromStrokes(source, [...ok(5), {stroke: 6, verdict: 'wrong', issue: '竖并进了横'}]).verdict, 'fail');
  assert.throws(() => prescreenFromStrokes(source, [{stroke: 1, verdict: 'wrong'}]), /必须带现象/);
  assert.throws(() => prescreenFromStrokes(source, [{stroke: 1, name: '横', verdict: 'ok'}]), /笔名不符/);
  const r = prescreenFromStrokes(source, ok(6));
  assert.equal(r.revision, source.revision);
  assert.equal(r.product_sha256, productSha256(source), '记录带产物指纹（glyph＋bridges＋order＋reversed）');
  assert.equal(r.per_stroke.length, 6);
  assert.equal(r.per_stroke[0].name, source.sequence[0][0]);
});

test('写入 ai_prescreen：人工字段逐字不变，accepted() 与 canApprove 写前写后相同', () => {
  const f = fixture();
  try {
    const before = {accepted: f.cand.accepted(f.candidate), canApprove: canApprove(f.candidate), human: humanFields(f.io.review())};
    assert.equal(before.accepted, null, '前提：人工退回的字未验收');
    const record = writePrescreen(char, {revision: f.candidate.revision.slice(0, 8), strokes: Array.from({length: 6}, (_, i) => ({stroke: i + 1, verdict: 'ok'})), model: 'test'}, f.io);
    assert.equal(record.verdict, 'pass');
    const after = {accepted: f.cand.accepted(f.candidate), canApprove: canApprove(f.candidate), human: humanFields(f.io.review())};
    assert.deepEqual(after.human, before.human);
    assert.equal(after.accepted, before.accepted, 'AI 判 pass 不能让字被验收');
    assert.equal(after.canApprove, before.canApprove);
    assert.equal(f.io.review().ai_prescreen.verdict, 'pass');
    assert.equal(aiPrescreenVerdict(f.candidate, f.io.review()), 'pass');
  } finally { f.cleanup(); }
});

test('revision 不一致拒写，文件不动', () => {
  const f = fixture();
  try {
    const snapshot = fs.readFileSync(f.file, 'utf8');
    assert.throws(() => writePrescreen(char, {revision: '00000000', strokes: []}, f.io), /候选已变化/);
    assert.equal(fs.readFileSync(f.file, 'utf8'), snapshot);
  } finally { f.cleanup(); }
});

test('人工决定写入后仍有效的 ai_prescreen 保留；候选重建而图未变时记录仍有效，图变了才过期', () => {
  const f = fixture();
  try {
    writePrescreen(char, {revision: f.candidate.revision, strokes: Array.from({length: 6}, (_, i) => ({stroke: i + 1, verdict: 'ok'}))}, f.io);
    const existing = f.io.review();
    const record = buildReviewRecord({char, candidate: f.candidate, body: {decision: 'reviewed_pass', confirmed: true, reason: ''}, existingReview: existing, glyphSha256: f.ctx.hash(JSON.stringify(f.candidate.glyph))});
    assert.equal(record.decision, 'reviewed_pass');
    assert.deepEqual(record.ai_prescreen, existing.ai_prescreen, '/api/review 的人工写入带上仍有效的 AI 记录');
    assert.equal(record.product_sha256, productSha256(f.candidate), '人工记录记下人此刻看到的产物');
    assert.equal(prescreenBinding(f.candidate, existing), 'revision');
    // 算法哈希等变了、图没变：revision 变了，产物指纹相同
    const rebuilt = {...f.candidate, revision: 'deadbeef' + f.candidate.revision.slice(8)};
    const record2 = buildReviewRecord({char, candidate: rebuilt, body: {decision: 'needs_review', reason: 'x'}, existingReview: existing, glyphSha256: f.ctx.hash(JSON.stringify(rebuilt.glyph))});
    assert.deepEqual(record2.ai_prescreen, existing.ai_prescreen, '候选重建而图未变：旧 AI 记录仍随写保留');
    assert.equal(prescreenBinding(rebuilt, existing), 'product');
    assert.equal(aiPrescreenVerdict(rebuilt, existing), 'pass');
    // 切法变了：图变了，记录过期
    const recut = {...f.candidate, revision: 'feedface' + f.candidate.revision.slice(8), bridges: [...f.candidate.bridges, [[0, 0], [1, 1]]]};
    const record3 = buildReviewRecord({char, candidate: recut, body: {decision: 'needs_review', reason: 'x'}, existingReview: existing, glyphSha256: f.ctx.hash(JSON.stringify(recut.glyph))});
    assert.equal(record3.ai_prescreen, undefined, '图变了：旧 AI 记录不再随写');
    assert.equal(prescreenBinding(recut, existing), null);
    assert.equal(aiPrescreenVerdict(recut, existing), null, '图变了 AI 记录过期');
    // 没有产物指纹的旧记录：只认 revision
    const {product_sha256, ...legacyPrescreen} = existing.ai_prescreen;
    const legacy = {...existing, ai_prescreen: legacyPrescreen};
    assert.equal(aiPrescreenVerdict(f.candidate, legacy), 'pass');
    assert.equal(aiPrescreenVerdict(rebuilt, legacy), null, '没有产物指纹的旧记录：候选重建即过期');
  } finally { f.cleanup(); }
});

test('无记录文件时新建只含 ai_prescreen 的文件', () => {
  const f = fixture();
  try {
    fs.rmSync(f.file);
    writePrescreen(char, {revision: f.candidate.revision, strokes: [{stroke: 1, verdict: 'unsure'}]}, f.io);
    const saved = JSON.parse(fs.readFileSync(f.file, 'utf8'));
    assert.deepEqual(Object.keys(saved), ['ai_prescreen']);
    assert.equal(saved.ai_prescreen.verdict, 'unsure');
  } finally { f.cleanup(); }
});

test('人的判断：验收与确认过的自动落盘是 y，人工退回是 n；机器复判、未确认的自动落盘、跳过都不算', () => {
  assert.equal(humanJudgment({decision: 'reviewed_pass'}), 'y');
  assert.equal(humanJudgment({decision: 'automatic_pass', confirmed: true}), 'y', '对自动落盘的候选按了确认');
  assert.equal(humanJudgment({decision: 'automatic_pass', confirmed: false}), null);
  assert.equal(humanJudgment({decision: 'needs_review', reason: '竖的衬体连到了撇'}), 'n');
  assert.equal(humanJudgment({decision: 'needs_review', reason: '历史复判（判据 x）：可疑笔号 1'}), null, '机器复判不是人的判断');
  assert.equal(humanJudgment({decision: 'needs_review', reason: '人工', rejudged: {criterion: 'x'}}), null);
  assert.equal(humanJudgment({decision: 'skipped'}), null);
  assert.equal(humanJudgment(null), null);
});

test('自动落盘写记录时，对这张图仍有效的 AI 记录随写保留；图变了不带', () => {
  const f = fixture();
  try {
    const ok6 = Array.from({length: 6}, (_, i) => ({stroke: i + 1, verdict: 'ok'}));
    fs.rmSync(f.file);
    writePrescreen(char, {revision: f.candidate.revision, strokes: ok6}, f.io);
    const existing = f.io.review();
    f.cand.saveAutomatic({...f.candidate, status: 'machine_pass'});
    const saved = f.io.review();
    assert.equal(saved.decision, 'automatic_pass');
    assert.deepEqual(saved.ai_prescreen, existing.ai_prescreen, '同一张图的 AI 记录随自动落盘保留');
    assert.equal(humanJudgment(saved), null, '未经确认的自动落盘不是人的判断');
    fs.rmSync(f.file);
    fs.rmSync(path.join(f.dir, 'reviewed'), {recursive: true, force: true});
    writePrescreen(char, {revision: f.candidate.revision, strokes: ok6}, f.io);
    f.cand.saveAutomatic({...f.candidate, status: 'machine_pass', revision: 'feedface' + f.candidate.revision.slice(8), bridges: [...f.candidate.bridges, [[0, 0], [1, 1]]]});
    assert.equal(f.io.review().ai_prescreen, undefined, '图变了：旧 AI 记录不带过去');
  } finally { f.cleanup(); }
});
