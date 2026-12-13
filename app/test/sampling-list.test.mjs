// 取样清单脚本（scripts/production/sampling-list.mjs，OpenSpec folded-stroke-median-sampling 任务 1.3）：读临时目录里的索引与 hand-medians，
// 没有记录的类排前面（最少的在前），每类的样例按码点序，保存与看过分开标，看过但签名变了的不算，「下一个没看过的样例」与 lib 一致；
// 索引按旧规则生成时给出提示；没有这个笔名、没有索引时报错退出；字没有人工确认的笔标成「字未确认」、不算样例，只有这种笔的类等字确认。索引用 15 个字在临时目录里生成，仓库数据不动。
import test from 'node:test';
import {trendsDataDir, pinYueTwo, TRENDS_CHARS} from './helpers/trends-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {buildStrokeTrendsIndex, trendRulesHash} from '../lib/stroke-trends-index.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const script = path.join(root, 'scripts/production/sampling-list.mjs');
const main = '直 > 直 > 钩', cut = '直 > 钩';
let dir, template;

const run = (...args) => spawnSync(process.execPath, [script, ...args], {cwd: root, encoding: 'utf8'});

test.before(() => {
  template = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-sampling-template-'));
  buildStrokeTrendsIndex({root, dataDir: trendsDataDir(root), outDir: path.join(template, 'stroke-trends'), chars: TRENDS_CHARS, at: '2026-12-11T00:00:00.000Z'});
  { const file = path.join(template, 'stroke-trends', 'index.json'), index = JSON.parse(fs.readFileSync(file, 'utf8')); pinYueTwo(index); fs.writeFileSync(file, JSON.stringify(index)); }
});

function fresh() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-sampling-'));
  fs.mkdirSync(path.join(dir, 'stroke-trends'));
  fs.copyFileSync(path.join(template, 'stroke-trends', 'index.json'), path.join(dir, 'stroke-trends', 'index.json'));
  for (const c of '两习月木分各来未大元口国主编纵') pass(c);
  return dir;
}
const hex = c => c.codePointAt(0).toString(16);
// 验收记录：决定是 automatic_pass 的字通过
const pass = (char, decision = 'automatic_pass') => {
  fs.mkdirSync(path.join(dir, 'reviews'), {recursive: true});
  fs.writeFileSync(path.join(dir, 'reviews', hex(char) + '.json'), JSON.stringify({char, decision, confirmed: true}));
};
const hand = (char, strokes, looked) => {
  fs.mkdirSync(path.join(dir, 'hand-medians'), {recursive: true});
  fs.writeFileSync(path.join(dir, 'hand-medians', `${char}.json`), JSON.stringify({schema: 'hand-median-v1', char, strokes, looked}));
};

test('横折钩：含 编9（保存）与 两3（看过）的类排在没有记录的类之后，月2 看过但签名变了不算；下一个是 月2', () => {
  fresh();
  hand('编', [{stroke: 9, feature: '横折钩', points: [[1, 1], [2, 2]], saved_at: '2026-12-11T00:00:00.000Z'}], []);
  hand('两', [], [{stroke: 3, feature: '横折钩', at: '2026-12-11T00:00:00.000Z', sig: '0 > -90 > 钩'}]);
  hand('月', [], [{stroke: 2, feature: '横折钩', at: '2026-12-11T00:00:00.000Z', sig: '20 > -90 > 钩'}]);
  const out = path.join(dir, 'list.json');
  const r = run('横折钩', '--data', dir, '--json', out, '--base', 'http://x/');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '', '索引按当前规则生成，没有提示');
  const j = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(j.rules, trendRulesHash(root));
  assert.deepEqual([j.classCount, j.coveredCount, j.savedCount, j.lookedCount, j.allCovered], [2, 1, 1, 1, false]);
  assert.equal(j.classes[0].sig, cut, '没有记录的类（月2 的看过签名对不上）排前面');
  assert.deepEqual(j.classes[0].stale, ['月2']);
  assert.equal(j.classes[1].sig, main);
  assert.deepEqual(j.classes[1].saved, ['编9']);
  assert.deepEqual(j.classes[1].looked, ['两3']);
  assert.deepEqual(j.next, {char: '月', stroke: 2, sig: '-90 > 钩'});
  assert.match(r.stdout, /^横折钩：人工确认过的字里 5 笔，2 类；相似度覆盖 1 类（保存 1、看过 1），待取样 1 类；另有 0 类、0 笔的字没有人工确认，不列/m);
  assert.match(r.stdout, /下一个没看过的样例：月2 +http:\/\/x\/#\/median-lab\?char=%E6%9C%88&stroke=2/);
  assert.match(r.stdout, /「直 > 直 > 钩」 4 笔 +记录：保存 编9、看过 两3/);
  assert.match(r.stdout, /月2 看过但走势变了/);
  assert.match(r.stdout, /两3 看过(?! +http)/, '类里第一个没看的样例才带链接');
});

test('样例条数：缺省每类 3 个，--samples 1 只列 1 个并提示还有几笔，--all 列出全部；按码点序', () => {
  fresh();
  const go = extra => { const r = run('横折钩', '--data', dir, '--json', path.join(dir, 'l.json'), ...extra); assert.equal(r.status, 0, r.stderr); return {stdout: r.stdout, samples: JSON.parse(fs.readFileSync(path.join(dir, 'l.json'), 'utf8')).classes.find(c => c.sig === main).samples}; };
  const three = go([]), one = go(['--samples', '1']), all = go(['--all']);
  assert.deepEqual(three.samples.map(s => `${s.char}${s.stroke}`), ['两3', '分3', '习1'], '优先取形状不同的代表笔');
  assert.match(three.stdout, /…还有 1 笔（--all 列出全部）/);
  assert.deepEqual(one.samples.map(s => `${s.char}${s.stroke}`), ['两3']);
  assert.match(one.stdout, /…还有 3 笔（--all 列出全部）/);
  assert.deepEqual(all.samples.map(s => `${s.char}${s.stroke}`), ['两3', '习1', '分3', '编9']);
  assert.doesNotMatch(all.stdout, /--all 列出全部/);
});

