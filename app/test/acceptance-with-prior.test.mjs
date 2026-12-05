// 自动验收＋已登记逐笔先验：关闭时与原判定逐字段相同；report 只附结论；enforce 下先验通过解除软原因、不符进复核、规则命中与人工退回仍优先。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {createContext} from '../server/context.mjs';
import {judgeAcceptance, CRITERION_VERSION} from '../lib/bridges/acceptance-judgment.mjs';
import {judgeWithPrior, applyStrokePrior} from '../lib/acceptance-with-prior.mjs';
import {loadStrokePriors, verifyStrokePrior} from '../lib/stroke-prior.mjs';
import {measure, rasterize} from '../../scripts/technical-validation/raster-node.mjs';
import {skeleton} from '../lib/bridges/skeleton.mjs';

const root = new URL('../../', import.meta.url).pathname;
const sha = value => createHash('sha256').update(value).digest('hex');
const read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const code = char => char.codePointAt(0).toString(16);
const pass = {verdict: 'pass', strokes: []}, fail = {verdict: 'fail', strokes: [{stroke: 4, verdict: 'wrong', missing: {from: 0.08, to: 0.4, to_stroke: 5, share: 0.7}, foreign: null, median: null}, {stroke: 5, verdict: 'wrong', missing: {from: 0.85, to: 1, to_stroke: 4, share: 0.8}, foreign: null, median: null}]};

test('先验关闭（off）时 judgeWithPrior 与 judgeAcceptance 逐字段相同', () => {
  const candidate = read('data/auto/7fa4.json');
  const input = {char: '群', glyph: candidate.glyph, sequence: candidate.sequence, geometry: candidate.geometry, reasons: candidate.reasons,
    log: candidate.log, reference: read('vendor/makemeahanzi-medians/群.json').medians, guide: candidate.guide, revision: candidate.revision, atoms: skeleton('群', read('data/catalog.json').models)};
  const direct = judgeAcceptance(input), wrapped = judgeWithPrior(input, {mode: 'off', prior: {priors: {}}});
  const strip = ({prior, ...rest}) => rest;
  assert.deepEqual(strip(wrapped), direct);
  assert.equal(wrapped.prior ?? null, null, '什么都不命中时返回的就是共享判定原对象');
  const reported = judgeWithPrior(input, {mode: 'report', prior: null});
  assert.deepEqual(strip(reported), direct, 'report 模式不算先验时也不改结论');
});

