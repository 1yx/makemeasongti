// 笔名走势的服务端（app/server/stroke-trends.mjs，OpenSpec stroke-name-trends design D6、D7、D10）：读索引、按签名聚成类（笔数降序、样例是最多 10 个不同的字、
// 带审查页与中线画板的地址），索引缺失或规则指纹过期时报 stale 不给类；合并把同一笔名下的几个类并成一组（成员按「字 + 笔号」、附签名，写 merges.json），
// 之后签名与合并时相同的新笔自动进组、签名变了的成员仍在组里；拆开还原。手画标准按「字 + 笔号」查表，含它的类带标记；
// 看过的记录与保存分开标，走势变了的不算，每个笔名给「下一个没看过的样例」；字没有人工确认的笔不算样例（标成字未确认，只有这种笔的类等字确认）。
// 索引用临时目录里的 15 个字生成，每个用例各拷一份，仓库数据不动。
import test from 'node:test';
import {productFile} from './helpers/products.mjs';
import {trendsDataDir, pinYueTwo} from './helpers/trends-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStrokeTrends, MERGES_SCHEMA} from '../server/stroke-trends.mjs';
import {buildStrokeTrendsIndex} from '../lib/stroke-trends-index.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const chars = Array.from('两习月木分各来未大元口国主编纵');
let template = null;

test.before(() => {
  template = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-trends-template-'));
  // 产物与记录来自共用的测试数据目录（helpers/trends-fixture.mjs）；月 2 钉回「直 > 钩」类
  buildStrokeTrendsIndex({root, dataDir: trendsDataDir(root), outDir: path.join(template, 'stroke-trends'), chars, at: '2026-12-11T00:00:00.000Z'});
  const file = path.join(template, 'stroke-trends', 'index.json'), index = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!pinYueTwo(index)) throw new Error('模板索引里横折钩「直 > 直 > 钩」类没有 月2');
  fs.writeFileSync(file, JSON.stringify(index));
});

// 每个用例一份新的数据目录：索引从模板拷，合并文件、手画标准从空开始
function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-trends-'));
  fs.mkdirSync(path.join(dir, 'stroke-trends'));
  fs.copyFileSync(path.join(template, 'stroke-trends', 'index.json'), path.join(dir, 'stroke-trends', 'index.json'));
  const file = path.join(dir, 'stroke-trends', 'index.json');
  const writeIndex = edit => { const index = JSON.parse(fs.readFileSync(file, 'utf8')); edit(index); fs.writeFileSync(file, JSON.stringify(index)); };
  for (const c of chars) pass(dir, c);
  return {dir, file, writeIndex, trends: createStrokeTrends({dataDir: dir, root}), mergesFile: path.join(dir, 'stroke-trends', 'merges.json')};
}

const main = '直 > 直 > 钩', cut = '直 > 钩';
// 验收记录：决定是 automatic_pass、带确认的字算人工确认过
const pass = (dir, char, decision = 'automatic_pass') => {
  fs.mkdirSync(path.join(dir, 'reviews'), {recursive: true});
  fs.writeFileSync(path.join(dir, 'reviews', char.codePointAt(0).toString(16) + '.json'), JSON.stringify({char, decision, confirmed: true}));
};

