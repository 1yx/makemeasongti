// 模板中线对应只按轮廓量比较（OpenSpec template-correspondence-style-gap-allowance，名称是立题时的）：
//  ① 模板中线现量：计 的 十、汇 的 氵 的模板中线不是来源产物里现存的，而是按轮廓量的规则从该笔轮廓量的，各点在本笔内；迁移成功
//  ② 来源刷新前后结果相同：把来源候选的中线换成按轮廓量重算的（像刷新脚本那样记 median_replaced）再建模板，模板中线与迁移结果（对应的区域、各笔方向）不变
//  ③ 门槛不放宽：模板中线整体挪远 300 单位被代价门槛拒绝，门槛仍是部件尺度的 7.5%，说明里没有容差
//  ④ 缩小的迁移对照（目录顺序前 10 个目标，scripts/production/template-transfer-regression.mjs）对改动前的基线
//     （app/test/fixtures/template-transfer-baseline-sample.json）：成功与否翻转的只有列明的，对应与方向不同的为 0
// 三个来源的候选冻结在 app/test/fixtures/template-style-gap-<字>-candidate.json（2026-12-10 的 data/auto），在内存里当作已人工确认。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {extract, endpointsFor} from '../lib/bridge-core.mjs';
import {applyComponentBridge} from '../lib/bridges/left-ren-template.mjs';
import {outlineMedianForStroke} from '../lib/bridges/outline-median.mjs';
import {containsPoint} from '../lib/bridges/crossing-bands.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url)), dir = path.join(root, 'data');
const fixture = char => JSON.parse(fs.readFileSync(new URL(`./fixtures/template-style-gap-${char}-candidate.json`, import.meta.url), 'utf8'));
const pairs = [['计', '什', 1, '十', ['横', '竖']], ['汇', '汁', 0, '氵', ['平点', '平点', '提']]];

// 内存里的「已人工确认」：来源的候选与审查记录换成给的候选，其余读取照常
function harness(candidate) {
  const ctx = createContext(root, dir), read = ctx.read, records = new Map();
  ctx.read = file => records.get(file) ?? read(file);
  const candidates = createCandidates(ctx, {});
  candidate.revision = 'fixture';
  records.set(ctx.files(candidate.char, 'auto'), candidate);
  records.set(ctx.files(candidate.char, 'reviews'), {decision: 'reviewed_pass', confirmed: true, glyph_sha256: ctx.hash(JSON.stringify(candidate.glyph)), revision: candidate.revision});
  records.set(path.join(dir, 'reviewed', candidate.char + '.json'), candidate.glyph);
  return candidates;
}
// 像刷新脚本那样把中线换成按轮廓量重算的，并记下换过的笔
const refreshed = c => {
  const lines = c.glyph.medians.map((m, i) => outlineMedianForStroke(c.glyph.strokes[i], c.sequence?.[i]?.[0], m).line ?? m);
  return {...c, glyph: {...c.glyph, medians: lines}, median_source: 'outline-legs-v1', median_replaced: lines.flatMap((m, i) => m !== c.glyph.medians[i] ? [i + 1] : [])};
};
async function transfer(candidates, source, target, slot, template = candidates.componentFor(target, source, slot)) {
  const targetInput = {...await candidates.inputFor(target), cut_style: 'straight'};
  const native = endpointsFor(targetInput).bridges, base = extract(targetInput, native);
  const notes = [];
  const match = applyComponentBridge(targetInput, native, template, base, notes);
  return {template, match, notes: notes.map(n => `${n.stage}：${n.detail}`)};
}