test('applyStrokePrior：先验通过只在 enforce 下解除软原因，规则命中、缺证据与阻断仍照旧；不符进复核；report 不改结论', () => {
  const candidate = read('data/auto/7fa4.json');
  const input = {char: '群', glyph: candidate.glyph, sequence: candidate.sequence, geometry: candidate.geometry, reasons: ['uncertain_stroke_correspondence'],
    log: candidate.log, reference: read('vendor/makemeahanzi-medians/群.json').medians, guide: candidate.guide, revision: candidate.revision, atoms: skeleton('群', read('data/catalog.json').models)};
  const judgment = judgeAcceptance(input);
  assert.ok(judgment.soft.includes('uncertain_stroke_correspondence'));
  const enforced = applyStrokePrior(judgment, pass, 'enforce');
  assert.equal(enforced.verdict, 'machine_pass');
  assert.equal(enforced.requires_review, false);
  assert.equal(enforced.prior_satisfied, true);
  assert.ok(enforced.soft.includes('uncertain_stroke_correspondence'), '软原因保留作出处');
  assert.ok(!enforced.soft.includes('stroke_playback_review'));
  assert.deepEqual(enforced.blocking, judgment.blocking);
  const reported = applyStrokePrior(judgment, pass, 'report');
  assert.equal(reported.verdict, judgment.verdict);
  assert.equal(reported.requires_review, judgment.requires_review);
  assert.equal(reported.prior, pass);
  // 规则命中（按笔名的几何检查）仍要人工。
  const withRule = {...judgment, soft: ['uncertain_stroke_correspondence', 'stroke_playback_review'], suspect_strokes: [3], stroke_checks: [{stroke: 3, rule: '横画倾斜', detail: 'x'}], requires_review: true, verdict: 'needs_review'};
  assert.equal(applyStrokePrior(withRule, pass, 'enforce').verdict, 'needs_review');
  assert.deepEqual(applyStrokePrior(withRule, pass, 'enforce').suspect_strokes, [3]);
  // 只有按参考中线比出来的可疑笔时，先验通过即解除。
  const medianOnly = {...judgment, soft: ['uncertain_stroke_correspondence', 'stroke_playback_review'], suspect_strokes: [5], stroke_checks: [], requires_review: true, verdict: 'needs_review'};
  assert.equal(applyStrokePrior(medianOnly, pass, 'enforce').verdict, 'machine_pass');
  // 缺几何、缺日志等证据时仍不放行；只缺参考中线（reference_or_guide）时先验可以顶上。
  const noGeometry = {...judgment, missing_evidence: ['geometry'], verdict: 'insufficient'};
  assert.equal(applyStrokePrior(noGeometry, pass, 'enforce').verdict, 'needs_review');
  const noReference = {...judgment, missing_evidence: ['reference_or_guide'], soft: ['uncertain_stroke_correspondence'], requires_review: true, verdict: 'needs_review'};
  assert.equal(applyStrokePrior(noReference, pass, 'enforce').verdict, 'machine_pass');
  // 不符：逐笔检查带笔号与缺段，进复核。
  const failed = applyStrokePrior(judgment, fail, 'enforce');
  assert.equal(failed.verdict, 'needs_review');
  assert.deepEqual(failed.stroke_checks.slice(-2).map(check => [check.stroke, check.rule]), [[4, '先验不符'], [5, '先验不符']]);
  assert.match(failed.stroke_checks.at(-1).detail, /缺段 85%–100%，落在第 4 笔/);
  assert.ok([4, 5].every(stroke => failed.suspect_strokes.includes(stroke)));
  // 阻断原因存在时先验不改结论。
  const blocked = {...judgment, blocking: ['composite_difference'], verdict: 'needs_review'};
  assert.equal(applyStrokePrior(blocked, pass, 'enforce').verdict, 'needs_review');
});

async function freePort() { const probe = net.createServer(); await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); }); const port = probe.address().port; await new Promise(resolve => probe.close(resolve)); return port; }

