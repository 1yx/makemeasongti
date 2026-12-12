// 名形不符试换对位（OpenSpec glyph-stroke-correspondence）：笔名有形状规则的笔（横、竖、竖钩）落在了形状相反的区域上，
// 与另一笔对调后两笔的名形都对了、参考中线也说换后更像（每笔代价不超过 192、合计至少省 48），才换；换过的笔号随候选／状态返回（order_repaired），带原因进复看。
// 人工在修桥页录过笔顺的（草稿 order_manual）不换。字例：飕——库里旧候选把第 10 笔「横」对到竖、第 11 笔「竖」对到横。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {spawn} from 'node:child_process';
import {repairCorrespondence} from '../lib/bridges/stroke-correspondence.mjs';
import {nameShapeMismatch} from '../lib/bridges/stroke-geometry.mjs';
import {createContext} from '../server/context.mjs';
import {createBridgeStore} from '../server/bridge-store.mjs';
import {generate} from '../lib/production-core.mjs';
import {extract, endpointsFor, validateBridges, mergePieces} from '../lib/bridge-core.mjs';

const root = new URL('../../', import.meta.url).pathname;
const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/region-identity.json', import.meta.url), 'utf8'))['飕'];
const ctx = createContext(root, path.join(root, 'data'));
const entry = ctx.catalog.characters['飕'];
const names = entry.sequence.map(s => s[0]);
const reference = {...JSON.parse(fs.readFileSync(path.join(root, 'vendor/makemeahanzi-medians/飕.json'), 'utf8')), sha256: 'fixture'};
const chord = m => [m.at(-1)[0] - m[0][0], m.at(-1)[1] - m[0][1]];
const shapeOf = m => { const [dx, dy] = chord(m).map(Math.abs); return dx >= 2 * dy ? '横' : dy >= 2 * dx ? '竖' : '斜'; };
const input = () => ({...fixture.font_input, id: 'production-98d5', expected_count: entry.count});
// 库里旧候选的对位：第 10 笔（横）与第 11 笔（竖）的区域对调
const wrongOrder = fixture.draft.order.map((region, slot) => slot === 9 ? fixture.draft.order[10] : slot === 10 ? fixture.draft.order[9] : region);
const wrongDraft = () => ({...fixture.draft, hash: fixture.font_input.hash, order: wrongOrder, reversed: undefined});

test('repairCorrespondence：名形不符且参考支持才对调；参考不支持、代价过高、本来就是对的不动；没有参考不判', () => {
  const v = (x, y1, y2) => [[x, y1], [x, (y1 + y2) / 2], [x, y2]], h = (x1, x2, y) => [[x1, y], [(x1 + x2) / 2, y], [x2, y]];
  // 区域：0 竖、1 横、2 横、3 竖。笔序：横、横、竖折、竖。错的对应：第 1 笔横对到了竖区域 0，第 3 笔竖折对到了横区域 2
  const medians = [v(100, 400, 100), h(300, 600, 100), h(50, 400, 300), v(700, 300, 100)];
  const sequence = [['横'], ['横'], ['竖折'], ['竖']], ref = [h(50, 400, 300), h(300, 600, 100), v(100, 400, 100), v(700, 300, 100)];
  assert.deepEqual(repairCorrespondence([0, 1, 2, 3], sequence, medians, ref), {order: [2, 1, 0, 3], swapped: [[1, 3]]});
  // 参考里第 1 笔就是竖：换过去与参考更不像，不换
  assert.deepEqual(repairCorrespondence([0, 1, 2, 3], sequence, medians, [v(100, 400, 100), ref[1], h(50, 400, 300), ref[3]]), {order: [0, 1, 2, 3], swapped: []});
  // 换过去后第 3 笔对参考的代价过高（超过 192）：不换
  assert.deepEqual(repairCorrespondence([0, 1, 2, 3], sequence, medians, [ref[0], ref[1], v(900, 900, 850), ref[3]]), {order: [0, 1, 2, 3], swapped: []});
  assert.deepEqual(repairCorrespondence([2, 1, 0, 3], sequence, medians, ref), {order: [2, 1, 0, 3], swapped: []});
  assert.deepEqual(repairCorrespondence([0, 1, 2, 3], sequence, medians, null), {order: [0, 1, 2, 3], swapped: []});
  assert.equal(nameShapeMismatch('横', medians[0]), true); assert.equal(nameShapeMismatch('横', medians[2]), false); assert.equal(nameShapeMismatch('竖折', medians[0]), false);
});

