// 中线按轮廓量的按需刷新（app/server/median-refresh.mjs，OpenSpec recompute-medians-from-outline D21）：审查页加载一个字时把它的中线换成新画的。
//  ① 已验收产物（颅，两组之外、还没刷新过的）：产物、验收记录、候选三份一起换，切分桥与轮廓不动，验收记录带上 median_refresh（规则指纹），写回前备份；
//     刷新后 accepted() 仍成立（哈希同步）；再刷一次是「已是新中线」，不重算
//  ② 自动落盘未经人工确认、重判后带软标记的（七）：新中线只写进候选、候选置为待复看（任务 7.3 ②），产物与验收记录不动，下次加载不再重算
//  ③ 部件模板的来源 珌：跳过并说明原因，文件不动
//  ④ 未验收的存档候选（𣸣）：只换候选（中线、判定、版本），不落产物
//  ⑤ 预演不写任何文件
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
import {createMedianRefresh} from '../server/median-refresh.mjs';
import {canApprove} from '../lib/review-policy.mjs';
import {productSha256} from '../lib/ai-prescreen.mjs';
import {generate} from '../lib/production-core.mjs';
import {extract, endpointsFor, validateBridges, mergePieces} from '../lib/bridge-core.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const repoData = path.join(root, 'data');
// 存档候选目录跨工作区共用（candidate-dir.mjs）：链接式工作区的 data/auto 只是一份旧拷贝，拷记录要按 ctx.files 解析出来的真实路径
let repoCtx = null;
const repoCandidateFile = char => (repoCtx ??= createContext(root, repoData)).files(char, 'auto');
const hex = char => char.codePointAt(0).toString(16);