test('隔离服务：enforce 下仅软原因的候选经先验通过后自动落盘，人工退回不被覆盖，对调的笔进复核；report 模式不改状态', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-stroke-prior-api-'));
  const context = createContext(root, dir);
  const catalog = context.catalog;
  // 来源：女、口、子 三个已验收字，给 如（女＋口）与 好（女＋子）提供全部部件的实例。
  const sources = ['女', '口', '子'];
  fs.mkdirSync(path.join(dir, 'reviews'));
  fs.mkdirSync(path.join(dir, 'reviewed'));
  for (const char of sources) {
    const glyph = read('data/reviewed/' + char + '.json');
    fs.writeFileSync(path.join(dir, 'reviewed', char + '.json'), JSON.stringify(glyph));
    fs.writeFileSync(path.join(dir, 'reviews', code(char) + '.json'), JSON.stringify({char, decision: 'reviewed_pass', confirmed: true, glyph_sha256: sha(JSON.stringify(glyph))}));
  }
  const priors = loadStrokePriors(dir, {root, rebuild: true});
  assert.ok(priors && Object.keys(priors.index.components).length >= 3, '缺失时经脚本在隔离目录构建');
  // 目标：如 的正确产物（来自已验收产物）与一份第 4、5 笔对调的 好。
  const candidateOf = (char, glyph) => {
    const input = read('data/font-inputs/' + code(char) + '.json');
    const geometry = measure(glyph.strokes, rasterize([input.path], 1024), glyph.medians, 1024);
    const base = read('data/auto/' + code(char) + '.json');
    return {char, expected_count: catalog.characters[char].count, path: input.path, hash: input.hash, glyph, bridges: [], order: [], reversed: [], raw: [],
      sequence: catalog.characters[char].sequence, guide: base.guide ?? null, log: base.log ?? [], geometry, measurement_source: 'browser',
      source: {catalog: catalog.source, catalog_hash: context.catalogHash, algorithm_hash: context.algorithmHash, left_ren_template: null},
      revision: 'test-' + char, status: 'needs_review', reasons: ['uncertain_stroke_correspondence'], method: 'test'};
  };
  const right = read('data/reviewed/如.json'), swapped = JSON.parse(JSON.stringify(read('data/reviewed/好.json')));
  [swapped.strokes[3], swapped.strokes[4]] = [swapped.strokes[4], swapped.strokes[3]];
  [swapped.medians[3], swapped.medians[4]] = [swapped.medians[4], swapped.medians[3]];
  fs.mkdirSync(path.join(dir, 'auto'));
  fs.writeFileSync(path.join(dir, 'auto', code('如') + '.json'), JSON.stringify(candidateOf('如', right)));
  fs.writeFileSync(path.join(dir, 'auto', code('好') + '.json'), JSON.stringify(candidateOf('好', swapped)));
  // 好 另有一条人工退回：任何模式都不能把它自动落盘。
  fs.writeFileSync(path.join(dir, 'reviews', code('好') + '.json'), JSON.stringify({char: '好', decision: 'needs_review', confirmed: true, reason: '第 4、5 笔对调', glyph_sha256: sha(JSON.stringify(swapped))}));
  const servers = {};
  for (const mode of ['enforce', 'report']) {
    const port = await freePort(), base = 'http://127.0.0.1:' + port;
    const child = spawn(process.execPath, ['app/server/index.mjs'], {env: {...process.env, PORT: String(port), DATA_DIR: dir, STROKE_PRIOR: mode}, stdio: ['ignore', 'pipe', 'pipe']});
    await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', code2 => reject(Error('Server exited ' + code2))); child.stdout.once('data', resolve); });
    servers[mode] = {child, base, call: async (route, body) => { const response = await fetch(base + route, body ? {method: 'POST', headers: {'Content-Type': 'application/json', Origin: base}, body: JSON.stringify(body)} : undefined); return {status: response.status, value: await response.json()}; }};
  }
  try {
    const enforce = servers.enforce.call;
    assert.equal((await enforce('/api/prior/recheck', {chars: ''})).status, 400);
    const first = await enforce('/api/prior/recheck', {chars: '如好'});
    assert.equal(first.status, 200, JSON.stringify(first.value));
    assert.equal(first.value.mode, 'enforce');
    const [ru, hao] = first.value.results;
    assert.equal(ru.status, 'machine_pass', JSON.stringify(first.value));
    assert.equal(ru.prior, 'pass');
    assert.equal(ru.review, 'automatic_pass');
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'reviews', code('如') + '.json'), 'utf8'));
    assert.equal(saved.decision, 'automatic_pass');
    assert.equal(saved.confirmed, false);
    const stored = JSON.parse(fs.readFileSync(path.join(dir, 'auto', code('如') + '.json'), 'utf8'));
    assert.ok(stored.reasons.includes('uncertain_stroke_correspondence'), '软原因保留作出处');
    assert.equal(stored.automatic_review.requires_review, false);
    assert.equal(stored.prior.verdict, 'pass');
    assert.equal(stored.prior.index_sha256, priors.sha256);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'reviewed', '如.json'), 'utf8')), right);
    // 已验收后再核对：跳过，不重写。
    const again = await enforce('/api/prior/recheck', {chars: '如'});
    assert.equal(again.value.results[0].skipped, 'machine_pass');
    // 好：两笔对调被先验判不符，且人工退回优先，不落盘。
    assert.equal(hao.prior, 'fail');
    assert.ok(hao.strokes.some(stroke => stroke.stroke === 4 && stroke.verdict === 'wrong'));
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'reviews', code('好') + '.json'), 'utf8')).decision, 'needs_review');
    assert.equal(fs.existsSync(path.join(dir, 'reviewed', '好.json')), false);
    // report 模式：同一候选只附结论，状态不变、不落盘。
    fs.writeFileSync(path.join(dir, 'auto', code('如') + '.json'), JSON.stringify(candidateOf('如', right)));
    fs.rmSync(path.join(dir, 'reviews', code('如') + '.json'));
    fs.rmSync(path.join(dir, 'reviewed', '如.json'));
    const report = await servers.report.call('/api/prior/recheck', {chars: '如'});
    assert.equal(report.value.mode, 'report');
    assert.equal(report.value.results[0].status, 'needs_review');
    assert.equal(report.value.results[0].prior, 'pass');
    assert.equal(fs.existsSync(path.join(dir, 'reviews', code('如') + '.json')), false);
  } finally { for (const {child} of Object.values(servers)) child.kill(); }
});
