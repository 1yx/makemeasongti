// 逐笔报告中线覆盖不足（OpenSpec detect-undercovered-stroke-medians）：
// 回读 尴、象、警 的已知错版要报出第 13、6、17 笔及测量依据（中线长、区域长边、同尺度参考笔长）并进可疑笔；高置信缺段阻断自动通过；
// 自然短笔（小口小日的竖、短横、点）保持原判定；缺参考时给证据不足。新候选与历史复判共用 judgeAcceptance。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import {judgeAcceptance, BLOCKING} from '../lib/bridges/acceptance-judgment.mjs';
import {undercoveredMedianChecks, strokeCoverage} from '../lib/bridges/stroke-geometry.mjs';

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/undercovered-medians.json', import.meta.url), 'utf8'));
const cleanGeometry = n => ({missing_px: 0, overflow_px: 0, ink_px: 100000, median_uncovered_px: 0, empty_strokes: [], fragmented_strokes: [], strokes: Array.from({length: n}, () => ({median_points_outside: 0}))});
const judge = (f, {reference = f.reference, guide = null} = {}) => judgeAcceptance({char: f.char, glyph: f.glyph, sequence: f.sequence, geometry: cleanGeometry(f.sequence.length), reasons: [], log: [], reference, guide, revision: f.revision, uncovered: 0});
// 一块小区域上的短线：区域与参考笔同样小，是天然短笔。
const naturalDot = () => {
  const f = fixture['象'];
  const glyph = {strokes: [...f.glyph.strokes.slice(0, 6), 'M 480 780 L 515 780 L 515 815 L 480 815 L 480 780 Z'], medians: [...f.glyph.medians.slice(0, 6), [[484, 811], [511, 784]]]};
  const reference = [...f.reference.slice(0, 6), [[480, 812], [512, 780]]];
  return {...f, glyph, reference, sequence: [...f.sequence.slice(0, 6), ['点']]};
};

test('回读 尴、象、警 的已知错版：报出第 13、6、17 笔及测量依据，进入可疑笔；高置信缺段阻断', () => {
  const expected = {尴: [13, 'medium'], 象: [6, 'high'], 警: [17, 'high']};
  for (const [char, [stroke, confidence]] of Object.entries(expected)) {
    const f = {...fixture[char], char};
    const j = judge(f);
    const hit = j.stroke_checks.find(h => h.stroke === stroke && h.rule === '中线覆盖不足');
    assert.ok(hit, `${char} 第 ${stroke} 笔应报中线覆盖不足`);
    assert.equal(hit.confidence, confidence, `${char} 第 ${stroke} 笔的置信档`);
    assert.ok(/中线长 \d+/.test(hit.detail) && /参考笔长 \d+/.test(hit.detail), `${char} 第 ${stroke} 笔要带测量依据：${hit.detail}`);
    assert.ok(j.suspect_strokes.includes(stroke), `${char} 第 ${stroke} 笔进入可疑笔`);
    assert.equal(j.blocking.includes('median_undercovered'), confidence === 'high', `${char} 阻断与否随置信档`);
    assert.notEqual(j.verdict, 'machine_pass');
  }
  assert.equal(judge({...fixture['尴'], char: '尴'}).stroke_checks.find(h => h.stroke === 13).detail, '区域长边 82 为参考笔长 509 的 16%，中线长 76');
  assert.ok(BLOCKING.includes('median_undercovered'));
});

test('测量：中线长、区域长边、同尺度参考笔长逐笔给出；区域解析不了或中线不足两点时为空', () => {
  const f = fixture['警'];
  const rows = strokeCoverage(f.glyph, f.sequence, f.reference);
  assert.equal(rows.length, 19);
  assert.equal(rows[16].stroke, 17); assert.equal(rows[16].feature, '竖');
  assert.ok(Math.abs(rows[16].length - 10) < 1 && Math.abs(rows[16].region - 23) < 1 && Math.abs(rows[16].reference - 199) < 1, JSON.stringify(rows[16]));
  assert.equal(strokeCoverage({strokes: [], medians: []}, [], null), null);
  assert.equal(strokeCoverage({strokes: ['M 0 0 L 1 0'], medians: [[[0, 0]]]}, [['点']], null), null, '中线不足两点不量');
  assert.deepEqual(undercoveredMedianChecks({strokes: [], medians: []}, [], null), []);
  // 缺参考时参考笔长为 null，只剩区域长边的判定。
  const noRef = strokeCoverage(f.glyph, f.sequence, null);
  assert.equal(noRef[16].reference, null);
});

test('自然短笔保持原判定：小口的竖（中线铺满自己那块小区域）与区域同样小的点不命中', () => {
  // 合成：竖的中线长 28、区域长边 41、参考笔长 170——与已验收的 亨 第 3 笔同形，只按参考档进可疑，不阻断。
  const f = fixture['象'];
  const glyph = {strokes: [...f.glyph.strokes.slice(0, 6), 'M 300 700 L 318 700 L 318 741 L 300 741 L 300 700 Z'], medians: [...f.glyph.medians.slice(0, 6), [[309, 739], [309, 711]]]};
  const reference = [...f.reference.slice(0, 6), [[310, 740], [310, 570]]];
  const hits = undercoveredMedianChecks(glyph, f.sequence, reference);
  const own = hits.filter(h => h.stroke === 7);
  assert.ok(own.length === 1 && own[0].confidence === 'medium', JSON.stringify(own));
  // 天然小点：区域与参考笔同样小，三档都不命中，也不进逐笔检查（象 第 6 笔仍照常阻断，与本例无关）。
  const dot = naturalDot();
  assert.deepEqual(undercoveredMedianChecks(dot.glyph, dot.sequence, dot.reference).filter(h => h.stroke === 7), []);
  const j = judge(dot);
  assert.equal(j.stroke_checks.some(h => h.stroke === 7 && h.rule === '中线覆盖不足'), false);
  assert.equal(j.suspect_strokes.includes(7), false);
});

test('缺参考：区域只剩小块时给出证据不足（missing_evidence 记 reference_or_guide），不阻断', () => {
  const f = {...fixture['象'], char: '象'};
  const hits = undercoveredMedianChecks(f.glyph, f.sequence, null);
  const hit = hits.find(h => h.stroke === 6);
  assert.ok(hit && hit.confidence === 'insufficient', JSON.stringify(hits));
  const j = judge(f, {reference: null});
  assert.ok(j.missing_evidence.includes('reference_or_guide'));
  assert.equal(j.blocking.includes('median_undercovered'), false);
  assert.equal(j.stroke_checks.some(h => h.rule === '中线覆盖不足' && h.confidence === 'insufficient'), false, '证据不足不进逐笔检查，只进缺测项');
});