test('读索引：笔名按已验收笔数降序，类按笔数降序，样例不超过 10 个不同的字、地址指向审查页与画板的同一笔', () => {
  const {trends} = fresh();
  const r = trends.get();
  assert.equal(r.stale, false);
  assert.equal(r.partial, true);
  assert.equal(r.names.length, 33);
  assert.equal(r.names[0].name, '横', '笔数最多的排第一');
  assert.ok(r.names.every((n, i) => i === 0 || r.names[i - 1].total >= n.total));
  const h = r.names.find(n => n.name === '横折钩');
  assert.equal(h.total, 5);
  assert.equal(h.classCount, 2);
  assert.deepEqual(h.classes.map(c => [c.sig, c.count]), [[main, 4], [cut, 1]]);
  assert.equal(h.classes[0].share, 0.8);
  assert.equal(h.markedCount, 0);
  assert.deepEqual(h.classes[0].examples.map(e => `${e.char}${e.stroke}`), ['两3', '分3', '习1', '编9'], '优先列出类内形状不同的笔');
  assert.deepEqual(h.classes[0].examples[0], {char: '两', stroke: 3, review: '#/review?char=%E4%B8%A4&stroke=3', lab: '#/median-lab?char=%E4%B8%A4&stroke=3'});
  const s = r.names.find(n => n.name === '撇');
  for (const c of s.classes) {
    assert.ok(c.examples.length <= 10);
    assert.equal(new Set(c.examples.map(e => e.char)).size, c.examples.length, '样例的字不重复');
    for (const e of c.examples) assert.equal(e.review, `#/review?char=${encodeURIComponent(e.char)}&stroke=${e.stroke}`);
  }
  assert.equal(trends.get().names.find(n => n.name === '撇').classes.map(c => c.key).join(), s.classes.map(c => c.key).join(), '两次打开顺序相同');
  const rare = r.names.find(n => n.name === '横折折折');
  assert.equal(rare.total, 0, '没有已验收笔的笔名也列出来');
  assert.equal(r.names.at(-1).total <= r.names[0].total, true);
});

test('索引缺失、格式不对、规则指纹过期：报 stale 与生成命令，不给类', () => {
  const a = fresh();
  fs.unlinkSync(a.file);
  assert.match(a.trends.get().reason, /还没有走势索引/);
  const b = fresh();
  b.writeIndex(index => { index.rules = '000000000000.00000000'; });
  const stale = b.trends.get();
  assert.equal(stale.stale, true);
  assert.match(stale.reason, /旧规则 000000000000\.00000000/);
  assert.match(stale.command, /build-stroke-trends\.mjs$/);
  assert.equal(stale.names, undefined);
  const c = fresh();
  c.writeIndex(index => { index.schema = '别的'; });
  assert.match(c.trends.get().reason, /索引格式/);
});

test('合并：横折钩 的两个类并成一组；同签名的新笔自动进组、差一档的留在自动类、改了签名的成员仍在组里；拆开还原', () => {
  const {trends, writeIndex, mergesFile} = fresh();
  const r = trends.merge({name: '横折钩', keys: [main, cut]});
  assert.equal(r.ok, true);
  assert.equal(r.group.id, '横折钩-1');
  const h = r.names.find(n => n.name === '横折钩');
  assert.equal(h.classCount, 1);
  assert.equal(h.classes[0].merged, true);
  assert.equal(h.classes[0].groupId, '横折钩-1');
  assert.equal(h.classes[0].count, 5);
  assert.equal(h.classes[0].sig, `${main} ｜ ${cut}`);
  assert.deepEqual(JSON.parse(fs.readFileSync(mergesFile, 'utf8')), {schema: MERGES_SCHEMA, groups: [{id: '横折钩-1', name: '横折钩',
    members: ['两#3', '习#1', '分#3', '月#2', '编#9'], signatures: [main, cut], merged_at: r.group.merged_at}]});
  // 索引重新生成后：习9 的签名与合并时相同 → 自动进组；习10 差一档 → 留在自动类；习1 的签名变了 → 成员仍在组里
  writeIndex(index => {
    index.names['横折钩'].sigs[main].push(['习', 9]);
    index.names['横折钩'].sigs['直 > 曲 > 钩'] = [['习', 10]];
    index.names['横折钩'].sigs[main] = index.names['横折钩'].sigs[main].filter(([c, s]) => !(c === '习' && s === 1));
    index.names['横折钩'].sigs['曲 > 直 > 钩'] = [['习', 1]];
  });
  const after = trends.get().names.find(n => n.name === '横折钩');
  assert.equal(after.classes.length, 2);
  assert.equal(after.classes[0].merged, true);
  assert.equal(after.classes[0].count, 6, '原 5 笔 + 同签名的 习9');
  assert.equal(after.classes[1].sig, '直 > 曲 > 钩');
  assert.equal(after.classes[1].count, 1);
  assert.equal(after.classes[1].examples[0].char, '习');
  // 组再并一个类：旧组去掉，签名取并集
  const again = trends.merge({name: '横折钩', keys: ['g:横折钩-1', '直 > 曲 > 钩']});
  const groups = JSON.parse(fs.readFileSync(mergesFile, 'utf8')).groups;
  assert.equal(groups.length, 1);
  assert.equal(groups[0].id, '横折钩-2');
  assert.deepEqual(groups[0].signatures, [main, cut, '直 > 曲 > 钩']);
  assert.equal(again.names.find(n => n.name === '横折钩').classes[0].count, 7);
  // 拆开：笔回到各自的自动类，记录删除
  const undone = trends.unmerge({id: '横折钩-2'});
  assert.equal(undone.removed, '横折钩-2');
  assert.deepEqual(JSON.parse(fs.readFileSync(mergesFile, 'utf8')).groups, []);
  const back = undone.names.find(n => n.name === '横折钩');
  assert.ok(back.classes.every(c => !c.merged));
  assert.equal(back.classCount, 4);
  assert.equal(back.classes.find(c => c.sig === main).count, 4, '两3、分3、编9、习9');
});

