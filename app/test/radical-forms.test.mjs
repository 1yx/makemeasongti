// 部首写法的定位规则 scripts/candidate-inspection/radical-forms.mjs（分组脚本 tier1-radical-forms.mjs 与站点清单导出共用）：
//  ① 同一部首号下的写法按部件字分开：扌／手、忄／心、火／灬
//  ② 私用区的位置变体照用目录里的部件 id：⻊ 是 U+E0C6
//  ③ 同一种写法对应几个部件 id 时标签相同：月底位的肉形 U+E0D2 归「月」
//  ④ 部首本字是 self；部首藏在下一层（林 里的 木）是 nested
//  ⑤ 定位不到返回空（id 为 null）
//  ⑥ kRSUnicode 的值与部首键：第一个值，不带撇号是号、带撇号是「号-0」
//  ⑦⑧⑨⑩ 单一种写法的键认变体部件（design D5）：阝 的两个号、雷／玩／房／靖、多种写法的键不补、部首字
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {RadicalForms, tablesFromSlice, parseRSUnicode, keyOf, labelOf, unifiedOfNumber} from '../../scripts/candidate-inspection/radical-forms.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = p => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const catalog = read('data/catalog.json');
const tables = tablesFromSlice(catalog);
const forms = new RadicalForms(catalog, tables);
// 只取定位结果里说明问题的四个量，便于整对象比较。
const at = (ch, r) => { const {id, label, pos, depth} = forms.locate(ch, r); return {id, label, pos, depth}; };
const u = n => String.fromCodePoint(n);

test('⑥ kRSUnicode 的第一个值：号、撇号、余笔数；部首键带撇号是「号-0」', () => {
  assert.deepEqual(parseRSUnicode("120'.3"), {r: 120, mark: "'", rest: 3});
  assert.deepEqual(parseRSUnicode('96.4'), {r: 96, mark: '', rest: 4});
  assert.deepEqual(parseRSUnicode('1.3 7.2'), {r: 1, mark: '', rest: 3});
  assert.equal(parseRSUnicode('x'), null);
  assert.equal(keyOf(120, "'"), '120-0');
  assert.equal(keyOf(120, ''), '120');
  assert.equal(tables.keys.get('红'), '120-0');
  assert.equal(tables.keys.get('素'), '120');
  assert.equal(tables.keys.get('衔'), '144');
  assert.equal(tables.unifiedOf.get(120), '糸');
  assert.equal(unifiedOfNumber(40), '宀');
  assert.equal(Object.keys(catalog.characters).length, tables.radicalOf.size, '目录里每个字都有 kRSUnicode');
});

test('① 同一部首号下的写法按部件字分开：扌／手、忄／心、火／灬', () => {
  assert.deepEqual([tables.radicalOf.get('扎'), tables.radicalOf.get('掌')], [64, 64]);
  assert.deepEqual(at('扎', 64), {id: '扌', label: '扌', pos: '⿰0', depth: 1});
  assert.deepEqual(at('掌', 64), {id: '手', label: '手', pos: '⿱1', depth: 1});
  assert.deepEqual([tables.radicalOf.get('悄'), tables.radicalOf.get('想')], [61, 61]);
  assert.deepEqual(at('悄', 61), {id: '忄', label: '忄', pos: '⿰0', depth: 1});
  assert.deepEqual(at('想', 61), {id: '心', label: '心', pos: '⿱1', depth: 1});
  assert.deepEqual([tables.radicalOf.get('灯'), tables.radicalOf.get('煮')], [86, 86]);
  assert.deepEqual(at('灯', 86), {id: '火', label: '火', pos: '⿰0', depth: 1});
  assert.deepEqual(at('煮', 86), {id: '灬', label: '灬', pos: '⿱1', depth: 1});
});

test('② 私用区的位置变体照用目录里的部件 id：⻊ 是 U+E0C6', () => {
  assert.deepEqual(catalog.models['跟'].glyph.operandList, [u(0xE0C6), '艮']);
  assert.deepEqual(at('跟', 157), {id: u(0xE0C6), label: '⻊', pos: '⿰0', depth: 1});
  assert.equal(labelOf(u(0xE09E)), '⺮');
});

test('③ 月底的肉形 U+E0D2 与 月 是同一个写法「月」', () => {
  assert.deepEqual(catalog.models['肯'].glyph.operandList, ['止', u(0xE0D2)]);
  assert.deepEqual(at('肯', 130), {id: u(0xE0D2), label: '月', pos: '⿱1', depth: 1});
  assert.deepEqual(at('脸', 130), {id: '月', label: '月', pos: '⿰0', depth: 1});
  assert.equal(forms.locate('肯', 130).label, forms.locate('脸', 130).label);
});

