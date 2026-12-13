// 画板保存写回（app/server/hand-median-writeback.mjs，OpenSpec recompute-medians-from-outline D26）：画板保存某一笔的手画中线后，
//  ① 未验收的字（帮）：候选这一笔换成手画的（产物中线与修桥面板的区域中线，方向按标记），没有草稿就从候选的切分建一份并钉住这一笔（median_overrides），
//     几何清空、状态回到 awaiting_geometry；按草稿重新生成，这一笔就是手画的；按需刷新不动它（草稿钉住）
//  ② 已验收的字（缘）：产物与验收记录同步（决定与确认不动），accepted() 仍成立
//  ③ 点落在轮廓外：不写回，候选、草稿都不动
//  ④ 删除保存：撤掉草稿里的覆盖，候选与产物不动
//  ⑤ 点落在轮廓边上（不到 2 个单位）收进轮廓内再写回并报告第几个点；更远的不写回
// 记录从仓库 data/ 拷到临时目录，仓库数据不动。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {createBridgeStore} from '../server/bridge-store.mjs';
import {createHandMedianWriteback} from '../server/hand-median-writeback.mjs';
import {createMedianRefresh} from '../server/median-refresh.mjs';
import {canApprove} from '../lib/review-policy.mjs';
import {candidateDirFor} from '../lib/candidate-dir.mjs';
import {generate} from '../lib/production-core.mjs';
import {extract, endpointsFor, validateBridges, mergePieces} from '../lib/bridge-core.mjs';
import {extractGlyph, loadFonts} from '../lib/font-extract.mjs';
import {rasterize} from '../../scripts/technical-validation/raster-node.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const repoData = path.join(root, 'data');
// 存档候选目录跨工作区共用（candidate-dir.mjs）：本工作区的 data/auto 只有入库的那几个钉住的样例，拷记录要按解析出来的真实路径
const repoAuto = path.join(candidateDirFor(root, repoData), '');
const hex = char => char.codePointAt(0).toString(16);
function copyRecords(dir, char) {
  for (const d of ['reviews', 'reviewed', 'auto', 'bridges']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  fs.copyFileSync(path.join(repoAuto, '', hex(char) + '.json'), path.join(dir, 'auto', hex(char) + '.json'));
  if (fs.existsSync(path.join(repoData, 'reviewed', char + '.json'))) fs.copyFileSync(path.join(repoData, 'reviewed', char + '.json'), path.join(dir, 'reviewed', char + '.json'));
  if (fs.existsSync(path.join(repoData, 'reviews', hex(char) + '.json'))) fs.copyFileSync(path.join(repoData, 'reviews', hex(char) + '.json'), path.join(dir, 'reviews', hex(char) + '.json'));
}
function setup(dir) {
  const ctx = createContext(root, dir), candidates = createCandidates(ctx, {canApprove});
  const bridge = createBridgeStore(ctx, {generate, extract, endpointsFor, validateBridges, mergePieces});
  return {ctx, candidates, bridge, writeback: createHandMedianWriteback({ctx, bridge}), refresh: createMedianRefresh({ctx, candidates, bridge, root})};
}
const read = (dir, p) => JSON.parse(fs.readFileSync(path.join(dir, p), 'utf8'));
// 手画线：取产物该笔中线，把中间那个点挪 3 个单位（仍在笔画轮廓里）
const tweak = line => line.map((p, i) => i === Math.floor(line.length / 2) ? [p[0] + 3, p[1]] : [...p]);

// 未验收的样本：从几个有存档候选的字里挑第一个当前未验收的（用户随时可能验收掉其中某一个）
const UNACCEPTED = ['帮', '扮', '泡', '刹', '勉'].filter(char => fs.existsSync(path.join(repoAuto, '', hex(char) + '.json')));
function unacceptedFixture(dir) {
  const {ctx, candidates, bridge, writeback, refresh} = setup(dir);
  for (const char of UNACCEPTED) {
    copyRecords(dir, char);
    const before = read(dir, `auto/${hex(char)}.json`);
    if (before.glyph?.medians?.length >= 5 && !candidates.accepted(before)) return {char, ctx, candidates, bridge, writeback, refresh, before};
    for (const d of ['reviews', 'reviewed', 'auto', 'bridges']) for (const f of fs.readdirSync(path.join(dir, d))) fs.rmSync(path.join(dir, d, f));
  }
  return null;
}

test('① 未验收的字：候选这一笔换成手画的，草稿钉住，重新生成与刷新都不动它', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-wb-'));
  try {
    const fx = unacceptedFixture(dir);
    if (!fx) { t.skip('仓库里没有未验收、带存档候选的样本字'); return; }
    const {char, ctx, candidates, bridge, writeback, refresh, before} = fx;
    const stroke = 5, line = tweak(before.glyph.medians[stroke - 1]);
    assert.notDeepEqual(line, before.glyph.medians[stroke - 1]);
    const r = writeback.apply(char, stroke, line);
    assert.equal(r.applied, true, JSON.stringify(r));
    const after = read(dir, `auto/${hex(char)}.json`);
    assert.deepEqual(after.glyph.medians[stroke - 1], line.map(p => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]));
    const region = after.order[stroke - 1];
    assert.deepEqual(after.medians[region], after.reversed[region] ? [...after.glyph.medians[stroke - 1]].reverse() : after.glyph.medians[stroke - 1], '修桥面板的区域中线按方向标记存');
    assert.equal(after.status, 'awaiting_geometry'); assert.equal(after.geometry, null);
    assert.deepEqual(after.glyph.strokes, before.glyph.strokes, '轮廓不动');
    assert.equal(candidates.accepted(after), null, '未验收的写回后仍未验收（要过页面的几何检查）');
    const draft = read(dir, `bridges/wenjin-${hex(char)}.json`);
    assert.deepEqual(draft.median_overrides[stroke - 1], after.glyph.medians[stroke - 1]);
    assert.equal(typeof draft.override_regions?.[stroke - 1], 'string', '记下这一笔覆盖所在区域的轮廓哈希');
    assert.deepEqual(draft.bridges, before.bridges, '没有草稿时桥照抄候选的');
    const state = bridge.bridgeState(bridge.bridgeInput(char), draft);
    assert.equal(state.raw.length, before.glyph.strokes.length, '草稿能取到状态，区域数不变');
    // 按草稿重新生成：这一笔就是手画的
    const fonts = loadFonts(path.join(root, 'vendor/wenjin/ttf'));
    const input = extractGlyph(fonts, char);
    assert.ok(!draft.extra_endpoints?.length, '帮 没有新增端点，输入不用改');
    const rebuilt = generate(input, candidates.entry(char), ctx.catalog.models, draft, candidates.confirmedBi(), candidates.referenceFor(char));
    assert.equal(rebuilt.status, 'awaiting_geometry', rebuilt.error ?? JSON.stringify(rebuilt.reasons));
    assert.deepEqual(rebuilt.glyph.medians[stroke - 1], after.glyph.medians[stroke - 1], '重新生成后第 5 笔仍是手画的');
    // 按需刷新：草稿钉住的笔不动
    ctx.write(ctx.files(char, 'auto'), {...after, geometry: {...before.geometry}, measurement_source: 'browser'});
    candidates.applyReviewGate(read(dir, `auto/${hex(char)}.json`));
    const refreshed = refresh.refreshChar(char, {apply: true, force: true});
    assert.ok(['updated', 'kept', 'current'].includes(refreshed.status), JSON.stringify(refreshed));
    assert.deepEqual(read(dir, `auto/${hex(char)}.json`).glyph.medians[stroke - 1], after.glyph.medians[stroke - 1], '刷新不碰钉住的笔');
    assert.ok(!refreshed.replaced.includes(stroke), '钉住的笔不在换算清单里');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('② 已验收的 缘：产物与验收记录同步，决定与确认不动，accepted() 仍成立', t => {
  const char = '缘';
  if (!fs.existsSync(path.join(repoData, 'reviewed', char + '.json'))) { t.skip('仓库里没有 缘 的已验收产物'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-wb-'));
  try {
    copyRecords(dir, char);
    const {ctx, candidates, writeback} = setup(dir);
    const before = read(dir, `auto/${hex(char)}.json`), review0 = read(dir, `reviews/${hex(char)}.json`);
    assert.ok(candidates.accepted(before), '缘 应是已验收的');
    const stroke = 1, line = tweak(before.glyph.medians[stroke - 1]);
    const r = writeback.apply(char, stroke, line);
    assert.equal(r.applied, true, JSON.stringify(r));
    assert.equal(r.accepted, true);
    const after = read(dir, `auto/${hex(char)}.json`), product = read(dir, `reviewed/${char}.json`), review = read(dir, `reviews/${hex(char)}.json`);
    assert.deepEqual(product, after.glyph, '产物就是候选的字形');
    assert.equal(review.decision, review0.decision); assert.equal(review.confirmed, review0.confirmed);
    assert.equal(review.glyph_sha256, ctx.hash(JSON.stringify(after.glyph))); assert.equal(review.revision, after.revision);
    assert.ok(candidates.accepted(after), '写回后仍是已验收');
    assert.deepEqual(read(dir, `bridges/wenjin-${hex(char)}.json`).median_overrides[stroke - 1], after.glyph.medians[stroke - 1]);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('③ 点落在轮廓外：不写回，候选与草稿都不动', t => {
  const char = '帮';
  if (!fs.existsSync(path.join(repoAuto, '', hex(char) + '.json'))) { t.skip(); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-wb-'));
  try {
    copyRecords(dir, char);
    const {writeback} = setup(dir);
    const before = fs.readFileSync(path.join(dir, 'auto', hex(char) + '.json'), 'utf8');
    const r = writeback.apply(char, 5, [[10, 10], [900, 10]]);
    assert.equal(r.applied, false); assert.match(r.reason, /轮廓之外/);
    assert.equal(fs.readFileSync(path.join(dir, 'auto', hex(char) + '.json'), 'utf8'), before);
    assert.equal(fs.existsSync(path.join(dir, 'bridges', `${hex(char)}.json`)), false, '没建草稿');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('⑤ 点落在轮廓边上（不到 2 个单位）：收进轮廓内再写回，并报告收了第几个点；更远的不写回', t => {
  const char = '扮';
  if (!fs.existsSync(path.join(repoAuto, '', hex(char) + '.json'))) { t.skip(); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-wb-'));
  try {
    copyRecords(dir, char);
    const {writeback} = setup(dir);
    const before = read(dir, `auto/${hex(char)}.json`);
    const line = before.glyph.medians[4].map(p => [...p]);
    const mask = rasterize([before.glyph.strokes[4]], 1024), ink = (x, y) => mask[Math.floor(900 - y) * 1024 + Math.floor(x)];
    assert.ok(ink(line[0][0], line[0][1]), '起点在墨迹里');
    let y = line[0][1]; while (ink(line[0][0], y + 1)) y++;   // 往上走到墨迹边缘
    const edge = y; while (!ink(line[0][0], y + 1) && y < edge + 3) y++;   // 边缘外不到 3 个单位
    const near = writeback.apply(char, 5, [[line[0][0], edge + 1], ...line.slice(1)]);
    assert.equal(near.applied, true, JSON.stringify(near));
    assert.deepEqual(near.nudged, [1]); assert.equal(near.nudgeLimit, 2);
    const after = read(dir, `auto/${hex(char)}.json`);
    assert.ok(ink(after.glyph.medians[4][0][0], after.glyph.medians[4][0][1]), '收进来的点在墨迹里');
    assert.deepEqual(after.glyph.medians[4].slice(1), line.slice(1), '别的点不动');
    writeback.remove(char, 5); fs.writeFileSync(path.join(dir, 'auto', hex(char) + '.json'), JSON.stringify(before));
    const far = writeback.apply(char, 5, [[line[0][0], edge + 12], ...line.slice(1)]);
    assert.equal(far.applied, false); assert.match(far.reason, /第 1 个点落在这一笔的轮廓之外/);
    assert.deepEqual(read(dir, `auto/${hex(char)}.json`), before, '没写回时候选不变');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('④ 删除保存：撤掉草稿里的覆盖，候选与产物不动', t => {
  const char = '帮';
  if (!fs.existsSync(path.join(repoAuto, '', hex(char) + '.json'))) { t.skip(); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-wb-'));
  try {
    copyRecords(dir, char);
    const {writeback} = setup(dir);
    const line = tweak(read(dir, `auto/${hex(char)}.json`).glyph.medians[4]);
    assert.equal(writeback.apply(char, 5, line).applied, true);
    const after = fs.readFileSync(path.join(dir, 'auto', hex(char) + '.json'), 'utf8');
    const r = writeback.remove(char, 5);
    assert.equal(r.applied, true);
    const draft = read(dir, `bridges/wenjin-${hex(char)}.json`);
    assert.equal(draft.median_overrides, undefined, '没有别的覆盖时整个字段删掉');
    assert.ok(Array.isArray(draft.bridges), '草稿本身（切分）留着');
    assert.equal(fs.readFileSync(path.join(dir, 'auto', hex(char) + '.json'), 'utf8'), after);
    assert.equal(writeback.remove(char, 5).applied, false, '再删一次：没有覆盖可撤');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});