test('修桥区状态：草稿的对位把横对到竖、竖对到横，加载时对调（order_repaired），方向标记按新对位取；人工录过笔顺的（order_manual）不动', () => {
  const store = createBridgeStore(ctx, {generate, extract, endpointsFor, validateBridges, mergePieces});
  const state = store.bridgeState(input(), wrongDraft(), endpointsFor(input()));
  assert.deepEqual(state.order_repaired, [[10, 11]]);
  assert.deepEqual(state.order, fixture.draft.order, '对调后与草稿里对的对位一致');
  assert.equal(shapeOf(state.medians[state.order[9]]), '横'); assert.equal(shapeOf(state.medians[state.order[10]]), '竖');
  // 对调后两个区域的标记按新的笔名取：横从左往右；竖的区域追踪中线自下而上，标记取反（true）才是自上而下的书写方向
  assert.equal(state.reversed[state.order[9]], false); assert.equal(state.reversed[state.order[10]], true);
  assert.equal(state.order_manual, undefined);
  // 人工录过的笔顺：不换，order_manual 随状态带回页面
  const manual = store.bridgeState(input(), {...wrongDraft(), order_manual: true, reversed: state.reversed}, endpointsFor(input()));
  assert.deepEqual([manual.order_repaired, manual.order_manual, manual.order], [undefined, true, wrongOrder]);
  // 按已对调过的候选（对位已是换后的、带 order_repaired）加载：对位原样沿用，笔号照带
  const echoed = store.bridgeState(input(), {...wrongDraft(), order: fixture.draft.order, reversed: state.reversed, order_repaired: [[10, 11]]}, endpointsFor(input()));
  assert.deepEqual([echoed.order_repaired, echoed.order], [[[10, 11]], fixture.draft.order]);
  // 本来就是对的对位不动
  const right = store.bridgeState(input(), {...fixture.draft, hash: fixture.font_input.hash}, endpointsFor(input()));
  assert.equal(right.order_repaired, undefined); assert.deepEqual(right.order, fixture.draft.order);
});

test('生成：按对位错的草稿生成时对调第 10、11 笔的区域，候选带 order_repaired 与原因 order_repaired（needs_review）；人工录过笔顺的草稿不换', () => {
  const out = generate(input(), entry, ctx.catalog.models, wrongDraft(), null, reference);
  assert.deepEqual(out.order_repaired, [[10, 11]]);
  assert.deepEqual(out.order, fixture.draft.order);
  assert.equal(shapeOf(out.glyph.medians[9]), '横'); assert.equal(shapeOf(out.glyph.medians[10]), '竖');
  assert.ok(out.reasons.includes('order_repaired')); assert.equal(out.status, 'needs_review');
  assert.equal(out.order_manual, undefined);
  const manual = generate(input(), entry, ctx.catalog.models, {...wrongDraft(), order_manual: true}, null, reference);
  assert.equal(manual.order_repaired, undefined); assert.equal(manual.order_manual, true); assert.deepEqual(manual.order, wrongOrder);
  assert.ok(!manual.reasons.includes('order_repaired'));
  const right = generate(input(), entry, ctx.catalog.models, {...fixture.draft, hash: fixture.font_input.hash}, null, reference);
  assert.equal(right.order_repaired, undefined); assert.deepEqual(right.order, fixture.draft.order); assert.ok(!right.reasons.includes('order_repaired'));
});