test('④ 部首本字是 self；部首藏在下一层（林 里的 木）是 nested，带同层同写法的路径', () => {
  assert.deepEqual(at('口', 30), {id: '口', label: '口', pos: 'self', depth: 0});
  assert.deepEqual(at('木', 75), {id: '木', label: '木', pos: 'self', depth: 0});
  assert.deepEqual(catalog.models['梦'].glyph.operandList, ['林', '夕']);
  assert.deepEqual(at('梦', 75), {id: '木', label: '木', pos: 'nested', depth: 2});
  // 路径从根的操作数数起：梦 是 ⿱林夕，林 里的两个木是 [0, 0]、[0, 1]；弱 的两个弓同在第二层，两条路径都给
  assert.deepEqual(forms.locate('梦', 75).paths, [[0, 0], [0, 1]]);
  assert.deepEqual(catalog.models['弱'].glyph.operandList, [u(0xE85F), u(0xE85F)]);
  assert.deepEqual(pick(forms.locate('弱', 57), 'id', 'pos', 'depth', 'paths'), {id: '弓', pos: 'nested', depth: 2, paths: [[0, 0], [1, 0]]});
  // 本字、顶层、定位不到的不带路径（顶层的部件本来就在 parts 里）
  for (const [ch, r] of [['口', 30], ['扎', 64], ['梦', 36], ['慕', 61]]) assert.deepEqual(forms.locate(ch, r).paths, [], ch);
});

test('⑤ 定位不到返回空：慕 归心部，部件树里只有底下一个不认识的小心部件，既不是 忄 也不是 心', () => {
  assert.equal(tables.radicalOf.get('慕'), 61);
  const bottom = catalog.models['慕'].glyph.operandList[1];
  assert.ok(!['忄', '心'].includes(bottom));
  assert.deepEqual(at('慕', 61), {id: null, label: null, pos: 'fallback', depth: -1});
});

// 按键取目录里的全部字，整组定位；只取说明问题的量。
const charsOf = key => [...tables.keys].filter(([, k]) => k === key).map(([ch]) => ch);
// → {single, canonical: 这一种写法的标签, ...字的定位结果}
const classified = (key, ch) => { const {single, label, results} = forms.classify(charsOf(key), Number(key)); return {single, canonical: label, ...results.get(ch)}; };
const pick = (x, ...fields) => Object.fromEntries(fields.map(f => [f, x[f]]));

test('⑦ 阝 的两个号：康熙 163 是 邑（邓，⿰ 的右边）、170 是 阜（队，左边）', () => {
  assert.deepEqual([tables.keys.get('邓'), tables.keys.get('队')], ['163', '170']);
  assert.deepEqual(at('邓', 163), {id: '阝', label: '阝', pos: '⿰1', depth: 1});
  assert.deepEqual(at('队', 170), {id: '阝', label: '阝', pos: '⿰0', depth: 1});
  assert.equal(forms.isRadicalForm('阝', 170, '⿰', 1), false);
  assert.equal(forms.isRadicalForm('阝', 163, '⿰', 0), false);
});

test('⑧ 单一种写法的键认出变体部件：雷（雨字头）、玩（王 对 玉）；部首字的通行写法（房 的 户、靖 的 青）严格规则就认得', () => {
  const variant = (key, ch, ids, pos) => assert.deepEqual(pick(classified(key, ch), 'single', 'canonical', 'id', 'ids', 'pos', 'depth', 'variant'), {single: true, canonical: labelOf(tables.unifiedOf.get(Number(key))), id: ids[0], ids, pos, depth: 1, variant: true});
  assert.deepEqual(catalog.models['雷'].glyph.operandList, [u(0xE0D0), '田']);
  variant('173', '雷', [u(0xE0D0)], '⿱0');
  variant('96', '玩', ['王'], '⿰0');
  assert.deepEqual(pick(classified('63', '房'), 'single', 'canonical', 'id', 'pos', 'depth'), {single: true, canonical: '户', id: '户', pos: '⿸0', depth: 1});
  assert.deepEqual(pick(classified('174', '靖'), 'single', 'canonical', 'id', 'pos', 'depth'), {single: true, canonical: '青', id: '青', pos: '⿰1', depth: 1});
  // 同一键里的部首字本身、严格规则认得出的字不受影响
  assert.deepEqual(pick(classified('173', '雨'), 'pos', 'variant'), {pos: 'self', variant: undefined});
  assert.deepEqual(pick(classified('173', '需'), 'id', 'pos'), {id: u(0xE0D0), pos: '⿱0'});
});

test('⑨ 多种写法的键不补变体：慕、才 仍定位不到；整字（未、本）不高亮也认不出', () => {
  assert.equal(classified('61', '慕').single, false);
  assert.equal(classified('61', '慕').id, null);
  assert.equal(classified('64', '才').id, null);
  for (const ch of ['未', '本']) { assert.deepEqual(catalog.models[ch].glyph.operandList ?? [], []); assert.deepEqual(pick(classified('75', ch), 'single', 'id'), {single: true, id: null}); }
});

test('⑩ 部首字：简体形式（车 对 車、贝 对 貝）与通行写法（青 对 靑、户 对 戶）是 self；康熙列的异体字（刁 对 刀、才 对 手、甩 对 用、考 对 老）不算', () => {
  for (const [ch, r] of [['口', 30], ['车', 159], ['贝', 154], ['青', 174], ['户', 63], ['川', 47]]) assert.ok(forms.isRadicalChar(ch, r), ch);
  for (const [ch, r] of [['刁', 18], ['才', 64], ['甩', 101], ['考', 125], ['甲', 102], ['车', 158]]) assert.ok(!forms.isRadicalChar(ch, r), ch);
  assert.deepEqual(at('车', 159), {id: '车', label: '车', pos: 'self', depth: 0});
});
