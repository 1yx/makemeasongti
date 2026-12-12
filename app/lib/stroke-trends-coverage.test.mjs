// 笔名抽审的覆盖（app/lib/stroke-trends-coverage.mjs，OpenSpec folded-stroke-median-sampling）：保存与看过分开标、保存优先；看过记录的签名与现在的签名不同就不算；
// 「下一个没看过的样例」先取没有记录的最少见类、再按码点取第一个样例，两次打开顺序相同；读 hand-medians 时格式不对的文件、没有笔号的条目都不算。
// 抽审的样例只取人工确认过的字的笔（用户 2026-12-12：字没有人工确认的多是切分桥本身有问题）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {readHandRecords, readPassingChars, entryStatus, withCoverage, SAVED, LOOKED, STALE, UNSEEN, BLOCKED} from './stroke-trends-coverage.mjs';

const main = '0 > -90 > 钩', cut = '-90 > 钩';
const e = (char, stroke, sig) => ({char, stroke, sig, shape: Buffer.alloc(100)});
const classes = () => [
  {key: main, sig: main, entries: [e('两', 3, main), e('习', 1, main), e('分', 3, main), e('编', 9, main)]},
  {key: cut, sig: cut, entries: [e('月', 2, cut)]},
];

test('保存与看过分开标：同一类里 两3 看过、编9 保存，笔名头上各算一类；保存过的笔即使留了看过记录也按保存算', () => {
  const hand = {saved: new Set(['编#9']), looked: new Map([['两#3', {sig: main, at: '2026-12-11T00:00:00.000Z'}], ['编#9', {sig: main, at: '2026-12-11T00:00:00.000Z'}]])};
  const r = withCoverage(classes(), hand);
  assert.deepEqual([r.classCount, r.savedCount, r.lookedCount, r.coveredCount], [2, 1, 1, 1]);
  assert.deepEqual(r.classes[0].looked, ['两3']);
  assert.deepEqual(r.classes[0].saved, ['编9']);
  assert.deepEqual(r.classes[0].stale, []);
  assert.equal(r.classes[1].covered, false);
  assert.equal(r.allCovered, false);
  assert.equal(entryStatus(e('编', 9, main), hand), SAVED);
});

test('走势变了就不算：看过记录的签名与这一笔现在的签名不同 → 标成需重看、不计入覆盖，「下一个」指向它', () => {
  const hand = {saved: new Set(), looked: new Map([['两#3', {sig: '20 > -90 > 钩', at: null}], ['月#2', {sig: cut, at: null}]])};
  const r = withCoverage(classes(), hand);
  assert.deepEqual(r.classes[0].stale, ['两3']);
  assert.deepEqual(r.classes[0].looked, []);
  assert.equal(r.classes[0].covered, false);
  assert.equal(r.lookedCount, 1, '月2 那一类算看过');
  assert.equal(entryStatus(e('两', 3, main), hand), STALE);
  assert.equal(entryStatus(e('习', 1, main), hand), UNSEEN);
  assert.deepEqual(r.next, {char: '两', stroke: 3, sig: main}, '没有记录的类只有一类时，下一个是它码点最小的样例');
});

