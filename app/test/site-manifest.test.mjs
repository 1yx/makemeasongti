// 站内导出清单：逐笔归属取顶层操作数且与 catalog sequence 逐笔一致；指纹与站内同算法；
// 部件切自已验收样本字并居中缩放；build/site-manifest.json 与发布文件同步。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {Ownership, glyphHash, releaseFingerprint, pathBBox, normalize, pickSource, buildManifest, OUTPUT} from '../../scripts/build/export-site-manifest.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = p => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const ownership = new Ownership(read('data/catalog.json'));

test('parts 按顶层操作数归属，叶部件标签不外露', () => {
  assert.deepEqual(ownership.parts('过'), ['寸', '寸', '寸', '辶', '辶', '辶']);
  assert.deepEqual(ownership.parts('扎'), ['扌', '扌', '扌', '乚']);
  assert.deepEqual(ownership.parts('红'), ['纟', '纟', '纟', '工', '工', '工']);
  assert.deepEqual(ownership.parts('钱'), ['钅', '钅', '钅', '钅', '钅', '戋', '戋', '戋', '戋', '戋']);
  assert.deepEqual(ownership.parts('跟'), [...Array(7).fill('\uE0C6'), ...Array(6).fill('艮')]);
  assert.deepEqual(ownership.parts('虫'), Array(6).fill('虫'));
});

test('parts 展开与 catalog sequence 逐笔一致，否则报错', () => {
  const broken = {models: read('data/catalog.json').models, characters: {...ownership.characters, 过: {...ownership.characters['过'], sequence: []}}};
  assert.throws(() => new Ownership(broken).parts('过'), /differs from catalog sequence/);
});

test('发布指纹与站内 releaseFingerprint 同算法：码点排序的「字 哈希」行再取 SHA-256', () => {
  const a = {char: '乙', strokes: ['M 1 2 L 3 4 Z'], medians: [[[1, 2], [3, 4]]]};
  const b = {char: '甲', strokes: ['M 5 6 L 7 8 Z', 'M 9 10 L 11 12 Z'], medians: [[[5, 6], [7, 8]], [[9, 10], [11, 12]]]};
  const line = g => `${g.char} ${createHash('sha256').update(JSON.stringify({char: g.char, strokes: g.strokes, medians: g.medians})).digest('hex')}`;
  // 乙 U+4E59 排在 甲 U+7532 之前
  const expected = createHash('sha256').update([a, b].map(line).join('\n')).digest('hex');
  assert.equal(glyphHash(a), line(a).slice(2));
  assert.equal(releaseFingerprint([a, b]), expected);
  assert.equal(releaseFingerprint([b, a]), expected);
});

test('部件切出后居中并按 TARGET 等比缩放，路径与中线同一变换', () => {
  const box = pathBBox(['M 0 0 L 100 0 L 100 100 L 0 100 Z', 'M 10 10 L 20 10 L 20 20 Z']);
  assert.deepEqual(box, [0, 0, 100, 100]);
  const n = normalize(['M 0 0 L 100 0 L 100 100 L 0 100 Z'], [[[0, 0], [100, 100]]], [512, 512]);
  assert.equal(n.scale, 2);
  assert.equal(n.strokes[0], 'M 412 412 L 612 412 L 612 612 L 412 612 Z');
  assert.deepEqual(n.medians[0], [[412, 412], [612, 612]]);
  const wide = normalize(['M 0 0 L 1024 0 L 1024 100 L 0 100 Z'], [[[0, 50], [1024, 50]]], [512, 512]);
  assert.equal(wide.scale, 896 / 1024);
});

test('部件来源优先人工验收字，其次笔数少', () => {
  const candidate = (char, strokeCount, reviewed) => ({char, strokeCount, reviewed, tier: 1});
  assert.equal(pickSource('氵', [candidate('汇', 5, 0), candidate('汁', 5, 1), candidate('汪', 7, 1)]).char, '汁');
  assert.equal(pickSource('氵', [candidate('汇', 5, 0), candidate('汪', 7, 0), candidate('汁', 5, 0)]).char, '汁');
  assert.equal(pickSource('不存在', []), null);
  const {manifest} = buildManifest();
  assert.ok(manifest.components.length > 0);
  for (const c of manifest.components) {
    assert.equal(manifest.characters[c.source].parts.filter(p => p === c.id).length, c.stroke_numbers.length);
    for (const n of c.stroke_numbers) assert.equal(manifest.characters[c.source].parts[n - 1], c.id);
    assert.equal(c.strokes.length, c.medians.length);
  }
  assert.ok(manifest.components.find(c => c.id === '辶'));
});

test(`${OUTPUT} 与 build/ 发布文件同步`, {skip: !fs.existsSync(path.join(root, OUTPUT))}, () => {
  const {manifest} = buildManifest();
  const current = read(OUTPUT);
  assert.equal(current.release.release_sha256, manifest.release.release_sha256);
  assert.deepEqual(current.components, manifest.components);
  assert.deepEqual(current.characters, manifest.characters);
});
