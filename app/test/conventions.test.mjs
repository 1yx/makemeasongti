// 部件切法约定：口、日 竖到顶到底，口右下角按位置，艹、木 交叉块归竖——符合的已验收字不命中，违反的候选命中并给笔号；
// 接入判定层后进逐笔检查与可疑笔，无命中时与共享判定逐字段相同。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {conventionChecks, conventionGroups, CONVENTION_VERSION} from '../lib/conventions.mjs';
import {judgeAcceptance} from '../lib/bridges/acceptance-judgment.mjs';
import {judgeWithPrior} from '../lib/acceptance-with-prior.mjs';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {canApprove} from '../lib/review-policy.mjs';
import {measure, rasterize, pathToSegments} from '../../scripts/technical-validation/raster-node.mjs';

const root = new URL('../../', import.meta.url).pathname;
const read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const catalog = read('data/catalog.json');
const fixtures = read('app/test/fixtures/conventions.json');
// 已不在 data/reviewed 里的旧产物（撤回重建后进复看队列）
const legacyProducts = read('app/test/fixtures/legacy-strokes.json').products;
const check = glyph => conventionChecks({char: glyph.char, glyph, sequence: glyph.sequence ?? catalog.characters[glyph.char].sequence, catalog});

test('横折的「底」以底横下缘为准（撇穿过口左壁：破 的 石、苟 的 句）：横折到了自己的底就不报不到底；竖脚真在底横下缘之上才报', () => {
  for (const name of ['破', '苟']) {
    const result = check(fixtures[name].glyph);
    assert.deepEqual(result.hits.filter(h => h.component === '口' && /横折不到底/.test(h.rule)), [], name + '：' + JSON.stringify(result.hits));
  }
  const glyph = fixtures['破'].glyph;
  // 对照：旧口径（部件外框的底）在这两个字上会报——左壁连着撇的尾巴，比底横下缘低
  const strokes = [2, 3, 4].map(i => glyph.strokes[i]);
  const boxes = strokes.map(p => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const [x0, y0, x1, y1] of pathToSegments(p)) { b[0] = Math.min(b[0], x0, x1); b[1] = Math.min(b[1], y0, y1); b[2] = Math.max(b[2], x0, x1); b[3] = Math.max(b[3], y0, y1); } return b; });
  const height = Math.max(...boxes.map(b => b[3])) - Math.min(...boxes.map(b => b[1]));
  assert.ok((boxes[1][1] - Math.min(...boxes.map(b => b[1]))) / height >= 0.10, '按外框底算确实是 11%，所以旧口径误报');
  assert.ok(boxes[1][1] - boxes[2][1] < 0.10 * height, '横折的竖脚到了底横的下缘');
  // 真正不到底的：鳢 的 口（已验收里的漏网之鱼，2026-12-13 撤回重建前的产物）——竖脚在底横下缘之上 70%
  const bad = check(legacyProducts['鳢']);
  assert.ok(bad.hits.some(h => /口右下角横折不到底/.test(h.rule) && h.measure >= 0.5), JSON.stringify(bad.hits));
});

test('符合约定的已验收字不命中，部件树对不上就不判', () => {
  for (const char of ['如', '明', '林', '荔', '梅', '好']) {
    const glyph = read('data/reviewed/' + char + '.json');
    const result = check(glyph);
    assert.deepEqual(result.hits, [], char);
    assert.deepEqual(result.missing, [], char);
    assert.equal(result.criterion, CONVENTION_VERSION);
  }
  assert.deepEqual(conventionGroups('如', catalog.characters['如'].sequence, catalog).map(group => group.name), ['口'], '如 里有 女 和 口，只有口在约定里');
  assert.ok(conventionGroups('如', catalog.characters['如'].sequence, catalog).every(group => group.name === '口'));
  const broken = conventionChecks({char: '如', glyph: {strokes: ['M 0 0 L 1 1 L 1 0 Z'], medians: [[[0, 0], [1, 1]]]}, sequence: catalog.characters['如'].sequence, catalog});
  assert.deepEqual(broken.hits, []);
  assert.ok(broken.missing.includes('glyph'));
});