test('① 模板中线现量：不取来源产物现存的中线，各点在本笔内；迁移成功', async () => {
  for (const [source, target, slot, component, names] of pairs) {
    const c = fixture(source), candidates = harness(c);
    const {template, match, notes} = await transfer(candidates, source, target, slot);
    assert.equal(template.component, component);
    assert.deepEqual(template.names, names);
    // 模板第 k 条中线对应来源的第 k 笔（部件在书写顺序的最前或最后）
    const start = slot === 0 ? 0 : c.glyph.medians.length - names.length;
    template.medians.forEach((m, k) => {
      const stroke = c.glyph.strokes[start + k];
      assert.ok(m.every(p => containsPoint(stroke, p)), `${source} 第${start + k + 1}笔 ${names[k]} 的模板中线有点在本笔外：${JSON.stringify(m)}`);
      assert.ok(JSON.stringify(m) !== JSON.stringify(c.glyph.medians[start + k]), `${source} 第${start + k + 1}笔 ${names[k]} 的模板中线应与产物里现存的不同`);
    });
    assert.ok(match, `${source}→${target} 应成功：${notes.join('；')}`);
    assert.deepEqual(match.order.length, names.length);
  }
});

test('② 来源刷新前后结果相同', async () => {
  for (const [source, target, slot] of pairs) {
    const c = fixture(source);
    const a = await transfer(harness(c), source, target, slot);
    const b = await transfer(harness(refreshed(c)), source, target, slot);
    assert.ok(a.match && b.match, `${source}→${target} 两遍都应成功：${b.notes.join('；')}`);
    assert.deepEqual(b.template.medians, a.template.medians, `${source}→${target} 模板中线`);
    assert.deepEqual(b.match.order, a.match.order, `${source}→${target} 对应的区域`);
    assert.deepEqual(b.match.reversed, a.match.reversed, `${source}→${target} 各笔方向`);
    assert.equal(b.match.costRatio, a.match.costRatio);
  }
});

test('③ 门槛不因画法放宽', async () => {
  const c = fixture('计'), candidates = harness(c);
  const [, target, slot] = pairs[0];
  const {template} = await transfer(candidates, '计', target, slot);
  const notes = [];
  const targetInput = {...await candidates.inputFor(target), cut_style: 'straight'};
  const native = endpointsFor(targetInput).bridges, base = extract(targetInput, native);
  const match = applyComponentBridge(targetInput, native, {...template, medians: template.medians.map(m => m.map(([x, y]) => [x + 300, y + 300]))}, base, notes);
  assert.equal(match, null);
  const cost = notes.map(n => n.detail).find(d => /中线对应代价/.test(d));
  assert.ok(cost, notes.map(n => n.detail).join('；'));
  // 说明里是「代价 … 超过 …」，门槛是部件尺度的 7.5%（计→什 的 十：1132.5×0.075＝84.9），没有容差
  assert.match(cost, /^中线对应代价 [\d.]+ 超过 84\.9$/);
  assert.ok(!/容差/.test(notes.map(n => n.detail).join('；')));
});

test('④ 缩小的迁移对照对改动前的基线：翻转的只有列明的，对应与方向不同为 0', () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'template-regression-')), 'report.json');
  const stdout = execFileSync(process.execPath, [path.join(root, 'scripts/production/template-transfer-regression.mjs'), '--n', '10', '--per', '1', '--json', out, '--baseline', 'app/test/fixtures/template-transfer-baseline-sample.json'], {cwd: root, encoding: 'utf8', maxBuffer: 1 << 26});
  // 上游的 svg 工具遇到曲线命令会往 stdout 打一个 C，只认 JSON 行
  const lines = stdout.split('\n').filter(l => l.startsWith('{'));
  const summary = JSON.parse(lines[0]), cmp = JSON.parse(lines[1]);
  const baseline = JSON.parse(fs.readFileSync(new URL('./fixtures/template-transfer-baseline-sample.json', import.meta.url), 'utf8'));
  assert.equal(summary.pairs, baseline.rows.length);
  assert.equal(cmp.orderOrReversedDiff, 0, lines.slice(2).join('\n'));
  assert.equal(cmp.sameChanged, 0);
  // 与产物逐笔相同的对数不减
  assert.ok(summary.sameProduct.same >= baseline.summary.sameProduct.same, JSON.stringify(summary.sameProduct));
  // 这 10 个目标里没有成功与否翻转的（抑→仰 不在里面，400 对抽样里它由拒变通）
  assert.equal(cmp.becameOk, 0); assert.equal(cmp.becameFail, 0);
  assert.equal(lines.length, 2, lines.slice(2).join('\n'));
});