test('「下一个没看过的样例」：先取没有记录的类里最少见的，同样少时按签名的字符串顺序，再按码点取第一个样例；顺序稳定；全有记录时为空', () => {
  const none = {saved: new Set(), looked: new Map()};
  const cs = [
    {key: '0 > 钩', sig: '0 > 钩', entries: [e('乙', 1, '0 > 钩'), e('丙', 2, '0 > 钩'), e('乙', 3, '0 > 钩')]},
    {key: '-90 > 钩', sig: '-90 > 钩', entries: [e('丁', 1, '-90 > 钩')]},
    {key: '-100 > 钩', sig: '-100 > 钩', entries: [e('戊', 4, '-100 > 钩')]},
    {key: '0 > -90 > 钩', sig: '0 > -90 > 钩', entries: [e('己', 1, '0 > -90 > 钩'), e('庚', 1, '0 > -90 > 钩'), e('辛', 1, '0 > -90 > 钩')]},
  ];
  const a = withCoverage(cs, none), b = withCoverage([...cs].reverse(), none);
  assert.deepEqual(a.next, {char: '戊', stroke: 4, sig: '-100 > 钩'}, '最少的类是 -90 > 钩、-100 > 钩（各 1 笔），签名字符串顺序 -100… < -90…');
  assert.deepEqual(b.next, a.next, '类的给定顺序不影响结果');
  const partly = withCoverage(cs, {saved: new Set(), looked: new Map([['戊#4', {sig: '-100 > 钩'}], ['己#1', {sig: '0 > -90 > 钩'}]])});
  assert.deepEqual(partly.next, {char: '丁', stroke: 1, sig: '-90 > 钩'}, '有一笔记录的类（0 > -90 > 钩 还剩两笔没看）不再算，下一个是最少见的 -90 > 钩');
  const last = withCoverage(cs, {saved: new Set(), looked: new Map([['戊#4', {sig: '-100 > 钩'}], ['己#1', {sig: '0 > -90 > 钩'}], ['丁#1', {sig: '-90 > 钩'}]])});
  assert.deepEqual(last.next, {char: '丙', stroke: 2, sig: '0 > 钩'}, '剩下 0 > 钩 一类，取码点最小的样例（丙 U+4E19 在 乙 U+4E59 之前；丙2 而不是同字的别的笔）');
  const all = withCoverage(cs, {saved: new Set(['乙#1']), looked: new Map([['戊#4', {sig: '-100 > 钩'}], ['己#1', {sig: '0 > -90 > 钩'}], ['丁#1', {sig: '-90 > 钩'}]])});
  assert.equal(all.next, null);
  assert.equal(all.allCovered, true);
  assert.deepEqual([all.classCount, all.coveredCount, all.savedCount, all.lookedCount], [4, 4, 1, 3]);
  assert.equal(withCoverage([], none).allCovered, false, '没有类不算完成');
});

