// 退回原因混入旧机器文案（OpenSpec separate-human-rejection-feedback）：
//   审查页不再拿上一次的机器复判／人工意见预填输入框，切字或换 revision 清空本次意见；历史记录只读展示并标明来源；
//   退回留空显式记为「未描述」；输入具体意见按原文保存到当前候选；切字不串写，旧记录仍可读。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {test} from 'node:test';
import {submissionReason, describePrevious, createLoadSequencer, EMPTY_FEEDBACK} from '../web/src/review/feedback.js';

const root = new URL('../../', import.meta.url).pathname;

test('退回意见：留空记为「未描述」；有字按原文；机器复判与人工意见的只读说明分开', () => {
  assert.equal(EMPTY_FEEDBACK, '未描述');
  assert.equal(submissionReason('', 'needs_review'), '未描述');
  assert.equal(submissionReason('   \n', 'needs_review'), '未描述');
  assert.equal(submissionReason('  第 2 笔竖太斜  ', 'needs_review'), '第 2 笔竖太斜');
  assert.equal(submissionReason('', 'skipped'), '');
  assert.equal(submissionReason('x'.repeat(3000), 'needs_review').length, 2000);
  assert.equal(describePrevious(null), '');
  assert.equal(describePrevious({decision: 'pending'}), '');
  assert.match(describePrevious({decision: 'needs_review', reason: '历史复判：第3笔…', rejudged: true}), /^机器复判（不是人工意见）：历史复判：第3笔…$/);
  assert.match(describePrevious({decision: 'needs_review', reason: '历史复判：旧'}), /^机器复判（不是人工意见）/);
  assert.equal(describePrevious({decision: 'needs_review', reason: '第2笔竖太斜'}), '上次人工退回：第2笔竖太斜');
  assert.equal(describePrevious({decision: 'needs_review', reason: ''}), '上次人工退回：未描述');
  assert.equal(describePrevious({decision: 'skipped', reason: ''}), '上次人工跳过：未描述');
});

test('加载序号：只有最后一次加载的响应可以落状态', () => {
  const seq = createLoadSequencer();
  const first = seq.begin(), second = seq.begin();
  assert.equal(seq.isCurrent(first), false);
  assert.equal(seq.isCurrent(second), true);
});

test('审查页源码：不拿 data.reason 预填本次意见，提交经 submissionReason，历史记录经 describePrevious 只读展示', () => {
  const src = fs.readFileSync(path.join(root, 'app/web/src/review/ReviewPage.tsx'), 'utf8');
  assert.ok(!/setReviewReason\([^)]*data\.reason/.test(src), '输入框不得由 data.reason 初始化（修复前：setReviewReason(data.review === "automatic_pass" ? "" : (data.reason || ""))）');
  assert.ok(!src.includes("'人工审查需修复'"), '不再落默认文案「人工审查需修复」');
  assert.ok(src.includes("setReviewReason(''); setPreviousFeedback(describePrevious(data.previous));"), '切字即清空本次意见并只读展示历史记录');
  assert.ok(src.includes('reason: submissionReason(reviewReason, decision)'), '提交经 submissionReason');
  assert.ok(src.includes('if (!loadSequencer.current.isCurrent(ticket)) return;'), '过期响应不得覆盖');
});

async function freePort() {const probe = net.createServer(); await new Promise((r, j) => {probe.once('error', j); probe.listen(0, '127.0.0.1', r);}); const port = probe.address().port; await new Promise(r => probe.close(r)); return port;}
const readReview = (dir, char) => JSON.parse(fs.readFileSync(path.join(dir, 'reviews', char.codePointAt(0).toString(16) + '.json'), 'utf8'));

