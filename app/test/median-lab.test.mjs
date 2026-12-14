// 中线画板的服务端：/api/median-preview 取候选该笔的轮廓算参考层；/api/median-save 把画好的中线写到 data/hand-medians/<字>.json
// （按笔号排、重复保存覆盖、可删除），预览回报该字已保存的笔；只写人工标准，不碰候选与验收记录；非法的字、笔号、坐标被拒。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createMedianLab} from '../server/median-lab.mjs';
import {outlineMedianForStroke} from '../lib/bridges/outline-median.mjs';
import {trendFor} from '../lib/stroke-trends.mjs';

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

test('看过：写进同一份文件的 looked（笔号、笔名、时间、预载中线的走势签名），strokes 不变；预览回报看过状态与已看过的笔号', () => {
  const {lab, candidate, file} = fixture();
  const r = lab.look({char: '七', stroke: 1});
  assert.equal(r.ok, true);
  assert.equal(r.sig, null, '假轮廓是闭合的环，过不了门禁，预载的是产物中线：没有走势签名，记 null');
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(stored.schema, 'hand-median-v1');
  assert.deepEqual(stored.strokes, []);
  assert.equal(stored.looked.length, 1);
  assert.deepEqual([stored.looked[0].stroke, stored.looked[0].feature, stored.looked[0].sig], [1, '横', null]);
  assert.equal(stored.looked[0].at, r.at ?? stored.looked[0].at);
  assert.ok(Number.isFinite(Date.parse(stored.looked[0].at)));
  const d = lab.preview(new URLSearchParams('char=七&stroke=1'));
  assert.equal(d.saved, null);
  assert.deepEqual(d.savedStrokes, []);
  assert.deepEqual(d.looked, {at: stored.looked[0].at, sig: null});
  assert.deepEqual(d.lookedStrokes, [1]);
  assert.equal(d.prefill.length >= 2, true, '看过的笔仍预载自动中线');
  // 同一笔再看一次是覆盖时间；按笔号排
  lab.look({char: '七', stroke: 2});
  lab.look({char: '七', stroke: 1});
  const again = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(again.looked.map(l => l.stroke), [1, 2]);
  assert.equal(again.looked[1].feature, '竖弯钩');
  assert.equal(candidate.glyph.medians[0].length, 2, '候选不动');
  assert.throws(() => lab.look({char: '七', stroke: 9}), /笔号须在/);
});

test('看过的签名与走势索引是同一个算法：亨 第 6 笔横撇记下的签名，等于按当前规则现量的签名，也等于索引里它所在的类', () => {
  const product = JSON.parse(fs.readFileSync(path.join(root, 'data/reviewed/亨.json'), 'utf8'));
  const dataDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'median-lab-')), 'data');
  const lab = createMedianLab({catalog, candidates: {stored: c => (c === '亨' ? {glyph: {strokes: product.strokes, medians: product.medians}} : null)}, dataDir});
  const r = lab.look({char: '亨', stroke: 6});
  const measured = outlineMedianForStroke(product.strokes[5], '横撇', product.medians[5]);
  assert.equal(r.sig, trendFor(measured, '横撇').sig);
  assert.equal(typeof r.sig, 'string');
  const indexFile = path.join(root, 'data/stroke-trends/index.json');
  if (fs.existsSync(indexFile)) {
    const sigs = JSON.parse(fs.readFileSync(indexFile, 'utf8')).names['横撇'].sigs;
    assert.ok(Object.values(sigs).flat().find(([c, k]) => c === '亨' && k === 6)?.[2] === r.sig, '索引保留亨6逐笔的走势签名');
  }
});

test('取消看过：从 looked 去掉这一笔，文件里没有别的记录时连文件删掉', () => {
  const {lab, file} = fixture();
  assert.equal(lab.unlook({char: '七', stroke: 1}).removed, false);
  assert.equal(fs.existsSync(file), false, '没看过过的笔不建文件');
  lab.look({char: '七', stroke: 1});
  lab.look({char: '七', stroke: 2});
  assert.equal(lab.unlook({char: '七', stroke: 1}).removed, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).looked.map(l => l.stroke), [2]);
  assert.deepEqual(lab.preview(new URLSearchParams('char=七&stroke=1')).lookedStrokes, [2]);
  assert.equal(lab.preview(new URLSearchParams('char=七&stroke=1')).looked, null);
  lab.unlook({char: '七', stroke: 2});
  assert.equal(fs.existsSync(file), false);
});