test('违反约定的候选命中并给笔号与规则', () => {
  for (const [char, fixture] of Object.entries(fixtures)) {
    const result = check(fixture.glyph);
    const got = result.hits.map(hit => `${hit.stroke}:${hit.rule.replace('（约定归竖）', '')}`).join('|');
    assert.equal(got, fixture.expected, char);
    for (const hit of result.hits) {
      assert.ok(hit.stroke >= 1 && hit.stroke <= fixture.glyph.strokes.length, char);
      assert.ok(['high', 'suspect'].includes(hit.confidence));
      assert.ok(hit.detail.length > 4 && Number.isFinite(hit.measure));
    }
    // 口的左上角、交叉块归横是高置信；口的右下角只到可疑。
    for (const hit of result.hits) assert.equal(hit.confidence, /右下角/.test(hit.rule) ? 'suspect' : 'high', char + ' ' + hit.rule);
  }
  assert.match(check(fixtures['哥'].glyph).hits[0].detail, /约定：竖到顶，角块归竖/);
});

test('接入判定层：命中进逐笔检查与可疑笔并要求复核；无命中时与共享判定逐字段相同', () => {
  const fixture = fixtures['栽'];
  const input = {char: '栽', glyph: fixture.glyph, sequence: fixture.sequence, geometry: null, reasons: [], log: [], reference: null, guide: null, revision: null};
  const direct = judgeAcceptance(input);
  const wrapped = judgeWithPrior(input, {mode: 'off', conventions: {catalog}});
  assert.equal(wrapped.conventions.criterion, CONVENTION_VERSION);
  const rules = wrapped.stroke_checks.map(check2 => check2.rule).filter(rule => /约定/.test(rule));
  assert.deepEqual(rules, ['木交叉块归横（约定归竖）']);
  assert.ok(wrapped.suspect_strokes.includes(4));
  assert.equal(wrapped.requires_review, true);
  assert.equal(wrapped.verdict, 'needs_review');
  assert.ok(wrapped.soft.includes('stroke_playback_review'));
  assert.ok(wrapped.reasons.includes('stroke_playback_review'));
  const ok = {char: '如', glyph: read('data/reviewed/如.json'), sequence: catalog.characters['如'].sequence, geometry: null, reasons: [], log: [], reference: null, guide: null, revision: null};
  assert.deepEqual(judgeWithPrior(ok, {mode: 'off', conventions: {catalog}}), judgeAcceptance(ok), '无命中时与共享判定逐字段相同');
});

test('生产写入路径：违反约定的候选经 applyReviewGate 后进复核，笔号在逐笔检查里', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-conventions-'));
  const context = createContext(root, dir);
  // 用仍命中的 鳢（撤回重建前的产物；原先是 苟：它的横折其实到了底横下缘，旧口径误报，见上一个用例）
  const char = '鳢', product = legacyProducts[char], sequence = catalog.characters[char].sequence;
  const input = read('data/font-inputs/' + char.codePointAt(0).toString(16) + '.json');
  const geometry = measure(product.strokes, rasterize([input.path], 1024), product.medians, 1024);
  const candidate = {char, expected_count: sequence.length, path: input.path, hash: input.hash, glyph: product, bridges: [], order: [], reversed: [], raw: [],
    sequence, guide: null, log: [], geometry, measurement_source: 'browser',
    source: {catalog: catalog.source, catalog_hash: context.catalogHash, algorithm_hash: context.algorithmHash, left_ren_template: null},
    revision: 'test-' + char, status: 'awaiting_geometry', reasons: [], method: 'test'};
  const candidates = createCandidates(context, {canApprove});
  candidates.applyReviewGate(candidate);
  assert.equal(candidate.status, 'needs_review');
  assert.ok(candidate.automatic_review.stroke_checks.some(check2 => check2.rule === '口右下角横折不到底'));
  assert.ok(candidate.conventions.hits.length >= 1);
  assert.ok(candidate.reasons.includes('stroke_playback_review'));
});