test('非法的合并与拆开被拒，文件不动', () => {
  const {trends, mergesFile} = fresh();
  assert.throws(() => trends.merge({name: '横折钩', keys: [main]}), /至少选两个/);
  assert.throws(() => trends.merge({name: '横折钩', keys: [main, '没有这个类']}), /没有「没有这个类」这个类/);
  assert.throws(() => trends.merge({name: '竖钩', keys: [main, cut]}), /没有「直 > 直 > 钩」这个类/);
  assert.throws(() => trends.merge({name: '不是笔名', keys: [main, cut]}), /没有「不是笔名」这个笔名/);
  assert.throws(() => trends.merge({keys: [main, cut]}), /要给笔名/);
  assert.throws(() => trends.unmerge({id: '没有'}), /没有「没有」这个合并组/);
  assert.throws(() => trends.unmerge({}), /要给合并组的 id/);
  assert.equal(fs.existsSync(mergesFile), false, '被拒的请求不建文件');
  trends.merge({name: '横折钩', keys: [main, cut]});
  const before = fs.readFileSync(mergesFile, 'utf8');
  assert.throws(() => trends.merge({name: '横折钩', keys: [main]}));
  assert.equal(fs.readFileSync(mergesFile, 'utf8'), before);
});

test('手画标准的标记：含 编9 的横折钩类带「编9」，笔名头上有 1 类带标记；没有手画标准的笔名是 0；删掉文件标记消失', () => {
  const {trends, dir} = fresh();
  const handDir = path.join(dir, 'hand-medians');
  fs.mkdirSync(handDir);
  fs.writeFileSync(path.join(handDir, '编.json'), JSON.stringify({schema: 'hand-median-v1', char: '编', strokes: [{stroke: 9, feature: '横折钩', points: [[1, 1], [2, 2]], saved_at: at}]}));
  fs.writeFileSync(path.join(handDir, '坏.json'), JSON.stringify({schema: '别的', strokes: [{stroke: 1}]}));
  const r = trends.get();
  const h = r.names.find(n => n.name === '横折钩');
  assert.equal(h.markedCount, 1);
  assert.deepEqual(h.classes[0].marked, ['编9']);
  assert.deepEqual(h.classes[1].marked, []);
  for (const n of r.names) if (n.name !== '横折钩') assert.equal(n.markedCount, 0, n.name);
  assert.equal(r.names.find(n => n.name === '竖钩').markedCount, 0);
  fs.unlinkSync(path.join(handDir, '编.json'));
  assert.equal(trends.get().names.find(n => n.name === '横折钩').markedCount, 0);
});

