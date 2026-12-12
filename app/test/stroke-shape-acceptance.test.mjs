// 名形强判据进验收的逐笔检查（OpenSpec automatic-stroke-acceptance，2026-12-13 抽审发现）：折笔没有转折、钩笔没有钩、横竖的走向与笔名相反、
// 横竖撇拐了大弯——人工确认过的字里结构小类剩下的问题全是这一类（即 1 横折只剩竖、办 2 撇带着横、中 3 横带着竖），原先只有离线读字能看见。
// 命中进 stroke_checks 与可疑笔，判定要求复看；不新增阻断原因码。按人工确认过的字核过的例外不查：竖钩的小钩、巛 的撇点、短撇短捺的走向、提的入笔尾巴。
import test from 'node:test';
import assert from 'node:assert/strict';
import {medianShapeChecks} from '../lib/bridges/stroke-geometry.mjs';
import {judgeAcceptance} from '../lib/bridges/acceptance-judgment.mjs';
import {outlineMedianForStroke} from '../lib/bridges/outline-median.mjs';
import fs from 'node:fs';
import path from 'node:path';

const root = new URL('../../', import.meta.url).pathname;
const L = (a, b) => [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b];
const H = (y, x0, x1) => L([x0, y], [x1, y]);

test('合成的中线：折笔没有转折、钩笔没有钩、横竖斜得与笔名相反、横竖撇拐大弯都进逐笔检查；例外不查', () => {
  const sequence = [['横折'], ['横折钩'], ['横钩'], ['竖钩'], ['撇点'], ['横'], ['竖'], ['撇'], ['提'], ['捺'], ['点'], ['横折'], ['横']];
  const glyph = {medians: [
    H(500, 100, 400),                                   // 1 横折：一条直线，没有转折
    L([100, 500], [400, 200]),                          // 2 横折钩：没有钩
    H(500, 100, 400),                                   // 3 横钩：没有钩
    L([200, 600], [200, 100]),                          // 4 竖钩：没有钩——竖钩不查
    L([300, 700], [250, 620], [320, 600]),              // 5 撇点：转折浅——不查
    L([100, 500], [300, 150]),                          // 6 横：斜向
    L([200, 600], [400, 500]),                          // 7 竖：斜向
    H(500, 100, 400),                                   // 8 撇：横向——撇不查走向
    L([100, 200], [200, 210], [260, 600]),              // 9 提：尾巴处拐大弯——不查
    L([100, 500], [300, 400], [380, 300]),              // 10 捺：带弯——不查
    H(500, 100, 400),                                   // 11 点：横向——不查
    [ [100, 500], [300, 500], [310, 480], [310, 200] ], // 12 横折：有转折
    [ [100, 500], [300, 500], [310, 480], [310, 200] ], // 13 横：拐大弯
  ]};
  const hits = medianShapeChecks(glyph, sequence).map(h => `${h.stroke}${h.rule}`);
  // 横画倾斜是原有的检查（只管横、竖、竖钩）；新加的四条：1 横折没有转折、2 横折钩与 3 横钩没有钩、6 横斜得与笔名相反、13 横拐了大弯；例外（4 竖钩、5 撇点、8 撇、9 提、10 捺、11 点）都不报
  assert.deepEqual(hits.sort(), ['13名形矛盾', '13横画倾斜', '13直笔带折', '1折笔无转折', '2钩缺失', '3钩缺失', '6名形矛盾', '6横画倾斜'].sort());
});

test('判定：命中的笔进逐笔检查与可疑笔，判定要求复看；不新增阻断原因码', () => {
  const sequence = [['横'], ['横折'], ['竖']];
  const glyph = {strokes: ['M0 0', 'M0 0', 'M0 0'], medians: [H(500, 100, 400), H(300, 100, 400), L([200, 700], [200, 100])]};
  const geometry = {missing_px: 0, overflow_px: 0, empty_strokes: [], fragmented_strokes: [], strokes: [{}, {}, {}]};
  const log = [{cls: 'info', message: 'ok'}];
  const reference = [H(500, 100, 400), [[100, 300], [400, 300], [400, 100]], L([200, 700], [200, 100])];
  const verdict = judgeAcceptance({char: '合', glyph, sequence, geometry, reasons: [], log, reference});
  assert.ok(verdict.stroke_checks.some(c => c.stroke === 2 && c.rule === '折笔无转折'), JSON.stringify(verdict.stroke_checks));
  assert.ok(verdict.suspect_strokes.includes(2));
  assert.equal(verdict.verdict, 'needs_review');
  assert.ok(!verdict.blocking.some(r => /折笔无转折|钩缺失|名形矛盾|直笔带折/.test(r)), '只是可疑笔，不是阻断原因码');
});

test('真实的字：即 1 横折只剩竖（人工确认通过的字）命中折笔无转折；用户的标准 穆 11 竖钩（一条竖到脚）不命中', () => {
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json'), 'utf8')).characters;
  const measured = (char, k) => { const g = JSON.parse(fs.readFileSync(path.join(root, 'data/reviewed', char + '.json'), 'utf8')); const name = catalog[char].sequence[k - 1][0]; const m = outlineMedianForStroke(g.strokes[k - 1], name, g.medians[k - 1]); return {name, line: m.line}; };
  const ji = measured('即', 1);
  assert.deepEqual(medianShapeChecks({medians: [ji.line]}, [[ji.name]]).map(h => h.rule), ['折笔无转折']);
  const mu = measured('穆', 11);
  assert.deepEqual(medianShapeChecks({medians: [mu.line]}, [[mu.name]]).filter(h => h.rule === '钩缺失'), []);
});
