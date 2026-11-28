// AI 预审汇总表与校准：排序 fail → unsure → pass，过期与未审单列并注明原因；校准只计说的还是当前候选的人工退回（同候选或图未变）；
// 比例未记录或超阈值时 pass 只标「未展示」。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../server/context.mjs';
import {productSha256} from '../lib/ai-prescreen.mjs';
import {prescreenFromStrokes, summarize, orderSummary, summaryLabel, calibration, calibrationLine, passDisplayable} from '../../scripts/candidate-inspection/ai-screen.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-summary-'));
const ctx = createContext(root, dir);
const source = JSON.parse(fs.readFileSync(path.join(root, 'data/auto', '90a3.json'), 'utf8'));

const strokes = verdicts => verdicts.map((v, i) => ({stroke: i + 1, verdict: v, ...(v === 'wrong' ? {issue: '测试错笔'} : {})}));
const candidateOf = rev => ({...source, revision: rev});
const recut = c => ({...c, bridges: [...c.bridges, [[1, 1], [2, 2]]]});                       // 切法变了＝图变了
// 人工记录带产物指纹（/api/review 写入路径的格式）
const reviewOf = (c, verdicts) => ({decision: 'needs_review', confirmed: true, reason: '人工退回', revision: c.revision, glyph_sha256: ctx.hash(JSON.stringify(c.glyph)), product_sha256: productSha256(c), ai_prescreen: prescreenFromStrokes(c, strokes(verdicts))});
// 产物指纹出现之前的记录：人工记录与 AI 记录都没有 product_sha256
const legacy = ({product_sha256, ai_prescreen, ...rest}) => {const {product_sha256: _ignored, ...p} = ai_prescreen; return {...rest, ai_prescreen: p};};
const ok6 = ['ok', 'ok', 'ok', 'ok', 'ok', 'ok'];
// fail／unsure／pass 与当前候选一致；rebuilt＝候选重建过、图未变；stale＝图已变；legacy＝旧记录没有产物指纹、中线未变；none＝未审。
const chars = {
  fail: {candidate: candidateOf('a1'), review: {...reviewOf(candidateOf('a1'), ['wrong', 'ok', 'ok', 'ok', 'ok', 'ok']), rejudged: {criterion: '测试'}}},
  unsure: {candidate: candidateOf('b2'), review: reviewOf(candidateOf('b2'), ['ok', 'unsure', 'ok', 'ok', 'ok', 'ok'])},
  pass: {candidate: candidateOf('c3'), review: reviewOf(candidateOf('c3'), ok6)},
  rebuilt: {candidate: candidateOf('f6'), review: reviewOf(candidateOf('f600'), ok6)},
  stale: {candidate: candidateOf('d4'), review: reviewOf(recut(candidateOf('d400')), ok6)},
  legacy: {candidate: candidateOf('e7'), review: legacy(reviewOf(candidateOf('e700'), ok6))},
  none: {candidate: candidateOf('b9'), review: {decision: 'needs_review', confirmed: true, revision: 'b9', glyph_sha256: ctx.hash(JSON.stringify(source.glyph))}},
};
const lookup = char => chars[char];

test('排序：fail → unsure → pass，过期与未审排在后面并带原因；图未变的照常有效', () => {
  const rows = ['none', 'stale', 'rebuilt', 'pass', 'unsure', 'legacy', 'fail'].map(char => ({char, ...summarize(lookup(char).candidate, lookup(char).review)}));
  const ordered = orderSummary(rows).map(r => r.char);
  assert.deepEqual(ordered.slice(0, 4), ['fail', 'unsure', 'pass', 'rebuilt']);
  assert.deepEqual(new Set(ordered.slice(4)), new Set(['stale', 'legacy', 'none']));
  const byChar = Object.fromEntries(rows.map(r => [r.char, r]));
  assert.equal(byChar.fail.ai, 'fail');
  assert.deepEqual(byChar.fail.wrong, ['1' + source.sequence[0][0] + '：测试错笔']);
  assert.equal(byChar.fail.picture, '');
  assert.equal(byChar.unsure.ai, 'unsure');
  assert.equal(byChar.pass.ai, 'pass');
  assert.equal(byChar.rebuilt.ai, 'pass', '候选重建而图未变：记录仍有效');
  assert.equal(byChar.rebuilt.picture, '图未变');
  assert.equal(byChar.stale.ai, '过期');
  assert.equal(byChar.stale.picture, '图已变');
  assert.equal(byChar.legacy.ai, '过期', '没有产物指纹的旧记录：候选重建即过期');
  assert.equal(byChar.legacy.picture, '切分是否变过不明');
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

test('校准：人工退回里说的还是当前候选的字（同候选或图未变）才计；图已变不计，旧记录中线未变的单列', () => {
  const reviews = ['fail', 'pass', 'rebuilt', 'stale', 'legacy', 'none'].map(char => ({char, decision: 'needs_review'}));
  const cal = calibration(reviews, lookup);
  assert.deepEqual({set: cal.set, reviewed: cal.reviewed, pass: cal.pass, ratio: cal.ratio, passed: cal.passed}, {set: 4, reviewed: 3, pass: 2, ratio: 2 / 3, passed: ['pass', 'rebuilt']});
  assert.deepEqual(cal.same, {revision: 3, product: 1});
  assert.equal(cal.stale, 1, '图已变的退回不再说明眼前这张图');
  assert.deepEqual(cal.glyph_same, ['legacy'], '只有中线指纹、中线未变：留给人确认');
  assert.equal(cal.rejudged, 1);
  const line = calibrationLine(cal, 0.2, false);
  assert.match(line, /人工退回过 6 字.*当前候选的 4 字（同候选 3、图未变 1；机器复判 1）.*图已变 1、仅中线未变待确认 1：legacy.*比例 0\.667.*不展示/);
  const empty = calibration([{char: 'none', decision: 'needs_review'}], lookup);
  assert.equal(empty.reviewed, 0);
  assert.equal(empty.ratio, null);
  const none = calibration([{char: 'pass', decision: 'reviewed_pass'}], lookup);
  assert.equal(none.set, 0, '人工验收过的字不在校准集里');
  assert.match(calibrationLine(empty, 0.2, false), /比例 未校准/);
});
