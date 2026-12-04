// 包围部件的角部切分（OpenSpec recover-enclosure-corner-cuts）：
// 厂·广·尸·疒·户 的顶横与撇头连成一面时，默认生成按两个角端点补刀——横臂与撇身分开、撇拿角块，相邻框的横折保持完整；
// 厂 不再靠参考搜索凑笔数；咸 喊 碱 痪 的划分与人工草稿一致；压 庄 座 疾 病 的划分与已验收产物一致；横撇（又）不是角部候选。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import {generate} from '../lib/production-core.mjs';
import {extractGlyph, loadFonts} from '../lib/font-extract.mjs';
import {extract, endpointsFor} from '../lib/bridge-core.mjs';
import {enclosureCornerCandidates, cornerProbes, cornerOwned} from '../lib/bridges/enclosure-corner-cuts.mjs';
import {containsPoint} from '../lib/bridges/crossing-bands.mjs';
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';

const root = new URL('../../', import.meta.url).pathname;
const read = file => JSON.parse(fs.readFileSync(root + file, 'utf8'));
const catalog = read('data/catalog.json');
const fonts = loadFonts('vendor/wenjin/ttf');
const input = ch => extractGlyph(fonts, ch);
const native = ch => endpointsFor(input(ch)).bridges;
const partition = paths => new Set(paths.map(p => tool.svg.convertSVGPathToPaths(p).flat().map(s => JSON.stringify([s.start, s.control || null, s.end])).sort().join(';')));
const samePartition = (a, b) => a.size === b.size && [...a].every(k => b.has(k));

// 与服务端默认路径同参：双向部件模板（隔离环境为空）＋参考中线（makemeahanzi-medians）。
const referenceOf = ch => ({...read(`vendor/makemeahanzi-medians/${ch}.json`), sha256: 'test'});
const defaultGenerate = ch => generate(input(ch), catalog.characters[ch], catalog.models, null, [], referenceOf(ch));

test('角部候选：咸 压 各一处（顶横左端上下两个角端点），横撇的折角（又）不是；补刀后横臂与撇身分开、角块归撇', () => {
  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.6;
  const xian = enclosureCornerCandidates(input('咸'), native('咸'));
  assert.equal(xian.length, 1);
  assert.ok(near(xian[0].P, [213, 674.8]) && near(xian[0].Q, [200.7, 644.1]), JSON.stringify(xian[0]));
  assert.ok(xian[0].cut[0][0] <= xian[0].cut[1][0], 'cut 两端按坐标排序');
  assert.equal(enclosureCornerCandidates(input('压'), native('压')).length, 1);
  assert.equal(enclosureCornerCandidates(input('又'), native('又')).length, 0, '横撇的折角不是包围角部');
  const trial = extract(input('咸'), [...native('咸'), xian[0].cut]);
  const owned = cornerOwned(trial.raw, xian[0]);
  assert.ok(owned.ok, JSON.stringify(owned));
  const region = pt => trial.raw.findIndex(p => containsPoint(p, pt));
  const probes = cornerProbes(xian[0]);
  assert.notEqual(region(probes.arm), region(probes.body));
  assert.equal(region(probes.block), region(probes.body));
});

test('默认生成 厂：顶横与撇按角端点分开，不再靠参考搜索；横自左向右、撇自上而下', () => {
  const chang = defaultGenerate('厂');
  assert.equal(chang.method, 'native_vector');
  assert.equal(chang.glyph.strokes.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(chang.bridges)), [[[216.064, 728.064], [228.352, 758.784]]]);
  assert.equal(chang.enclosure_cuts?.length, 1);
  const [horizontal, slant] = chang.glyph.medians;
  assert.ok(horizontal[0][0] < horizontal.at(-1)[0] && slant[0][1] > slant.at(-1)[1]);
});

test('默认生成 咸 喊 碱 痪 疗：横、撇分开且撇拿角块，相邻框的横折完整；划分与人工草稿一致', () => {
  for (const ch of ['咸', '喊', '碱', '痪', '疗']) {
    const c = defaultGenerate(ch);
    const entry = catalog.characters[ch];
    assert.equal(c.raw.length, entry.count, ch);
    assert.ok(c.enclosure_cuts?.length >= 1, ch + ' 应有角部补刀记录');
    const slotOfRegion = region => c.order.indexOf(c.raw.indexOf(region));
    const region = pt => c.raw.find(p => containsPoint(p, pt));
    const probes = c.enclosure_cuts[0].probes;
    const arm = region(probes.arm), body = region(probes.body), block = region(probes.block);
    assert.ok(arm && body && arm !== body, ch + ' 横臂与撇身分开');
    assert.equal(entry.sequence[slotOfRegion(arm)][0], '横', ch + ' 横臂所在区域分给横槽位');
    assert.equal(entry.sequence[slotOfRegion(body)][0], '撇', ch + ' 撇身所在区域分给撇槽位');
    assert.equal(block, body, ch + ' 角块归撇');
    const draft = read(`data/bridges/wenjin-${ch.codePointAt(0).toString(16)}.json`);
    assert.ok(samePartition(partition(c.raw), partition(extract(input(ch), draft.bridges).raw)), ch + ' 划分应与人工草稿一致');
  }
});

test('已有正确角部的字（压 庄 座）与本批自动落盘的 疾 病：划分与已验收产物一致', () => {
  for (const ch of ['压', '庄', '座', '疾', '病']) {
    const c = defaultGenerate(ch);
    const reviewed = read(`data/reviewed/${ch}.json`);
    assert.equal(c.raw.length, catalog.characters[ch].count, ch);
    assert.ok(samePartition(partition(c.raw), partition(reviewed.strokes)), ch + ' 划分应与已验收产物一致');
  }
});

test('逻：左竖独立，第二笔横折从左端越过原有误切直到右下端', () => {
  const c = defaultGenerate('逻');
  assert.equal(c.raw.length, 11);
  const owners = point => c.glyph.strokes.flatMap((path, i) => containsPoint(path, point) ? [i + 1] : []);
  assert.deepEqual(owners([380, 665]), [1]);
  for (const probe of [[459, 778], [742, 778], [780, 778], [888, 620]]) {
    assert.deepEqual(owners(probe), [2]);
  }
  const line = c.glyph.medians[1];
  assert.ok(line[0][0] < 460 && line.at(-1)[0] > 850 && line.at(-1)[1] < 550);
});

test('屑：尸的横折、内横和月的横折钩在换刀后各归本笔', () => {
  const c = defaultGenerate('屑');
  const owners = point => c.glyph.strokes.flatMap((path,i) => containsPoint(path,point) ? [i+1] : []);
  assert.deepEqual(owners([450,788]), [1]);
  assert.deepEqual(owners([862,690]), [1]);
  assert.deepEqual(owners([450,630]), [2]);
  assert.deepEqual(owners([580,390]), [8]);
});

test('遍：户的内横在竖边收笔，册的横折钩保留横段', () => {
  const c=defaultGenerate('遍');
  const expected=read('data/reviewed/遍.json');
  assert.deepEqual(c.glyph.strokes.map(path=>[...partition([path])][0]),
    expected.strokes.map(path=>[...partition([path])][0]));
});

test('厢：外层厂的顶横归第一笔，撇身与左上角块归第二笔', () => {
  const c=defaultGenerate('厢');
  const owners=point=>c.glyph.strokes.flatMap((stroke,i)=>containsPoint(stroke,point)?[i+1]:[]);
  assert.deepEqual(owners([285,779]),[1]);
  assert.deepEqual(owners([171,644]),[2]);
  assert.deepEqual(owners([159,807]),[2]);
});