test('修桥页录过笔顺（reorder）记进草稿 order_manual：名形不符也不替它换；照原样再保存仍保留；「恢复提取的笔顺」清掉（隔离服务，飕）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-order-repair-'));
  for (const d of ['bridges', 'auto', 'reviews']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  fs.writeFileSync(path.join(dir, 'auto', '98d5.json'), JSON.stringify({char: '飕', expected_count: entry.count, path: fixture.font_input.path, hash: fixture.font_input.hash, glyph: {char: '飕', strokes: [], medians: []}, bridges: [], order: [], reversed: [], review: 'pending', status: 'needs_review', reasons: [], revision: 'fixture', source: {}}));
  const draftFile = path.join(dir, 'bridges', 'wenjin-98d5.json');
  fs.writeFileSync(draftFile, JSON.stringify({id: 'production-98d5', char: '飕', font: fixture.font_input.font, hash: fixture.font_input.hash, bridges: fixture.draft.bridges, automatic_bridges: fixture.draft.bridges,
    preserve_bridges: fixture.draft.bridges, cap_precision: 'native', cut_style: 'straight', auto_recovery: false, order: fixture.draft.order, reversed: fixture.draft.reversed, extra_endpoints: [], updated_at: fixture.draft.updated_at}));
  const port = await new Promise(ok => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const p = probe.address().port; probe.close(() => ok(p)); }); });
  const base = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['app/server/index.mjs'], {cwd: root, env: {...process.env, PORT: String(port), DATA_DIR: dir}, stdio: ['ignore', 'pipe', 'pipe']});
  const api = async (route, body) => { const r = await fetch(base + route, body ? {method: 'POST', headers: {'Content-Type': 'application/json', Origin: base}, body: JSON.stringify(body)} : undefined); return r.json(); };
  try {
    await new Promise((res, rej) => { child.once('error', rej); child.stdout.once('data', res); });
    const state = await api('/api/state?id=production-98d5');
    assert.deepEqual(state.order, fixture.draft.order); assert.equal(state.order_manual, undefined);
    const edit = {id: state.id, bridges: state.bridges, preserve_bridges: state.preserve_bridges, cap_precision: state.cap_precision, cut_style: state.cut_style, auto_recovery: state.auto_recovery, reversed: state.reversed};
    // 页面「按录制顺序保存笔顺」：带来与现在不同的（错的）笔序——人工的决定，不替它换
    const reordered = await api('/api/edit', {...edit, action: 'reorder', order: wrongOrder});
    assert.deepEqual([reordered.order, reordered.order_manual, reordered.order_repaired], [wrongOrder, true, undefined]);
    assert.equal(JSON.parse(fs.readFileSync(draftFile, 'utf8')).order_manual, true, '草稿记下 order_manual');
    // 之后照原样保存（改桥等页面操作带着当前笔序）：order_manual 仍在
    const saved = await api('/api/edit', {...edit, order: reordered.order, reversed: reordered.reversed});
    assert.deepEqual([saved.order, saved.order_manual, saved.order_repaired], [wrongOrder, true, undefined]);
    assert.equal(JSON.parse(fs.readFileSync(draftFile, 'utf8')).order_manual, true);
    // 「恢复提取的笔顺与方向」：人工记号清掉，笔序回到自动对应（名形不符的话按规则换，order_repaired 照常给出），草稿里也不再有 order_manual
    const restored = await api('/api/edit', {...edit, action: 'restore_order', order: undefined, reversed: undefined});
    assert.equal(restored.order_manual, undefined); assert.notDeepEqual(restored.order, wrongOrder);
    assert.equal('order_manual' in JSON.parse(fs.readFileSync(draftFile, 'utf8')), false);
    const again = await api('/api/state?id=production-98d5');
    assert.equal(again.order_manual, undefined); assert.deepEqual(again.order, restored.order, '再按草稿加载：对位稳定');
  } finally { child.kill(); }
});
