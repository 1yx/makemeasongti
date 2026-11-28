// AI 预审汇总表与校准：排序 fail → unsure → pass，过期与未审单列并注明原因；校准是「人对当前这张图的 y／n × AI 对同一张图的判定」四格表，
// 门看准确率（AI pass 里人按 y 的比例）与最小样本；未校准、样本不够或准确率不达标时 pass 只标「未展示」。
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

// 四格表夹具：人的判断（reviewed_pass＝y，人工 needs_review＝n）× AI 判定，都在同一张图上；另有不进表的与对不上的。
const human = (c, decision, extra = {}) => ({decision, confirmed: true, reason: '人工', revision: c.revision, glyph_sha256: ctx.hash(JSON.stringify(c.glyph)), product_sha256: productSha256(c), ...extra});
const withAi = (review, verdicts) => ({...review, ai_prescreen: prescreenFromStrokes(source, strokes(verdicts))});
const wrong = ['wrong', 'ok', 'ok', 'ok', 'ok', 'ok'], unsure = ['unsure', 'ok', 'ok', 'ok', 'ok', 'ok'];
const matrix = {
  tp: {candidate: source, review: withAi(human(source, 'reviewed_pass'), ok6)},
  fp: {candidate: source, review: withAi(human(source, 'needs_review'), ok6)},
  fn: {candidate: source, review: withAi(human(source, 'reviewed_pass'), wrong)},
  tn: {candidate: source, review: withAi(human(source, 'needs_review'), wrong)},
  unsureY: {candidate: source, review: withAi(human(source, 'reviewed_pass'), unsure)},
  machine: {candidate: source, review: withAi(human(source, 'needs_review', {rejudged: {criterion: '测试'}}), ok6)},
  auto: {candidate: source, review: withAi(human(source, 'automatic_pass', {confirmed: false}), ok6)},   // 未经确认的自动落盘
  autoY: {candidate: source, review: withAi(human(source, 'automatic_pass'), ok6)},                        // 对自动落盘按了确认＝人 y
  stale: {candidate: {...source, revision: 'd4', bridges: source.bridges.slice(0, -1)}, review: withAi(human(source, 'needs_review'), ok6)},   // 当前候选少一刀：人当时判的是另一张图
  legacy: {candidate: source, review: legacy(withAi(human({...source, revision: 'e700'}, 'needs_review'), ok6))},   // 没有产物指纹的旧记录，中线未变
  noAi: {candidate: source, review: human(source, 'needs_review')},
  noAiY: {candidate: source, review: human(source, 'reviewed_pass')},
};
const names = Object.keys(matrix);
const lookupMatrix = char => matrix[char];

test('校准：人对当前图的 y／n × AI 对同一张图的判定；只有人的判断、且图对得上的才进表', () => {
  const cal = calibration(names.map(char => ({char, decision: matrix[char].review.decision})), lookupMatrix);
  assert.deepEqual({judged: cal.judged, tp: cal.tp, fp: cal.fp, fn: cal.fn, tn: cal.tn}, {judged: 8, tp: 2, fp: 1, fn: 2, tn: 1}, '机器复判、未确认的自动落盘不进表；确认过的算人 y；unsure 算没放行');
  assert.equal(cal.labelled_pass, 3);
  assert.equal(cal.rejected, 2);
  assert.equal(cal.precision, 2 / 3, '准确率＝AI pass 里人按 y 的比例');
  assert.equal(cal.miss, 0.5, '漏检率＝人按 n 的字里 AI 放过的比例');
  assert.deepEqual(cal.outcome, {fail: {y: 1, n: 1}, unsure: {y: 1, n: 0}});
  assert.deepEqual(cal.unreviewed, {y: 1, n: 1}, '人有判断而 AI 没有效记录');
  assert.equal(cal.stale, 1, '人的判断对着另一张图（切法变了）');
  assert.deepEqual(cal.glyph_same, ['legacy'], '旧记录只有中线指纹、中线未变：留给人确认');
  assert.deepEqual(cal.true_pass, ['tp', 'autoY']);
  assert.deepEqual(cal.false_pass, ['fp']);
  const line = calibrationLine(cal);
  assert.match(line, /判断 8 条｜AI pass：人 y 2、人 n 1；AI fail／unsure：人 y 2、人 n 1｜准确率 2／3＝0\.667.*样本最少 20.*不展示.*漏检率 0\.500.*放过的坏字：fp/);
  const empty = calibration([], lookupMatrix);
  assert.equal(empty.precision, null);
  assert.equal(empty.miss, null);
  assert.match(calibrationLine(empty), /判断 0 条.*准确率 0／0＝-.*不展示/);
});

test('门：AI pass 且人有判断的样本够数、准确率不低于下限才展示', () => {
  assert.equal(passDisplayable(0.8, 20), true, '默认：下限 0.8、最少 20');
  assert.equal(passDisplayable(0.79, 20), false);
  assert.equal(passDisplayable(1, 19), false, '样本不够');
  assert.equal(passDisplayable(null, 0), false);
  assert.equal(passDisplayable(0.9, 2, 0.8, 2), true, '下限与最小样本可配置');
  const cal = calibration(names.map(char => ({char, decision: matrix[char].review.decision})), lookupMatrix);
  assert.equal(summaryLabel('pass', true, cal), 'pass');
  assert.equal(summaryLabel('pass', false, cal), 'pass（未展示：样本 3 ＜ 20）');
  assert.equal(summaryLabel('pass', false, {precision: null, labelled_pass: 0}), 'pass（未展示：未校准）');
  assert.equal(summaryLabel('pass', false, {precision: 2 / 3, labelled_pass: 30}), 'pass（未展示：准确率 0.667 ＜ 0.8）');
  assert.equal(summaryLabel('fail', false, cal), 'fail');
});
