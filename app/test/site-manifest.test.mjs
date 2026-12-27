// 站内导出清单（schema 仍是 1，带部首键与写法条目）：逐笔归属取顶层操作数、部首藏在下一层的字拆到那一层，且与 catalog sequence 逐笔一致；指纹与站内同算法；
// 每个已验收字带部首键（kRSUnicode 第一个值）与写法条目；部件字形从已验收样本字切出并居中缩放；
// build/site-manifest.json 与发布文件同步。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {Ownership, glyphHash, releaseFingerprint, pathBBox, normalize, pickSource, buildManifest, formEntries, radicalKeys, OUTPUT, SCHEMA, SLICE} from '../../scripts/build/export-site-manifest.mjs';
import {RadicalForms, tablesFromSlice, numberOfKey} from '../../scripts/candidate-inspection/radical-forms.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = p => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const catalog = read('data/catalog.json');
const ownership = new Ownership(catalog);
const u = n => String.fromCodePoint(n);
const esc = id => [...id].map(c => (c.codePointAt(0) >= 0xE000 ? `U+${c.codePointAt(0).toString(16).toUpperCase()}` : c)).join('');
// 整份清单只建一次（几个用例共用）
const built = buildManifest();
const pick = (x, ...fields) => Object.fromEntries(fields.map(f => [f, x[f]]));

test('parts 按顶层操作数归属，叶部件标签不外露', () => {
  assert.deepEqual(ownership.parts('过'), ['寸', '寸', '寸', '辶', '辶', '辶']);
  assert.deepEqual(ownership.parts('扎'), ['扌', '扌', '扌', '乚']);
  assert.deepEqual(ownership.parts('红'), ['纟', '纟', '纟', '工', '工', '工']);
  assert.deepEqual(ownership.parts('钱'), ['钅', '钅', '钅', '钅', '钅', '戋', '戋', '戋', '戋', '戋']);
  assert.deepEqual(ownership.parts('跟'), [...Array(7).fill(u(0xE0C6)), ...Array(6).fill('艮')]);
  assert.deepEqual(ownership.parts('虫'), Array(6).fill('虫'));
  // 部首藏在下一层：按定位给的路径把路上的部件拆开，笔归属到那一层；不给路径仍是顶层
  assert.deepEqual(ownership.parts('能'), [...Array(6).fill(u(0xE90B)), ...Array(4).fill(u(0xE90A))]);
  assert.deepEqual(ownership.parts('能', [[0, 1]]), ['厶', '厶', ...Array(4).fill(u(0xE0D2)), ...Array(4).fill(u(0xE90A))]);
  // 赣 的 贝 在第三层（1.1.1：右边的部件 → 贡 → 贝）：路经的两层都拆
  assert.deepEqual(ownership.parts('赣', [[1, 1, 1]]), [...Array(11).fill('章'), '夂', '夂', '夂', '工', '工', '工', ...Array(4).fill('贝')]);
});

test('部首藏在下一层的字照常高亮：能 望 肴 在月页、质 贰 赖 赢 赣 在贝页；其余字的 parts 仍是顶层', () => {
  const {manifest} = built;
  const tables = tablesFromSlice(catalog), forms = new RadicalForms(catalog, tables);
  assert.deepEqual([highlighted('能', entryOf('130-1')), highlighted('肴', entryOf('130-1')), highlighted('望', entryOf('74'))], [[3, 4, 5, 6], [5, 6, 7, 8], [4, 5, 6, 7]]);
  assert.deepEqual([...'质贰赖赢赣'].map(ch => highlighted(ch, entryOf('154-0'))), [[5, 6, 7, 8], [4, 5, 6, 7], [10, 11, 12, 13], [11, 12, 13, 14], [18, 19, 20, 21]]);
  // 同一层同写法的几处一起高亮（弱 的两个弓），与 朋 在顶层高亮两个月一样
  assert.deepEqual(highlighted('弱', entryOf('57')), [1, 2, 3, 6, 7, 8]);
  // 疋 从 疑 里切得出字形了（此前 103 号没有样本）
  assert.equal(entryOf('103')?.source, '疑');
  assert.ok(!built.missing.includes('103'));
  // 拆开的恰好是定位到下一层的字，拆的深度与定位一致；其余字的 parts 与顶层归属相同
  let nested = 0;
  const classes = new Map();
  for (const [ch, c] of Object.entries(manifest.characters)) {
    if (!classes.has(c.radical)) classes.set(c.radical, []);
    classes.get(c.radical).push(ch);
  }
  const located = new Map([...classes].flatMap(([key, chars]) => [...forms.classify(chars, numberOfKey(key)).results]));
  for (const [ch, c] of Object.entries(manifest.characters)) {
    const {depth, paths} = located.get(ch);
    assert.deepEqual(c.parts, ownership.parts(ch, paths), ch);
    if (depth > 1) { nested++; const e = entryOf(c.form); assert.ok(e && highlighted(ch, e).length > 0, `${ch} 藏在第 ${depth} 层`); }
  }
  assert.ok(nested > 90, `藏在下一层的字 ${nested}`);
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
});