test('保存优先：保存手画中线时去掉这一笔的看过；已保存的笔不记看过；删除保存不动别的看过记录', () => {
  const {lab, file} = fixture();
  lab.look({char: '七', stroke: 1});
  lab.look({char: '七', stroke: 2});
  lab.save(saveArgs(2, [[400, 120], [400, 520]]));
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(stored.strokes.map(s => s.stroke), [2]);
  assert.deepEqual(stored.looked.map(l => l.stroke), [1], '保存的那一笔不再留看过');
  assert.throws(() => lab.look({char: '七', stroke: 2}), /已保存手画中线/);
  const d = lab.preview(new URLSearchParams('char=七&stroke=2'));
  assert.deepEqual(d.savedStrokes, [2]);
  assert.deepEqual(d.lookedStrokes, [1]);
  assert.equal(d.looked, null);
  lab.remove({char: '七', stroke: 2});
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).looked.map(l => l.stroke), [1], '删除保存后看过的记录还在');
});

test('旧的保存文件没有 looked 也照读；strokes、looked 不是数组时当作空', () => {
  const {lab, file} = fixture();
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify({schema: 'hand-median-v1', char: '七', strokes: [{stroke: 1, feature: '横', points: [[100, 520], [700, 520]], saved_at: '2026-12-01T00:00:00.000Z'}]}));
  const d = lab.preview(new URLSearchParams('char=七&stroke=1'));
  assert.deepEqual(d.savedStrokes, [1]);
  assert.deepEqual(d.lookedStrokes, []);
  assert.equal(d.looked, null);
  fs.writeFileSync(file, JSON.stringify({schema: 'hand-median-v1', char: '七', strokes: '坏了', looked: '也坏了'}));
  const e = lab.preview(new URLSearchParams('char=七&stroke=1'));
  assert.deepEqual([e.savedStrokes, e.lookedStrokes], [[], []]);
  fs.writeFileSync(file, JSON.stringify({schema: '别的', char: '七', strokes: []}));
  assert.deepEqual(lab.preview(new URLSearchParams('char=七&stroke=1')).savedStrokes, []);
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

test('手画外缘：写进 outer_edges（多段折线、四舍五入到 0.1），与手画中线、看过记录互相独立；删除至全空才删文件', () => {
  const {lab, candidate, file} = fixture();
  lab.look({char: '七', stroke: 1});
  const r = lab.saveOuter({char: '七', stroke: 1, runs: [[[100.04, 500], [700, 500]], [[100, 540], [200, 540]]]});
  assert.equal(r.ok, true);
  assert.equal(r.runCount, 2);
  assert.equal(r.pointCount, 4);
  assert.equal(r.replaced, false);
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(stored.schema, 'hand-median-v1');
  assert.deepEqual(stored.strokes, []);
  assert.deepEqual(stored.looked.map(l => l.stroke), [1], '保存外缘不动看过记录');
  assert.equal(stored.outer_edges.length, 1);
  assert.deepEqual(stored.outer_edges[0].runs, [[[100, 500], [700, 500]], [[100, 540], [200, 540]]]);
  assert.equal(stored.outer_edges[0].feature, '横');
  const d = lab.preview(new URLSearchParams('char=七&stroke=1'));
  assert.deepEqual(d.savedOuter.runs, stored.outer_edges[0].runs);
  assert.deepEqual(d.outerStrokes, [1]);
  assert.deepEqual(d.lookedStrokes, [1]);
  // 再保存手画中线：outer_edges 保持不动
  lab.save(saveArgs(1, [[100, 520], [700, 520]]));
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).outer_edges.length, 1);
  // 删除中线后文件因为还有 outer_edges 而保留
  lab.remove({char: '七', stroke: 1});
  assert.equal(fs.existsSync(file), true);
  // 删除外缘后全空，文件删掉
  assert.equal(lab.removeOuter({char: '七', stroke: 1}).removed, true);
  assert.equal(fs.existsSync(file), false);
  assert.equal(lab.removeOuter({char: '七', stroke: 1}).removed, false);
  assert.deepEqual(candidate.glyph.medians, [[[100, 520], [700, 520]], [[400, 120], [400, 520]]], '候选原样不动');
  // 非法外缘被拒
  for (const runs of [[], [[1, 1]], [[[1, 1]]], [[[1, 1], [9999, 2]]]]) {
    assert.throws(() => lab.saveOuter({char: '七', stroke: 1, runs}));
  }
  assert.equal(fs.existsSync(file), false);
});
