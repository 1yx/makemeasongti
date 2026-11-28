// AI 预审汇总表与校准：排序 fail → unsure → pass，过期与未审单列；校准比例未记录或超阈值时 pass 只标「未展示」。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../server/context.mjs';
import {prescreenFromStrokes, summarize, orderSummary, summaryLabel, calibration, passDisplayable} from '../../scripts/candidate-inspection/ai-screen.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-summary-'));
const ctx = createContext(root, dir);
const source = JSON.parse(fs.readFileSync(path.join(root, 'data/auto', '90a3.json'), 'utf8'));

// 四类记录：fail／unsure／pass／过期（revision 不匹配），外加未审。
const strokes = verdicts => verdicts.map((v, i) => ({stroke: i + 1, verdict: v, ...(v === 'wrong' ? {issue: '测试错笔'} : {})}));
const candidateOf = rev => ({...source, revision: rev});
const reviewOf = (c, verdicts) => ({decision: 'needs_review', confirmed: true, reason: '人工退回', revision: c.revision, glyph_sha256: ctx.hash(JSON.stringify(c.glyph)), ai_prescreen: prescreenFromStrokes(c, strokes(verdicts))});
const chars = {
  fail: {candidate: candidateOf('a1'), review: reviewOf(candidateOf('a1'), ['wrong', 'ok', 'ok', 'ok', 'ok', 'ok'])},
  unsure: {candidate: candidateOf('b2'), review: reviewOf(candidateOf('b2'), ['ok', 'unsure', 'ok', 'ok', 'ok', 'ok'])},
  pass: {candidate: candidateOf('c3'), review: reviewOf(candidateOf('c3'), ['ok', 'ok', 'ok', 'ok', 'ok', 'ok'])},
  stale: {candidate: candidateOf('d4'), review: reviewOf(candidateOf('d400'), ['ok', 'ok', 'ok', 'ok', 'ok', 'ok'])},
  none: {candidate: candidateOf('e5'), review: {decision: 'pending'}},
};
const lookup = char => chars[char];

test('排序：fail → unsure → pass，过期与未审排在后面并带原因', () => {
  const rows = ['none', 'stale', 'pass', 'unsure', 'fail'].map(char => ({char, ...summarize(lookup(char).candidate, lookup(char).review)}));
  const ordered = orderSummary(rows).map(r => r.char);
  assert.deepEqual(ordered.slice(0, 3), ['fail', 'unsure', 'pass']);
  assert.deepEqual(new Set(ordered.slice(3)), new Set(['stale', 'none']));
  const byChar = Object.fromEntries(rows.map(r => [r.char, r]));
  assert.equal(byChar.fail.ai, 'fail');
  assert.deepEqual(byChar.fail.wrong, ['1' + source.sequence[0][0] + '：测试错笔']);
  assert.equal(byChar.unsure.ai, 'unsure');
  assert.equal(byChar.pass.ai, 'pass');
  assert.equal(byChar.stale.ai, '过期');
  assert.equal(byChar.none.ai, '未审');
  assert.equal(byChar.none.machine, 'machine_pass');
});

test('标注：pass 可展示时原样，不可展示时标明未校准或校准未达标', () => {
  assert.equal(summaryLabel('pass', true, 0.1), 'pass');
  assert.equal(summaryLabel('pass', false, null), 'pass（未展示：未校准）');
  assert.equal(summaryLabel('pass', false, 0.3), 'pass（未展示：校准未达标）');
  assert.equal(summaryLabel('fail', false, 0.3), 'fail');
  assert.equal(passDisplayable(0.2, 0.2), true);
  assert.equal(passDisplayable(0.21, 0.2), false);
  assert.equal(passDisplayable(null, 0.2), false);
});

test('校准：人工退回过的字里 AI 判 pass 的比例；没审过时为空', () => {
  const reviews = ['fail', 'pass', 'none'].map(char => ({char, decision: 'needs_review'}));
  const cal = calibration(reviews, lookup);
  assert.deepEqual({set: cal.set, reviewed: cal.reviewed, pass: cal.pass, ratio: cal.ratio, passed: cal.passed}, {set: 3, reviewed: 2, pass: 1, ratio: 0.5, passed: ['pass']});
  const empty = calibration([{char: 'none', decision: 'needs_review'}], lookup);
  assert.equal(empty.reviewed, 0);
  assert.equal(empty.ratio, null);
  const none = calibration([{char: 'pass', decision: 'reviewed_pass'}], lookup);
  assert.equal(none.set, 0, '人工验收过的字不在校准集里');
});