// 一个字按条目的 ids 高亮出的笔序（1 起）
const entryOf = form => built.manifest.components.find(c => c.form === form);
const highlighted = (ch, entry) => built.manifest.characters[ch].parts.flatMap((p, i) => entry.ids.includes(p) ? [i + 1] : []);

test('三个级别逐字对齐官方表，IDS 归属与发布字稿逐笔一一对应', () => {
  const {manifest: {characters, release, components}, missing} = built;
  const order = fs.readFileSync(path.join(root, 'vendor/gsc/汉字笔顺表_通用规范汉字8105.tsv'), 'utf8')
    .trim().split(/\r?\n/).slice(1).map(line => line.split('\t'));
  const codes = new Map(order.map(([, , , ch, , , code]) => [ch, code]));
  assert.equal(codes.size, 8105);
  assert.equal(release.accepted, codes.size);
  assert.deepEqual(new Set(Object.keys(characters)), new Set(codes.keys()));
  const keys = tablesFromSlice(catalog).keys;
  let strokes = 0;
  for (const tier of [1, 2, 3]) {
    const filename = `gsc_tier_${tier}.txt`;
    const targets = fs.readFileSync(path.join(root, 'vendor/gsc', filename), 'utf8').trim().split(/\r?\n/)
      .map(line => line.trim().split(/\s+/).at(-1));
    const glyphs = fs.readFileSync(path.join(root, 'build', filename), 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
    assert.deepEqual(glyphs.map(g => g.char), targets);
    for (const g of glyphs) {
      const c = characters[g.char];
      assert.deepEqual(Object.keys(c).sort(), ['form', 'parts', 'pos', 'radical', 'tier']);
      assert.equal(c.tier, tier, g.char);
      assert.equal(c.radical, keys.get(g.char), g.char);
      assert.equal(catalog.characters[g.char].code, codes.get(g.char), g.char);
      assert.equal(c.parts.length, codes.get(g.char).length, g.char);
      assert.equal(c.parts.length, g.strokes.length, g.char);
      assert.equal(c.parts.length, g.medians.length, g.char);
      assert.ok(c.parts.every(id => catalog.models[id]), g.char);
      strokes += c.parts.length;
    }
  }
  assert.equal(strokes, 88444);
  assert.deepEqual(missing, ['2', '3', '6', '45']);
  assert.equal(new Set(components.map(c => c.form)).size, components.length);
});

test('同形部件并存时逐笔高亮，不能因一个字中的两种写法撤掉整组高亮', () => {
  const positions = ch => highlighted(ch, entryOf(built.manifest.characters[ch].form));
  assert.deepEqual(positions('珏'), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(positions('璱'), [1, 2, 3, 4]);
  for (const ch of '玩理珠') assert.deepEqual(positions(ch), [1, 2, 3, 4]);
  assert.deepEqual(positions('辣'), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(positions('辨'), [1, 2, 3, 4, 5, 6, 7, 10, 11, 12, 13, 14, 15, 16]);
  assert.deepEqual(positions('雁'), [5, 6, 7, 8, 9, 10, 11, 12]);
  // 不能给本字高亮一半，也不能把雁中不属于隹的亻一起高亮。
  assert.deepEqual(positions('隹'), []);
  assert.deepEqual(positions('医'), [1, 7]);
  assert.deepEqual(positions('霓'), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('IDS 中隔开的部首按同序的完整操作数定位，不能把中间的声旁当成部首', () => {
  const positions = ch => highlighted(ch, entryOf(built.manifest.characters[ch].form));
  assert.deepEqual(positions('衡'), [1, 2, 3, 14, 15, 16]);
  assert.deepEqual(positions('衔'), [1, 2, 3, 9, 10, 11]);
  assert.deepEqual(positions('率'), [1, 2, 3, 4, 5]);
  assert.deepEqual(positions('章'), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(positions('黎'), [1, 2, 3, 4, 5, 9, 10, 11, 12, 13, 14, 15]);
  assert.deepEqual(positions('夏'), [8, 9, 10]);
  for (const ch of '乘举羹') assert.equal(built.manifest.characters[ch].pos, 'fallback');
});

test('归部：kRSUnicode 第一个值，不带撇号是号、带撇号是「号-0」；切片里没有的字报错', () => {
  assert.equal(built.manifest.schema, SCHEMA);
  assert.equal(built.manifest.characters['红'].radical, '120-0');
  assert.equal(built.manifest.characters['素'].radical, '120');
  assert.equal(built.manifest.characters['专'].radical, '1', '多个值取第一个');
  // 衔 归行部（144），现代字典归彳。
  assert.equal(radicalKeys(['红', '素', '衔']).get('衔'), '144');
  assert.throws(() => radicalKeys(['䶴']), /䶴 不在 kRSUnicode 切片里/);
  // 切片里去掉 红 之后导出报错，不猜
  const slice = fs.readFileSync(path.join(root, SLICE), 'utf8');
  const line = slice.split('\n').find(l => l.startsWith('U+7EA2\t'));
  assert.ok(line, '切片里有 红');
  const doctored = path.join(os.tmpdir(), `kRSUnicode-${process.pid}.txt`);
  try {
    fs.writeFileSync(doctored, slice.replace(`${line}\n`, ''));
    assert.throws(() => buildManifest({slice: doctored}), /红 不在 kRSUnicode 切片里/);
  } finally { fs.rmSync(doctored, {force: true}); }
});

test('写法条目：只有一种写法的条目等于键，多种写法的为「号-1」「号-2」；条目带 ids', () => {
  const {manifest} = built;
  const formOf = ch => manifest.characters[ch].form;
  // 忄／心 按部件字分开，字多的在前
  assert.deepEqual([formOf('悄'), formOf('想')], ['61-1', '61-2']);
  assert.deepEqual([entryOf('61-1').id, entryOf('61-2').id], ['忄', '心']);
  assert.deepEqual([highlighted('悄', entryOf('61-1')), highlighted('想', entryOf('61-2'))], [[1, 2, 3], [10, 11, 12, 13]]);
  // 火／灬
  assert.deepEqual([formOf('灯'), formOf('煮')], ['86-1', '86-2']);
  assert.deepEqual([entryOf('86-1').id, entryOf('86-2').id], ['火', '灬']);
  // 口 只有一条 "30"
  assert.deepEqual(manifest.components.filter(c => c.radical === '30').map(c => c.form), ['30']);
  assert.deepEqual([formOf('古'), formOf('可'), formOf('口')], ['30', '30', '30']);
  assert.deepEqual(entryOf('30').ids, ['口']);
  // 月 一条，ids 含月底位的肉形 U+E0D2；肯、脸 同一条
  const rou = manifest.components.filter(c => c.radical === '130' && c.id === '月');
  assert.equal(rou.length, 1);
  assert.deepEqual(rou[0].ids, ['月', u(0xE0D2)]);
  assert.deepEqual([formOf('肯'), formOf('脸')], ['130-1', '130-1']);
  assert.deepEqual([highlighted('肯', rou[0]), highlighted('脸', rou[0])], [[5, 6, 7, 8], [1, 2, 3, 4]]);
  // 位置不拆：月在左（脸）与在下（肯）是同一个条目
  assert.equal(formOf('肯'), formOf('脸'));
});

test('单一种写法的键一律归该条目：整字不高亮，部件是变体的照常高亮；定位不到的字 form 为 null、radical 保留', () => {
  const {manifest} = built;
  const formOf = ch => manifest.characters[ch].form;
  // 未、本：木部的整字，在木页上，不高亮
  assert.deepEqual([formOf('未'), formOf('本')], ['75', '75']);
  assert.deepEqual([highlighted('未', entryOf('75')), highlighted('本', entryOf('75'))], [[], []]);
  // 雷：雨字头是变体部件，进 ids，头上八笔高亮；玩：王 对 玉，左边四笔高亮
  assert.deepEqual([formOf('雷'), highlighted('雷', entryOf('173')), entryOf('173').ids.map(esc)], ['173', [1, 2, 3, 4, 5, 6, 7, 8], ['雨', 'U+E0D0']]);
  assert.deepEqual([formOf('玩'), highlighted('玩', entryOf('96')), entryOf('96').ids], ['96', [1, 2, 3, 4], ['玉', '王', '玨']]);
  // 阝 的两个号：队 归 阜（170，左），邓 归 邑（163，右）
  assert.deepEqual([formOf('队'), highlighted('队', entryOf('170-1'))], ['170-1', [1, 2]]);
  assert.deepEqual([formOf('邓'), highlighted('邓', entryOf('163-1'))], ['163-1', [3, 4]]);
  // 慕 归心部，部件树里只有底下一个不认识的小心部件：form 为 null，radical 仍是 61
  assert.deepEqual(pick(manifest.characters['慕'], 'radical', 'form'), {radical: '61', form: null});
  // 按部首分别核对无法定位的写法，防止扩表时丢失部首或误高亮。
  const unresolved = Object.entries(manifest.characters).filter(([, c]) => c.form === null);
  const expected = [
    ['9', '今令佥侴俞'], ['18', '刁刃刍'], ['61', '必忝恭慕'], ['64', '才承拜'],
    ['85', '永求泰滕'], ['122', '罔罕'], ['145', '表衮衰衷袁袤裒裛裹褒襄']
  ];
  assert.deepEqual(
    unresolved.map(([ch, c]) => [ch, c.radical, c.pos]),
    expected.flatMap(([key, chars]) => [...chars].map(ch => [ch, key, 'fallback']))
  );
});

test('components 由写法条目生成：每条带 radical、form、ids，样本字的笔在 ids 上，按号、写法序号排列', () => {
  const {manifest, missing} = built;
  const forms = new Set(Object.values(manifest.characters).map(c => c.form).filter(f => f !== null));
  // 条目数等于有已验收字的写法数；切不出样本字的报告缺失（不上清单）
  assert.equal(manifest.components.length + missing.length, forms.size);
  assert.ok(forms.size > 220, `写法条目 ${forms.size}`);
  for (const c of manifest.components) {
    // radical 是键，form 是条目：单一种写法的键条目就是键，多种写法的是「号-1」「号-2」……
    const ofKey = manifest.components.filter(x => x.radical === c.radical);
    if (ofKey.length === 1) assert.equal(c.form, c.radical);
    else assert.ok(ofKey.every((x, i) => x.form === `${c.radical}-${i + 1}`), c.radical);
    const parts = manifest.characters[c.source].parts;
    // 样本字里 parts 在 ids 上的笔恰是 stroke_numbers，且都等于条目的某个 ids
    assert.deepEqual(parts.flatMap((p, i) => c.ids.includes(p) ? [i + 1] : []), c.stroke_numbers, `${c.form}←${c.source}`);
    assert.ok(c.stroke_numbers.every(n => c.ids.includes(parts[n - 1])), c.form);
    // 样本字高亮出恰好一个部首：林、朋、甡 高亮出两个 木、月、生，不作样本（部首本字整字自采的除外）
    if (c.source !== c.id) {
      const own = parts[c.stroke_numbers[0] - 1];
      assert.ok(c.stroke_numbers.every(n => parts[n - 1] === own) && c.stroke_numbers.length === ownership.leaf(own).length, `${c.form}←${c.source}`);
    }
    // 站点的高亮集合：单码点、不重复、含条目的 id
    assert.ok(c.ids.includes(c.id) && new Set(c.ids).size === c.ids.length && c.ids.every(id => [...id].length === 1), c.form);
    assert.equal(c.strokes.length, c.medians.length);
    assert.equal(c.stroke_numbers.length, c.stroke_features.length);
  }
  assert.ok(manifest.components.find(c => c.id === '辶'));
  // 私用区的位置变体照用目录里的部件 id
  assert.deepEqual(manifest.components.filter(c => c.radical === '157').map(c => c.id), [u(0xE0C6), '足']);
  assert.deepEqual(manifest.components.filter(c => c.radical === '118').map(c => c.id), [u(0xE09E), '竹']);
  // 排序：号升序，不带撇号的键在前，再按写法序号
  const order = manifest.components.map(c => [numberOfKey(c.radical), c.radical.length > String(numberOfKey(c.radical)).length ? 1 : 0, Number(c.form.split('-')[1] ?? 0)]);
  assert.ok(order.every((o, i) => !i || o[0] > order[i - 1][0] || (o[0] === order[i - 1][0] && (o[1] > order[i - 1][1] || (o[1] === order[i - 1][1] && o[2] > order[i - 1][2])))));
});

test('高亮恰好：认得出的字高亮出的就是它自己的部首笔画，藏在下一层的拆到那一层后同样恰好', () => {
  const {manifest} = built;
  const tables = tablesFromSlice(catalog);
  const forms = new RadicalForms(catalog, tables);
  const byKey = new Map();
  for (const [ch, c] of Object.entries(manifest.characters)) { if (!byKey.has(c.radical)) byKey.set(c.radical, []); byKey.get(c.radical).push(ch); }
  const {entries} = formEntries(byKey, Object.fromEntries(Object.entries(manifest.characters).map(([ch, c]) => [ch, c.parts])), forms);
  const comp = new Map(manifest.components.map(c => [c.form, c]));
  let checked = 0, whole = 0, nestedChecked = 0;
  for (const e of entries) {
    const c = comp.get(e.form);
    const {results} = forms.classify(byKey.get(e.radical), numberOfKey(e.radical));
    const members = new Map(e.members.map(m => [m.char, m.numbers]));
    for (const ch of byKey.get(e.radical)) {
      if (manifest.characters[ch].form !== e.form) continue;
      const x = results.get(ch);
      if (x.id === null) continue;   // 认不出的字：不声称，也不保证（王、天 这类整字会被自己的部件整字高亮）
      const parts = manifest.characters[ch].parts;
      const hl = c ? parts.flatMap((p, i) => c.ids.includes(p) ? [i] : []) : [];
      if (!members.has(ch)) assert.deepEqual(hl, [], `${e.form} ${ch} 高亮不了`);
      else assert.deepEqual(hl, members.get(ch), `${e.form} ${ch}`);
      checked++;
      if (x.depth > 1) nestedChecked++;
      if (members.has(ch) && hl.length === parts.length) whole++;
    }
  }
  assert.ok(checked > 3000 && whole > 100 && nestedChecked > 90, `认得出的字 ${checked}，整字高亮 ${whole}，藏在下一层的 ${nestedChecked}`);
});

test('pos 记录部首所在位置：顶层给 IDC+index（多处如林只留首处），嵌套为 nested，本字为 self，定位不到为 fallback', () => {
  const posOf = ch => built.manifest.characters[ch].pos;
  assert.deepEqual(['红', '肯', '朗', '过', '燕', '雷', '玩'].map(posOf), ['⿰0', '⿱1', '⿰1', '⿺0', '⿳2', '⿱0', '⿰0']);
  assert.deepEqual(['林', '朋'].map(posOf), ['⿰0', '⿰0']);
  assert.deepEqual([...'能望肴质贰赖赢赣'].map(posOf), Array(8).fill('nested'));
  assert.deepEqual(['月', '贝', '口'].map(posOf), ['self', 'self', 'self']);
  assert.deepEqual(['本', '未', '慕', '才', '永'].map(posOf), Array(5).fill('fallback'));
  const VALID = /^(?:[\u2FF0-\u2FFB]\d+|self|nested|fallback)$/;
  for (const [ch, c] of Object.entries(built.manifest.characters)) {
    assert.ok(typeof c.pos === 'string' && VALID.test(c.pos), `${ch} 的 pos 非法：${c.pos}`);
  }
});

test(`${OUTPUT} 与 build/ 发布文件同步`, {skip: !fs.existsSync(path.join(root, OUTPUT))}, () => {
  const {manifest} = built;
  const current = read(OUTPUT);
  assert.equal(current.schema, 1);
  assert.equal(current.release.accepted, manifest.release.accepted);
  assert.equal(current.release.release_sha256, manifest.release.release_sha256);
  assert.deepEqual(current.components, manifest.components);
  assert.deepEqual(current.characters, manifest.characters);
  // 每个已验收字都有归部与位置；characters 按码点排序
  const chars = Object.values(current.characters);
  assert.equal(chars.length, current.release.accepted);
  assert.ok(chars.every(c => /^\d+(-0)?$/.test(c.radical) && (c.form === null || /^\d+(-\d+)?$/.test(c.form)) && /^(?:[\u2FF0-\u2FFB]\d+|self|nested|fallback)$/.test(c.pos)));
  const cps = Object.keys(current.characters).map(c => c.codePointAt(0));
  assert.ok(cps.every((v, i) => !i || v > cps[i - 1]));
});

// 一级已验收字的 form 与分组脚本输出里的（部首号, 写法）组逐字对照。
test('与审查用的分组脚本口径一致：一级已验收字落在同名的组里，form 为 null 的恰是分组脚本标为定位不到的字', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-manifest-groups-'));
  try {
    const run = args => execFileSync(process.execPath, args, {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
    const groupsFile = path.join(dir, 'tier1-radicals.json');
    run(['scripts/candidate-inspection/tier1-radicals.mjs', '--out', groupsFile]);
    run(['scripts/candidate-inspection/tier1-radical-forms.mjs', '--groups', groupsFile, '--top', '20', '--out', dir]);
    const kangxi = JSON.parse(fs.readFileSync(groupsFile, 'utf8')), groups = JSON.parse(fs.readFileSync(path.join(dir, 'tier1-radical-forms.json'), 'utf8'));
    const byChar = new Map();   // 分组脚本：字 → {r, form}
    for (const g of groups) for (const ch of g.chars) byChar.set(ch, g);
    // 分组脚本每个字的定位结果（与它用的是同一个模块、同一组字）
    const tables = tablesFromSlice(catalog), forms = new RadicalForms(catalog, tables);
    const located = new Map(kangxi.flatMap(g => [...forms.classify(g.chars, g.r).results].map(([ch, x]) => [ch, {r: g.r, x}])));
    const {manifest} = built;
    // 清单里单一种写法的键的写法标签
    const charsOfKey = new Map();
    for (const [ch, m] of Object.entries(manifest.characters)) { if (!charsOfKey.has(m.radical)) charsOfKey.set(m.radical, []); charsOfKey.get(m.radical).push(ch); }
    const keyLabel = new Map([...charsOfKey].map(([key, chars]) => [key, forms.classify(chars, numberOfKey(key)).label]));
    let same = 0, nulls = 0, rescued = 0;
    for (const [ch, m] of Object.entries(manifest.characters)) {
      if (m.tier !== 1) continue;
      const g = byChar.get(ch), l = located.get(ch);
      assert.ok(g && l, `${ch} 不在分组脚本的输出里`);
      assert.equal(numberOfKey(m.radical), g.r, `${ch} 的部首号`);
      if (m.form === null) { assert.equal(l.x.id, null, `${ch} 的 form 为 null，分组脚本却定位得到`); nulls++; continue; }
      if (l.x.id === null) {
        // 分组脚本定位不到而清单里有条目：只能是单一种写法的键（整字、认不出的字一律归该条目）
        assert.equal(m.form, m.radical, `${ch} 定位不到，却归了多种写法的条目 ${m.form}`);
        rescued++;
        continue;
      }
      const single = m.form === m.radical;
      const label = single ? keyLabel.get(m.radical) : l.x.label;
      assert.equal(label, g.form, `${ch}：清单 ${m.form}（${label}）不在分组脚本的 ${g.r}:${g.form} 里`);
      same++;
    }
    assert.ok(same > 2400 && nulls >= 15 && rescued > 100, `同名 ${same}，null ${nulls}，单一种写法的键兜底 ${rescued}`);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});