function copyRecords(dir, char, {accepted = true} = {}) {
  for (const d of ['reviews', 'reviewed', 'auto', 'bridges']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  fs.copyFileSync(repoCandidateFile(char), path.join(dir, 'auto', hex(char) + '.json'));
  if (!accepted) return;
  fs.copyFileSync(path.join(repoData, 'reviewed', char + '.json'), path.join(dir, 'reviewed', char + '.json'));
  if (fs.existsSync(path.join(repoData, 'reviews', hex(char) + '.json'))) fs.copyFileSync(path.join(repoData, 'reviews', hex(char) + '.json'), path.join(dir, 'reviews', hex(char) + '.json'));
}
function setup(dir) {
  const ctx = createContext(root, dir), candidates = createCandidates(ctx, {canApprove});
  const bridge = createBridgeStore(ctx, {generate, extract, endpointsFor, validateBridges, mergePieces});
  return {ctx, candidates, refresh: createMedianRefresh({ctx, candidates, bridge, root})};
}
const read = (dir, p) => JSON.parse(fs.readFileSync(path.join(dir, p), 'utf8'));

test('① 已验收产物 颅：加载时换成新中线，三份记录同步、带规则指纹、先备份；再刷是「已是新中线」', t => {
  if (!fs.existsSync(repoCandidateFile('颅'))) { t.skip('仓库里没有 颅 的存档候选'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-mr-'));
  try {
    copyRecords(dir, '颅');
    const before = read(dir, 'reviewed/颅.json'), beforeReview = read(dir, `reviews/${hex('颅')}.json`);
    assert.ok(!JSON.stringify(beforeReview).includes('median_refresh') || beforeReview.median_refresh?.rules, '夹具前提：颅 要么没刷新过，要么带规则指纹（本用例用 --force）');
    const {ctx, candidates, refresh} = setup(dir);
    const backup = path.join(dir, 'backup');
    const row = refresh.refreshChar('颅', {apply: true, backupDir: backup, force: true});
    assert.equal(row.status, 'updated', row.reason);
    const after = read(dir, 'reviewed/颅.json'), review = read(dir, `reviews/${hex('颅')}.json`), cand = read(dir, `auto/${hex('颅')}.json`);
    assert.deepEqual(after.strokes, before.strokes, '逐笔轮廓不动');
    assert.deepEqual(after.medians[1].map(p => Math.round(p[1])), [694, 694, 694, 694], '第 2 笔横是直线（收笔的鳞不算墨迹）');
    assert.equal(review.median_refresh.rules, refresh.rules);
    assert.equal(review.median_refresh.strokes.length, after.strokes.length);
    assert.equal(cand.median_refresh.rules, refresh.rules);
    assert.equal(cand.median_source, 'outline-legs-v1');
    for (const p of ['reviewed/颅.json', `reviews/${hex('颅')}.json`, `auto/${hex('颅')}.json`]) assert.ok(fs.existsSync(path.join(backup, p)), `备份 ${p}`);
    const stored = candidates.stored('颅');
    assert.ok(candidates.accepted(stored), '刷新后仍是已验收（产物哈希与验收记录同步）');
    assert.deepEqual(stored.glyph.medians, after.medians);
    const again = refresh.refreshChar('颅', {apply: true});
    assert.equal(again.status, 'current');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('② 重判后要求复看的 七：新中线只进候选、置为待复看，产物与验收记录不动，下次加载不再重算', t => {
  if (!fs.existsSync(repoCandidateFile('七'))) { t.skip('仓库里没有 七 的存档候选'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-mr-'));
  try {
    copyRecords(dir, '七');
    const before = fs.readFileSync(path.join(dir, 'reviewed/七.json'), 'utf8');
    // 仓库里的 七 可能已被批量刷新进过复看队列（候选带着当前的 median_refresh）：在副本里抹掉它，当作没刷新过
    // 候选的中线也还原成产物里的（进队列时只换了候选），否则验收记录的哈希对不上、走的就不是已验收那条路
    // 七 在仓库里已被人工确认过（2026-12-13 晚）：这条用例要的是「未经人工确认的自动通过」，副本里的记录改回 automatic_pass、未确认，哈希对到改过的候选上
    { const p = path.join(dir, 'auto', hex('七') + '.json'), j = JSON.parse(fs.readFileSync(p, 'utf8')), product = JSON.parse(fs.readFileSync(path.join(dir, 'reviewed/七.json'), 'utf8')); delete j.median_refresh; j.review = 'pending'; j.glyph = {char: '七', strokes: product.strokes, medians: product.medians}; fs.writeFileSync(p, JSON.stringify(j));
      const ctx0 = createContext(root, dir), rp = path.join(dir, 'reviews', hex('七') + '.json'), r = JSON.parse(fs.readFileSync(rp, 'utf8'));
      fs.writeFileSync(rp, JSON.stringify({...r, decision: 'automatic_pass', confirmed: false, revision: j.revision, glyph_sha256: ctx0.hash(JSON.stringify(j.glyph)), product_sha256: productSha256(j)})); }
    const {refresh} = setup(dir);
    const row = refresh.refreshChar('七', {apply: true, force: true});
    assert.equal(row.status, 'queued', row.reason);
    assert.match(row.reason, /重判后不再自动通过/);
    assert.equal(fs.readFileSync(path.join(dir, 'reviewed/七.json'), 'utf8'), before, '产物不动');
    const cand = read(dir, `auto/${hex('七')}.json`);
    assert.equal(cand.median_refresh.rules, refresh.rules);
    assert.equal(cand.median_refresh.pending_review, row.reason);
    assert.equal(cand.status, 'needs_review');
    assert.notEqual(JSON.stringify(cand.glyph.medians), JSON.stringify(JSON.parse(before).medians), '候选的中线是新的');
    assert.equal(refresh.refreshChar('七', {apply: true}).status, 'current');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('③ 部件模板的来源 珌：跳过并说明原因，文件不动', t => {
  if (!fs.existsSync(path.join(repoData, 'reviewed/珌.json'))) { t.skip('仓库里没有 珌 的已验收产物'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-mr-'));
  try {
    copyRecords(dir, '珌');
    const before = fs.readFileSync(path.join(dir, 'reviewed/珌.json'), 'utf8');
    const {refresh} = setup(dir);
    const row = refresh.refreshChar('珌', {apply: true, force: true});
    assert.equal(row.status, 'skipped');
    assert.match(row.reason, /部件模板的来源产物/);
    assert.equal(fs.readFileSync(path.join(dir, 'reviewed/珌.json'), 'utf8'), before);
    // 珌 自己按 --template-source 刷过之后存档候选带着当前的规则指纹：不带 force 时先报「已是新中线」，带 force 每次都重新跳过
    assert.equal(row.reason, refresh.refreshChar('珌', {apply: true, force: true}).reason, '没有记 kept／updated，每次都重新跳过');
    // 显式放行（allowTemplateSource，批量脚本的 --template-source）才刷：调用方负责同一次改动里重新生成并复核移植输入、更新 必.json 的哈希。
    // 仓库里的 珌 本身刷过之后，这里重算的结果与库里的那份逐点相同（文件不变），所以只断言状态与指纹
    const allowed = refresh.refreshChar('珌', {apply: true, force: true, allowTemplateSource: true});
    assert.equal(allowed.status, 'updated', JSON.stringify(allowed));
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'auto', '73cc.json'), 'utf8')).median_refresh.rules, refresh.rules);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('④ 未验收的存档候选 𣸣：只换候选，不落产物', t => {
  if (!fs.existsSync(repoCandidateFile('𣸣')) || fs.existsSync(path.join(repoData, 'reviewed/𣸣.json'))) { t.skip('仓库里没有这样的候选'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-mr-'));
  try {
    copyRecords(dir, '𣸣', {accepted: false});
    const before = read(dir, `auto/${hex('𣸣')}.json`);
    const {refresh} = setup(dir);
    const row = refresh.refreshChar('𣸣', {apply: true, force: true});
    assert.equal(row.status, 'updated', row.reason);
    const cand = read(dir, `auto/${hex('𣸣')}.json`);
    assert.equal(cand.median_source, 'outline-legs-v1');
    assert.equal(cand.median_refresh.rules, refresh.rules);
    assert.ok(row.replaced.length > 0, `换 ${row.replaced.length} 笔`);
    assert.deepEqual(cand.glyph.strokes, before.glyph.strokes, '轮廓不动');
    assert.ok(!fs.existsSync(path.join(dir, 'reviewed/𣸣.json')), '不落产物（重判后仍是需复核）');
    assert.equal(refresh.refreshChar('𣸣', {apply: true}).status, 'current');
    // 批量脚本的口径：只处理已验收产物
    assert.match(refresh.refreshChar('𣸣', {apply: false, force: true, acceptedOnly: true}).reason, /没有已验收产物/);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('⑤ 预演不写任何文件；规则指纹随中线模块的源码变', t => {
  if (!fs.existsSync(repoCandidateFile('颅'))) { t.skip('仓库里没有 颅 的存档候选'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-mr-'));
  try {
    copyRecords(dir, '颅');
    const snapshot = p => fs.readFileSync(path.join(dir, p), 'utf8');
    const files = {reviewed: snapshot('reviewed/颅.json'), reviews: snapshot(`reviews/${hex('颅')}.json`), auto: snapshot(`auto/${hex('颅')}.json`)};
    const {refresh} = setup(dir);
    assert.equal(refresh.refreshChar('颅', {apply: false, force: true}).status, 'updated');
    assert.deepEqual({reviewed: snapshot('reviewed/颅.json'), reviews: snapshot(`reviews/${hex('颅')}.json`), auto: snapshot(`auto/${hex('颅')}.json`)}, files, '预演不写');
    assert.match(refresh.rules, /^[0-9a-f]{12}$/);
    assert.equal(refresh.templateSource, '珌');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});