test('读 hand-medians：保存的笔与看过记录按「字#笔号」收；格式不对的文件、没有笔号的条目不算；没有目录时是空的', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hand-records-'));
  try {
    const empty = readHandRecords(dir);
    assert.equal(empty.saved.size + empty.looked.size, 0);
    fs.mkdirSync(path.join(dir, 'hand-medians'));
    const w = (f, o) => fs.writeFileSync(path.join(dir, 'hand-medians', f), typeof o === 'string' ? o : JSON.stringify(o));
    w('编.json', {schema: 'hand-median-v1', char: '编', strokes: [{stroke: 9, feature: '横折钩'}, {feature: '横'}], looked: [{stroke: 3, feature: '竖', sig: '-90', at: '2026-12-11T00:00:00.000Z'}]});
    w('两.json', {schema: 'hand-median-v1', strokes: '坏了', looked: [{stroke: 3, sig: null}, {sig: 'x'}]});
    w('坏.json', {schema: '别的', strokes: [{stroke: 1}], looked: [{stroke: 1}]});
    w('断.json', '{"schema": "hand-median-v1", "strokes": [');
    w('说明.txt', '不是 json');
    const r = readHandRecords(dir);
    assert.deepEqual([...r.saved], ['编#9']);
    assert.deepEqual([...r.looked.keys()], ['两#3', '编#3'], '文件里没写 char 时用文件名；按文件名顺序');
    assert.deepEqual(r.looked.get('两#3'), {sig: null, at: null, feature: null});
    assert.deepEqual(r.looked.get('编#3'), {sig: '-90', at: '2026-12-11T00:00:00.000Z', feature: '竖'});
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('抽审样例只取字本身通过的笔：字没有人工确认的笔标成「字未确认」、不当下一个；只有这种笔又没有记录的类等字确认，不碍「全部看过」；有记录的照标', () => {
  const none = {saved: new Set(), looked: new Map()};
  const cs = [
    {key: '甲', sig: '甲', entries: [e('乙', 1, '甲'), e('丙', 2, '甲')]},
    {key: '乙类', sig: '乙类', entries: [e('丁', 1, '乙类')]},
    {key: '丙', sig: '丙', entries: [e('戊', 4, '丙')]},
  ];
  const passing = new Set(['丙', '戊']);
  const r = withCoverage(cs, none, {passing});
  assert.deepEqual([r.classes[0].blocked, r.classes[1].blocked, r.classes[2].blocked], [['乙1'], ['丁1'], []]);
  assert.deepEqual([r.classes[0].entries.find(x => x.char === '乙').open, r.classes[0].entries.find(x => x.char === '丙').open], [false, true]);
  assert.deepEqual([r.classes[0].pending, r.classes[1].pending, r.classes[2].pending], [false, true, false]);
  assert.deepEqual([r.classCount, r.coveredCount, r.pendingCount, r.blockedCount, r.allCovered], [3, 0, 1, 2, false]);
  assert.equal(entryStatus(e('乙', 1, '甲'), none, passing), BLOCKED);
  assert.deepEqual(r.next, {char: '戊', stroke: 4, sig: '丙'}, '能抽的类里最少见的 丙（1 笔），取它的样例；乙类 等字确认，不排');
  const mid = withCoverage(cs, {saved: new Set(), looked: new Map([['戊#4', {sig: '丙'}]])}, {passing});
  assert.deepEqual(mid.next, {char: '丙', stroke: 2, sig: '甲'}, '甲 里能抽的只有 丙2');
  const done = withCoverage(cs, {saved: new Set(), looked: new Map([['戊#4', {sig: '丙'}], ['丙#2', {sig: '甲'}]])}, {passing});
  assert.deepEqual([done.allCovered, done.next, done.pendingCount, done.coveredCount], [true, null, 1, 2]);
  // 缺省不看验收：都算样例
  const all = withCoverage(cs, none);
  assert.deepEqual([all.pendingCount, all.blockedCount, all.next], [0, 0, {char: '戊', stroke: 4, sig: '丙'}], '不看验收时 乙类、丙 各 1 笔，签名字符串顺序 丙 < 乙类');
  // 字没有人工确认但已有记录的笔照标：看过、保存
  const rec = withCoverage(cs, {saved: new Set(['丁#1']), looked: new Map([['乙#1', {sig: '甲'}]])}, {passing});
  assert.deepEqual([rec.classes[0].looked, rec.classes[0].blocked, rec.classes[0].covered, rec.classes[1].saved, rec.classes[1].blocked, rec.classes[1].pending, rec.classes[1].covered], [['乙1'], [], false, ['丁1'], [], false, false]);
  assert.equal(rec.pendingCount, 0);
});

test('读验收记录：决定是 reviewed_pass、automatic_pass 且带确认的字才算人工确认过；只自动通过、没有确认的不算；needs_review、别的决定、坏文件不算；文件名是码点十六进制、没写 char 时按它还原', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'passing-'));
  try {
    assert.equal(readPassingChars(dir).size, 0, '没有 reviews 目录');
    fs.mkdirSync(path.join(dir, 'reviews'));
    const w = (f, o) => fs.writeFileSync(path.join(dir, 'reviews', f), typeof o === 'string' ? o : JSON.stringify(o));
    w('4e24.json', {char: '两', decision: 'automatic_pass', confirmed: true});  // 两：自动通过、人工确认过
    w('4e60.json', {decision: 'reviewed_pass', confirmed: true});             // 习 U+4E60：没写 char，按文件名的码点还原
    w('4e2a.json', {decision: 'automatic_pass'});                             // 个 U+4E2A：只自动通过、没有确认，不算
    w('6708.json', {char: '月', decision: 'needs_review', confirmed: true});
    w('672d.json', {char: '有', decision: 'skipped'});
    w('别的.json', {decision: 'automatic_pass'});                            // 文件名不是码点、也没写 char：不算
    w('断.json', '{"decision": "automatic_pass"');
    assert.deepEqual([...readPassingChars(dir)].sort(), ['两', '习'], '按码点：两 U+4E24 在 习 U+4E60 之前；个 没有确认不算');
    w('4e24.json', {char: '两', decision: 'needs_review', confirmed: true});
    assert.deepEqual([...readPassingChars(dir)].sort(), ['习'], '每次现读，决定变了就跟着变');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('类内最远点取样：近似笔由同类标准覆盖，远笔需要单独抽，别类样例不能覆盖', () => {
  const shape = x => { const buf = Buffer.alloc(100); for (let k = 4; k < 100; k += 4) buf.writeInt16LE(x, k); return buf; };
  const entry = (char, structure, x) => ({char, stroke: 1, sig: structure, structure, shape: shape(x)});
  const cs = [
    {key: '直', entries: [entry('甲', '直', 0), entry('乙', '直', 100), entry('丙', '直', 1200)]},
    {key: '曲', entries: [entry('丁', '曲', 0)]},
  ];
  const hand = {saved: new Set(['甲#1']), looked: new Map()};
  assert.equal(withCoverage(cs, hand).next.char, '丁');
  hand.saved.add('丁#1');
  assert.equal(withCoverage(cs, hand).next.char, '丙');
  hand.saved.add('丙#1');
  assert.equal(withCoverage(cs, hand).allCovered, true);
});
