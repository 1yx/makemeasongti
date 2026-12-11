// 笔名抽审的覆盖（app/lib/stroke-trends-coverage.mjs，OpenSpec folded-stroke-median-sampling）：保存与看过分开标、保存优先；看过记录的签名与现在的签名不同就不算；
// 「下一个没看过的样例」先取没有记录的最少见类、再按码点取第一个样例，两次打开顺序相同；读 hand-medians 时格式不对的文件、没有笔号的条目都不算。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {readHandRecords, entryStatus, withCoverage, SAVED, LOOKED, STALE, UNSEEN} from './stroke-trends-coverage.mjs';

const main = '0 > -90 > 钩', cut = '-90 > 钩';
const e = (char, stroke, sig) => ({char, stroke, sig});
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