const at = new Date().toISOString();

test('看过的标记：与保存分开（笔名头上各算一类）；看过之后签名变了的笔不算、标成需重看；「下一个没看过的样例」是没有记录的最少见类里码点最小的样例', () => {
  const {trends, dir} = fresh();
  const handDir = path.join(dir, 'hand-medians');
  fs.mkdirSync(handDir);
  const hand = (char, o) => fs.writeFileSync(path.join(handDir, char + '.json'), JSON.stringify({schema: 'hand-median-v1', char, ...o}));
  hand('编', {strokes: [{stroke: 9, feature: '横折钩', points: [[1, 1], [2, 2]], saved_at: at}]});
  hand('两', {strokes: [], looked: [{stroke: 3, feature: '横折钩', at, sig: '0 > -90 > 钩'}]});
  hand('月', {strokes: [], looked: [{stroke: 2, feature: '横折钩', at, sig: '20 > -90 > 钩'}], strokes: []});
  hand('习', {looked: [{stroke: 1, feature: '横折钩', at, sig: '0 > -90 > 钩'}]});
  hand('坏', {schema: 'hand-median-v1', looked: [{sig: '0 > -90 > 钩'}]});
  const r = trends.get();
  const h = r.names.find(n => n.name === '横折钩');
  assert.deepEqual([h.classCount, h.markedCount, h.lookedCount, h.coveredCount, h.allCovered], [2, 1, 1, 1, false]);
  const m = h.classes.find(c => c.sig === main), c = h.classes.find(c => c.sig === cut);
  assert.deepEqual([m.marked, m.looked, m.stale, m.covered], [['编9'], ['两3', '习1'], [], true]);
  assert.deepEqual([c.marked, c.looked, c.stale, c.covered], [[], [], ['月2'], false]);
  assert.deepEqual(h.next, {char: '月', stroke: 2, sig: '-90 > 钩', review: '#/review?char=%E6%9C%88&stroke=2', lab: '#/median-lab?char=%E6%9C%88&stroke=2'});
  for (const n of r.names) if (n.name !== '横折钩') assert.equal(n.lookedCount, 0, n.name);
  // 月2 按现在的走势重看之后：两类都有记录，没有下一个
  hand('月', {looked: [{stroke: 2, feature: '横折钩', at, sig: '-90 > 钩'}]});
  const done = trends.get().names.find(n => n.name === '横折钩');
  assert.deepEqual([done.lookedCount, done.coveredCount, done.allCovered, done.next], [2, 2, true, null]);
  // 保存优先：保存过的笔即使留着看过的记录也只按保存标
  hand('两', {strokes: [{stroke: 3, feature: '横折钩', points: [[1, 1], [2, 2]], saved_at: at}], looked: [{stroke: 3, feature: '横折钩', at, sig: '0 > -90 > 钩'}]});
  const both = trends.get().names.find(n => n.name === '横折钩');
  assert.deepEqual([both.classes.find(x => x.sig === main).marked, both.classes.find(x => x.sig === main).looked], [['两3', '编9'], ['习1']]);
  // 合并组：组里的笔各按自己的签名比，覆盖数照算
  const merged = trends.merge({name: '横折钩', keys: [main, cut]}).names.find(n => n.name === '横折钩');
  assert.deepEqual([merged.classCount, merged.coveredCount, merged.next, merged.classes[0].looked], [1, 1, null, ['习1', '月2']]);
});

