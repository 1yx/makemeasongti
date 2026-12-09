// 中线画板的服务端：/api/median-preview 取候选该笔的轮廓算参考层；/api/median-save 把画好的中线写到 data/hand-medians/<字>.json
// （按笔号排、重复保存覆盖、可删除），预览回报该字已保存的笔；只写人工标准，不碰候选与验收记录；非法的字、笔号、坐标被拒。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createMedianLab} from '../server/median-lab.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const catalog = {characters: JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json'), 'utf8')).characters};

// 两条假轮廓：一条横带、一条竖带；候选对象在测试前后必须原样不动。
const bar = (x, y, w, h) => `M${x},${y} L${x + w},${y} L${x + w},${y + h} L${x},${y + h} Z`;
function fixture() {
  const dataDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'median-lab-')), 'data');
  const candidate = {glyph: {strokes: [bar(100, 500, 600, 40), bar(380, 120, 40, 400)], medians: [[[100, 520], [700, 520]], [[400, 120], [400, 520]]]}, median_source: 'outline-legs-v1', median_replaced: [1, 2]};
  const lab = createMedianLab({catalog, candidates: {stored: () => candidate}, dataDir});
  const file = path.join(dataDir, 'hand-medians', `${'七'}.json`);
  return {lab, candidate, file};
}
const saveArgs = (stroke, points) => ({char: '七', stroke, points});

test('预览：按字与笔号取候选该笔的轮廓，回报笔名、笔顺、预载中线与该字已保存的笔', () => {
  const {lab} = fixture();
  const d = lab.preview(new URLSearchParams('char=七&stroke=1'));
  assert.equal(d.feature, '横');
  assert.deepEqual(d.sequence, catalog.characters['七'].sequence.map(s => s[0]));
  assert.ok(d.prefill.length >= 2 && d.rings.length >= 1 && d.viewBox.length === 4);
  assert.equal(d.saved, null);
  assert.deepEqual(d.savedStrokes, []);
  assert.equal(lab.preview(new URLSearchParams('code=4e03&stroke=2')).stroke, 2);
});

test('保存：写到 data/hand-medians/<字>.json，按笔号排；同一笔再保存是覆盖；预览回报已保存的中线', () => {
  const {lab, candidate, file} = fixture();
  const first = lab.save(saveArgs(2, [[400.04, 120], [400, 300], [401, 520]]));
  assert.equal(first.file, path.join('data', 'hand-medians', '七.json'));
  assert.equal(first.replaced, false);
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(stored.schema, 'hand-median-v1');
  assert.equal(stored.char, '七');
  assert.deepEqual(stored.strokes.map(s => s.stroke), [2]);
  assert.deepEqual(stored.strokes[0].points, [[400, 120], [400, 300], [401, 520]]);
  assert.equal(stored.strokes[0].feature, '竖弯钩');
  assert.ok(Number.isFinite(Date.parse(stored.strokes[0].saved_at)));
  lab.save(saveArgs(1, [[100, 520], [700, 520]]));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).strokes.map(s => s.stroke), [1, 2]);
  const again = lab.save(saveArgs(2, [[400, 120], [400, 520]]));
  assert.equal(again.replaced, true);
  assert.equal(again.total, 2);
  const d = lab.preview(new URLSearchParams('char=七&stroke=2'));
  assert.deepEqual(d.saved.points, [[400, 120], [400, 520]]);
  assert.equal(d.saved.saved_at, JSON.parse(fs.readFileSync(file, 'utf8')).strokes[1].saved_at);
  assert.deepEqual(d.savedStrokes, [1, 2]);
  assert.equal(candidate.glyph.medians[1].length, 2);
  assert.deepEqual(candidate.glyph.medians, [[[100, 520], [700, 520]], [[400, 120], [400, 520]]]);
});

test('删除：只去掉该笔；没保存过的笔报告未删除', () => {
  const {lab} = fixture();
  assert.equal(lab.remove({char: '七', stroke: 1}).removed, false);
  lab.save(saveArgs(1, [[100, 520], [700, 520]]));
  lab.save(saveArgs(2, [[400, 120], [400, 520]]));
  assert.equal(lab.remove({char: '七', stroke: 1}).removed, true);
  assert.deepEqual(lab.preview(new URLSearchParams('char=七&stroke=1')).savedStrokes, [2]);
  assert.equal(lab.preview(new URLSearchParams('char=七&stroke=1')).saved, null);
});

test('拒绝：未知的字、超出笔数的笔号、少于两个点或不是数字对的坐标；被拒时什么都不写', () => {
  const {lab, file} = fixture();
  const bad = [
    [{char: ' 甲', stroke: 1, points: [[1, 1], [2, 2]]}, '未知字符'],
    [{char: '甲乙', stroke: 1, points: [[1, 1], [2, 2]]}, '未知字符'],
    [{char: '七', stroke: 0, points: [[1, 1], [2, 2]]}, '笔号须在 1–2 之间'],
    [{char: '七', stroke: 3, points: [[1, 1], [2, 2]]}, '笔号须在 1–2 之间'],
    [{char: '七', stroke: 1, points: [[1, 1]]}, '至少要两个点'],
    [saveArgs(1, [[1, 1], ['2', 2]]), '数字对'],
    [saveArgs(1, [[1, 1], [2, 2, 3]]), '数字对'],
    [saveArgs(1, [[1, 1], [9999, 2]]), '数字对'],
    [saveArgs(1, '[[1,1],[2,2]]'), '至少要两个点'],
  ];
  for (const [args, message] of bad) assert.throws(() => lab.save(args), {message: new RegExp(message)}, JSON.stringify(args));
  assert.equal(fs.existsSync(file), false);
  assert.throws(() => lab.remove({char: '七', stroke: 9}), /笔号须在/);
});