test('服务端：/api/character 给出历史记录（区分机器复判与人工意见）；退回留空只记「未描述」，具体意见按原文存到当前候选；切字不串写', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-feedback-'));
  const port = await freePort(), base = 'http://127.0.0.1:' + port;
  for (const d of ['reviews', 'reviewed', 'auto', 'bridges']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  // 隔离审查库里先放两条旧记录：代 是机器复判（rejudged），汔 是旧人工意见。
  const writeReview = (char, record) => fs.writeFileSync(path.join(dir, 'reviews', char.codePointAt(0).toString(16) + '.json'), JSON.stringify({char, decision: 'needs_review', confirmed: false, revision: 'older-revision', glyph_sha256: 'x', updated_at: '2026-11-27T00:00:00.000Z', ...record}));
  writeReview('代', {reason: '历史复判：第 3 笔竖带进了横', rejudged: true});
  writeReview('汔', {reason: '第 2 笔竖太斜', rejudged: false});
  const child = spawn(process.execPath, ['app/server/index.mjs'], {cwd: root, env: {...process.env, PORT: String(port), DATA_DIR: dir}, stdio: ['ignore', 'pipe', 'pipe']});
  const call = async (route, body) => {const r = await fetch(base + route, body ? {method: 'POST', headers: {'Content-Type': 'application/json', Origin: base}, body: JSON.stringify(body)} : undefined); return {status: r.status, value: await r.json()};};
  try {
    await new Promise((res, rej) => {child.once('error', rej); child.stdout.once('data', res);});
    for (const char of ['代', '汔']) {const g = await call('/api/generate', {char}); assert.notEqual(g.value.status, 'failed', g.value.error);}
    const dai = (await call('/api/character?char=' + encodeURIComponent('代'))).value;
    assert.deepEqual(dai.previous, {decision: 'needs_review', reason: '历史复判：第 3 笔竖带进了横', rejudged: true, revision: 'older-revision', updated_at: '2026-11-27T00:00:00.000Z'});
    assert.equal(dai.rejudged, true);
    assert.equal(dai.review, 'needs_review', '历史退回仍展示，与候选版本无关');
    const qi = (await call('/api/character?char=' + encodeURIComponent('汔'))).value;
    assert.equal(qi.previous.rejudged, false); assert.equal(qi.previous.reason, '第 2 笔竖太斜');
    // 直接按 n（留空）：只记「未描述」，旧机器文案不会被写成人工意见。
    const blank = await call('/api/review', {char: '代', revision: dai.candidate.revision, decision: 'needs_review', confirmed: true, reason: '未描述'});
    assert.equal(blank.status, 200, JSON.stringify(blank.value).slice(0, 200));
    const afterDai = readReview(dir, '代');
    assert.equal(afterDai.reason, '未描述'); assert.equal(afterDai.revision, dai.candidate.revision); assert.equal(afterDai.rejudged, undefined);
    assert.equal(afterDai.confirmed, true);
    // 切到 汔 写具体意见：按原文保存到当前候选；代 的记录不变（无串写）。
    const text = await call('/api/review', {char: '汔', revision: qi.candidate.revision, decision: 'needs_review', confirmed: true, reason: submissionReason('  第 1 笔横折折钩的钩尖带进了横 ', 'needs_review')});
    assert.equal(text.status, 200, JSON.stringify(text.value).slice(0, 200));
    const afterQi = readReview(dir, '汔');
    assert.equal(afterQi.reason, '第 1 笔横折折钩的钩尖带进了横'); assert.equal(afterQi.revision, qi.candidate.revision);
    assert.deepEqual(readReview(dir, '代'), afterDai);
    // 旧记录仍可读：页面加载时作为历史只读给出，并标明是人工意见。
    const again = (await call('/api/character?char=' + encodeURIComponent('汔'))).value;
    assert.equal(describePrevious(again.previous), '上次人工退回：第 1 笔横折折钩的钩尖带进了横');
    // 空字符串不是合法意见（服务端仍要求非空 reason），页面经 submissionReason 落「未描述」。
    assert.equal((await call('/api/review', {char: '汔', revision: qi.candidate.revision, decision: 'needs_review', confirmed: true, reason: ''})).status, 400);
  } finally {child.kill(); fs.rmSync(dir, {recursive: true, force: true});}
});