test('字没有人工确认的笔不列：不算笔数、不当样例、不当下一个；只有这种笔又没有记录的类整个不列、只在头上计数；有记录的类留着、标等字确认', () => {
  const {trends, dir} = fresh();
  pass(dir, '月', 'needs_review');
  const handDir = path.join(dir, 'hand-medians');
  fs.mkdirSync(handDir);
  fs.writeFileSync(path.join(handDir, '编.json'), JSON.stringify({schema: 'hand-median-v1', char: '编', strokes: [{stroke: 9, feature: '横折钩', points: [[1, 1], [2, 2]], saved_at: at}]}));
  fs.writeFileSync(path.join(handDir, '两.json'), JSON.stringify({schema: 'hand-median-v1', char: '两', looked: [{stroke: 3, sig: '0 > -90 > 钩'}]}));
  let h = trends.get().names.find(n => n.name === '横折钩');
  const mainClass = () => h.classes.find(c => c.sig === main), cutClass = () => h.classes.find(c => c.sig === cut);
  assert.equal(cutClass(), undefined, '月2 的类只有没有人工确认的笔、又没有记录：不列');
  assert.deepEqual([h.classCount, h.shownClassCount, h.hiddenClasses, h.hiddenStrokes, h.sampleable, h.coveredCount, h.pendingCount, h.blockedCount, h.allCovered, h.next], [2, 1, 1, 1, 4, 1, 1, 1, true, null]);
  assert.deepEqual(mainClass().examples.map(e => `${e.char}${e.stroke}`), ['两3', '习1', '分3', '编9'], '类里只列人工确认过的字的笔');
  assert.equal(mainClass().count, 4);
  pass(dir, '月');
  h = trends.get().names.find(n => n.name === '横折钩');
  assert.deepEqual([h.hiddenClasses, cutClass().pending, cutClass().blocked, cutClass().count, h.next], [0, false, [], 1, {char: '月', stroke: 2, sig: '-90 > 钩', review: '#/review?char=%E6%9C%88&stroke=2', lab: '#/median-lab?char=%E6%9C%88&stroke=2'}]);
  pass(dir, '月', 'needs_review');
  pass(dir, '习', 'needs_review');
  h = trends.get().names.find(n => n.name === '横折钩');
  assert.equal(cutClass(), undefined);
  assert.deepEqual([h.hiddenClasses, h.hiddenStrokes, mainClass().count, mainClass().blocked, h.blockedCount, h.pendingCount, h.next], [1, 1, 3, ['习1'], 2, 1, null]);
  assert.deepEqual(mainClass().examples.map(e => `${e.char}${e.stroke}`), ['两3', '分3', '编9'], '习1 没有人工确认，不当样例');
  assert.deepEqual([h.coveredCount, h.allCovered], [1, true]);
  // 字没有人工确认但看过的笔照标：主类里 习1 看过；只有 月2 的类留着（有记录）、标等字确认，笔数 0、没有样例
  fs.writeFileSync(path.join(handDir, '习.json'), JSON.stringify({schema: 'hand-median-v1', char: '习', looked: [{stroke: 1, feature: '横折钩', at, sig: '0 > -90 > 钩'}]}));
  fs.writeFileSync(path.join(handDir, '月.json'), JSON.stringify({schema: 'hand-median-v1', char: '月', looked: [{stroke: 2, feature: '横折钩', at, sig: '-90 > 钩'}]}));
  h = trends.get().names.find(n => n.name === '横折钩');
  assert.deepEqual([mainClass().looked, mainClass().blocked, mainClass().covered, h.hiddenClasses, cutClass().count, cutClass().examples.length, cutClass().looked, cutClass().covered], [['两3', '习1'], [], true, 0, 0, 0, ['月2'], false]);
  assert.deepEqual([h.lookedCount, h.pendingCount, h.next], [2, 0, null]);
});