test('索引按旧规则生成时提示先重建，仍列出；没有这个笔名、没有索引、不带笔名时报错退出', () => {
  fresh();
  const file = path.join(dir, 'stroke-trends', 'index.json');
  const index = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({...index, rules: '000000000000.00000000'}));
  const stale = run('横折钩', '--data', dir);
  assert.equal(stale.status, 0);
  assert.match(stale.stderr, /注意：索引按旧规则 000000000000\.00000000 生成[\s\S]*build-stroke-trends\.mjs/);
  assert.match(stale.stdout, /横折钩：人工确认过的字里 5 笔，2 类/);
  const missing = run('没有这个笔名', '--data', dir);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /没有「没有这个笔名」这个笔名/);
  const noName = run('--data', dir);
  assert.equal(noName.status, 2);
  assert.match(noName.stderr, /用法：/);
  fs.unlinkSync(file);
  const none = run('横折钩', '--data', dir);
  assert.equal(none.status, 1);
  assert.match(none.stderr, /还没有走势索引[\s\S]*build-stroke-trends\.mjs/);
});

test('字没有人工确认的笔不列：不算笔数、不当样例、不当下一个；只有这种笔又没有记录的类整个不列、只在汇总里计数；有记录的类留着、标等字确认', () => {
  fresh();
  hand('编', [{stroke: 9, feature: '横折钩', points: [[1, 1], [2, 2]], saved_at: '2026-12-11T00:00:00.000Z'}], []);
  hand('两', [], [{stroke: 3, feature: '横折钩', at: '2026-12-11T00:00:00.000Z', sig: '0 > -90 > 钩'}]);
  const out = path.join(dir, 'list.json');
  const go = () => { const r = run('横折钩', '--data', dir, '--json', out); assert.equal(r.status, 0, r.stderr); return {stdout: r.stdout, j: JSON.parse(fs.readFileSync(out, 'utf8'))}; };
  let {stdout, j} = go();
  assert.deepEqual([j.sampleable, j.classCount, j.hidden, j.classCount - j.hidden.classes, j.classes.length], [5, 2, {classes: 0, strokes: 0}, 2, 2]);
  assert.deepEqual(j.classes.find(c => c.sig === main).samples.slice(0, 3).map(s => s.char + s.stroke + s.status), ['两3看过', '习1没看', '分3没看']);
  // 月 没有人工确认、又没有记录：它的类不列，只在汇总里计数；能抽的类都有记录，没有下一个
  pass('月', 'needs_review');
  ({stdout, j} = go());
  assert.deepEqual([j.hidden, j.pendingCount, j.blockedCount, j.allCovered, j.next, j.classes.map(c => c.sig)], [{classes: 1, strokes: 1}, 1, 1, true, null, [main]]);
  assert.match(stdout, /人工确认过的字里 4 笔，1 类；相似度覆盖 1 类（保存 1、看过 1），待取样 0 类；另有 1 类、1 笔的字没有人工确认，不列/);
  assert.doesNotMatch(stdout, /月2/);
  // 字没有人工确认但看过的笔照标：月2 的类留着（有记录）、标等字确认，笔数 0、没有样例
  hand('月', [], [{stroke: 2, feature: '横折钩', at: '2026-12-11T00:00:00.000Z', sig: '-90 > 钩'}]);
  ({stdout, j} = go());
  const cutClass = j.classes.find(c => c.sig === cut);
  assert.deepEqual([j.hidden, cutClass.count, cutClass.samples.length, cutClass.looked, j.classCount - j.hidden.classes], [{classes: 0, strokes: 0}, 0, 0, ['月2'], 2]);
  assert.match(stdout, /「直 > 钩」 0 笔 +等字确认：看过 月2/);
  // 类里还有能抽的笔时：没确认的笔不当样例，点明另有几笔不列
  pass('月');
  pass('习', 'needs_review');
  fs.rmSync(path.join(dir, 'hand-medians', '月.json'));
  ({stdout, j} = go());
  const mainClass = j.classes.find(c => c.sig === main);
  assert.deepEqual(mainClass.samples.slice(0, 3).map(s => s.char + s.stroke + s.status), ['两3看过', '分3没看', '编9保存'], '习1 没有人工确认，不当样例');
  assert.deepEqual([mainClass.count, mainClass.blocked], [3, ['习1']]);
  assert.match(stdout, /「直 > 直 > 钩」 3 笔（另有 1 笔的字没有人工确认，不列） +记录：保存 编9、看过 两3/);
});

test('没有人工确认过的字：一个类都不列，只在汇总里计数，没有下一个', () => {
  fresh();
  fs.rmSync(path.join(dir, 'reviews'), {recursive: true});
  const r = run('横折钩', '--data', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /人工确认过的字里 0 笔，0 类；相似度覆盖 0 类（保存 0、看过 0），待取样 0 类；另有 2 类、5 笔的字没有人工确认，不列/);
  assert.match(r.stdout, /能抽的类都有记录了，还有 2 类等字确认/);
});