test('产物比索引新：改动的字在请求里增量更新进索引（类的划分跟着产物走）；改动太多就报 stale 并起一个后台重建，十分钟内不重复起', () => {
  const {trends, dir, file} = fresh();
  // 两 的产物比索引（2026-12-11 生成）新：内容照旧，但索引的时间要跟上、类不变
  fs.mkdirSync(path.join(dir, 'reviewed'));
  fs.copyFileSync(productFile(root, '两'), path.join(dir, 'reviewed/两.json'));
  const r = trends.get();
  assert.equal(r.stale, false);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).at > '2026-12-11T00:00:00.000Z', true, '索引时间更新到这次请求');
  const h = r.names.find(n => n.name === '横折钩');
  assert.deepEqual(h.classes[0].examples.map(e => `${e.char}${e.stroke}`), ['两3', '分3', '习1', '编9'], '两 的笔仍在原来的类里');
  // 超过 maxSync：报 stale、后台起重建脚本；十分钟内再请求不再起（先让产物又比索引新）
  const later = new Date(Date.now() + 5000); fs.utimesSync(path.join(dir, 'reviewed/两.json'), later, later);
  const calls = [];
  const slow = createStrokeTrends({dataDir: dir, root, maxSync: 0, spawn: (cmd, args, options) => { calls.push([path.basename(args[0]), options.detached]); return {unref() {}}; }});
  const s1 = slow.get();
  assert.equal(s1.stale, true);
  assert.match(s1.reason, /产物改了 \d+ 个字，走势索引正在后台重建，稍后刷新/);
  slow.get();
  assert.equal(calls.length, 1, '十分钟内只起一次');
  assert.deepEqual(calls[0], ['build-stroke-trends.mjs', true]);
});

test('横撇统一归类，原始签名仍用于复看，旧合并组不拆出第二类', () => {
  const {dir, trends, writeIndex, mergesFile} = fresh();
  const shape = Buffer.alloc(100).toString('base64'), otherShape = Buffer.alloc(100, 20).toString('base64');
  writeIndex(index => { index.names['横撇'] = {total: 4, failed: [['大', 1, '缺腿']], sigs: {'直 > 直': [['两', 1, '0 > -90', shape], ['习', 1, '0 > -90', shape], ['分', 2, '0 > -130', otherShape]]}}; });
  fs.writeFileSync(mergesFile, JSON.stringify({schema: MERGES_SCHEMA, groups: [{id: '旧', name: '横撇', signatures: ['0 > -90'], members: []}]}));
  fs.mkdirSync(path.join(dir, 'hand-medians'));
  for (const [char, sig] of [['两', '0 > -90'], ['分', '旧签名']]) {
    fs.writeFileSync(path.join(dir, 'hand-medians', char + '.json'), JSON.stringify({schema: 'hand-median-v1', char, looked: [{stroke: char === '两' ? 1 : 2, sig}]}));
  }
  const n = trends.get().names.find(n => n.name === '横撇');
  assert.equal(n.classCount, 1);
  assert.equal(n.classes[0].sig, '直 > 直');
  assert.equal(n.classes[0].count, 3);
  assert.deepEqual(n.classes[0].looked, ['两1']);
  assert.deepEqual(n.classes[0].stale, ['分2']);
  assert.equal(n.next.char, '分');
  assert.equal(n.failed.length, 1);
});

test('手画外缘的标记：outer_edges 按字+笔号记进 outerMarked 与 outerMarkedCount，与手画中线、看过互相独立', () => {
  const {trends, dir} = fresh();
  const handDir = path.join(dir, 'hand-medians');
  fs.mkdirSync(handDir);
  fs.writeFileSync(path.join(handDir, '两.json'), JSON.stringify({schema: 'hand-median-v1', char: '两', strokes: [], outer_edges: [{stroke: 3, feature: '横折钩', runs: [[[1, 1], [2, 2]]], saved_at: at}]}));
  const h = trends.get().names.find(n => n.name === '横折钩');
  assert.equal(h.outerMarkedCount, 1);
  assert.equal(h.markedCount, 0);
  assert.equal(h.lookedCount, 0);
  assert.deepEqual(h.classes.find(c => c.sig === main).outerMarked, ['两3']);
  assert.deepEqual(h.classes.find(c => c.sig === cut).outerMarked, []);
});
