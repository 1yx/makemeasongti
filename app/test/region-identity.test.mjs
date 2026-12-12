// 草稿区域与方向往返一致（OpenSpec stabilize-draft-region-mapping）：
// 笔序／方向数组在候选、草稿、页面状态、draft.mjs 里一律按区域索引；同一组桥下区域编号稳定；桥集变化时按轮廓把改桥前的笔序／方向带到新切分，
// 未变区域保留、变过的区域默认对应并列出；中线覆盖跟着所选轮廓走；预览（bridgeState）不落盘。
// 字例：遣（从无草稿候选预览并保存后重建）、屑（同一组桥上改 order／median_overrides，以及换角部切刀后两个区域变形）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {createContext} from '../server/context.mjs';
import {createBridgeStore} from '../server/bridge-store.mjs';
import {matchRegions, carryCorrespondence} from '../server/region-identity.mjs';
import {generate} from '../lib/production-core.mjs';
import {extract, endpointsFor, validateBridges, mergePieces} from '../lib/bridge-core.mjs';

const root = new URL('../../', import.meta.url).pathname;
const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/region-identity.json', import.meta.url), 'utf8'));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1.5;
// 有向中线的起止：reversed[区号] 为真时取追踪中线的反向。
const directed = (s, slot) => { const m = s.medians[s.order[slot]]; return m && s.reversed[s.order[slot]] ? [...m].reverse() : m; };
// 方向一致：起点更接近 g 的起点而不是终点，终点同理。
const sameDirection = (line, g) => !!line && !!g && Math.hypot(line[0][0] - g[0][0], line[0][1] - g[0][1]) < Math.hypot(line[0][0] - g.at(-1)[0], line[0][1] - g.at(-1)[1]);

function storeFor(dir) {
  const ctx = createContext(root, dir);
  const store = createBridgeStore(ctx, {generate, extract, endpointsFor, validateBridges, mergePieces});
  const inputOf = char => { const f = fixture[char]; return {...f.font_input, id: 'production-' + char.codePointAt(0).toString(16), expected_count: ctx.catalog.characters[char].count}; };
  // 夹具里的字形输入不经 bridgeInput（它读 data/font-inputs），端点直接按输入算。
  const state = (input, saved, previous = null) => store.bridgeState(input, saved, endpointsFor(input), previous);
  return {ctx, store, inputOf, state};
}
const draftFile = (dir, char) => path.join(dir, 'bridges', `wenjin-${char.codePointAt(0).toString(16)}.json`);

test('区域身份：同一组桥编号稳定；换编号后映射跟随；切开或合并的区域没有唯一对应；挪了刀（几个单位内）仍算同一区域', () => {
  const {raw} = extract({...fixture['屑'].font_input}, fixture['屑'].draft.bridges);
  const identity = matchRegions(raw, raw);
  assert.deepEqual(identity, {map: Array.from(raw, (_, i) => i), dropped: [], fresh: []});
  // 新切分的编号把区 2、区 3 对调：映射跟着轮廓走。
  const swapped = raw.map((p, i) => i === 2 ? raw[3] : i === 3 ? raw[2] : p);
  const m = matchRegions(raw, swapped);
  assert.equal(m.map[2], 3); assert.equal(m.map[3], 2); assert.deepEqual(m.dropped, []); assert.deepEqual(m.fresh, []);
  // 区 5 被切成两块（两块都不像任何旧区域）：旧区 5 没有唯一对应，两块新区没有来源。
  const rounded = raw.map(p => p.replace(/-?\d+(?:\.\d+)?/g, v => String(Math.round(Number(v) * 10) / 10)));
  const split = raw.flatMap((p, i) => i === 5 ? [rounded[7], rounded[8]] : [p]);
  const s = matchRegions(raw, split);
  assert.deepEqual(s.dropped, [5]); assert.deepEqual(s.fresh, [5, 6]);
  assert.ok(s.map.every((j, i) => i === 5 ? j === -1 : i < 5 ? j === i : j === i + 1));
  // 坐标取整到 0.1：轮廓只差不到 0.05，近似匹配成立。
  const r = matchRegions(raw, rounded);
  assert.deepEqual(r.dropped, []); assert.deepEqual(r.fresh, []); assert.ok(r.map.every((j, i) => j === i));
  // 两块新区都能近似对上同一个旧区（复制同一轮廓）：有歧义，不算对应。
  const ambiguous = matchRegions(raw, raw.flatMap((p, i) => i === 5 ? [rounded[5], rounded[5]] : [p]));
  assert.deepEqual(ambiguous.dropped, [5]); assert.deepEqual(ambiguous.fresh, [5, 6]);
});

test('carryCorrespondence：未变区域保留槽位与方向，新区域取默认对应，没有默认时按剩余槽位补齐', () => {
  const raw = extract({...fixture['屑'].font_input}, fixture['屑'].draft.bridges).raw;
  // 旧状态：区 A、B、C；order 按槽位（第 1 笔 B、第 2 笔 C、第 3 笔 A）；reversed 按区域（A、C 反转）。
  const A = raw[0], B = raw[1], C = raw[2];
  const previous = [A, B, C], order = [1, 2, 0], reversed = [true, false, true];
  // 新切分：B→区 0、A→区 2，C 切成区 1、区 3；默认对应（按槽位）第 1 笔 A、第 2 笔 C2、第 3 笔 C1、第 4 笔 B，默认方向区 1、3 反转。
  const next = [B, raw[5], A, raw[6]];
  const {order: o, reversed: r, remap} = carryCorrespondence(previous, next, {order, reversed, defaults: {order: [2, 3, 1, 0], reversed: [false, true, false, true]}});
  // B 仍在第 1 笔、A 仍在第 3 笔（槽位与方向都保留）；C2 按默认到第 2 笔；C1 的默认槽位（第 3 笔）已被 A 占，补到剩余的第 4 笔。
  assert.deepEqual(o, [0, 3, 2, 1]);
  assert.deepEqual(r, [false, true, true, true]);
  assert.deepEqual(remap.dropped, [2]); assert.deepEqual(remap.auto, [1, 3]);
  // 没有默认（笔数不符）：新区按剩余槽位顺序补，方向为不反转。
  const plain = carryCorrespondence(previous, next, {order, reversed});
  assert.deepEqual(plain.order, [0, 1, 2, 3]); assert.deepEqual(plain.reversed, [false, false, true, false]);
  // 区域变少（C 没了）：保留下来的旧槽位 2 超出新范围，按旧槽位先后改排——B 第 1 笔、A 第 2 笔，方向照回。
  const merged = carryCorrespondence(previous, [A, B], {order, reversed});
  assert.deepEqual(merged.order, [1, 0]); assert.deepEqual(merged.reversed, [true, false]); assert.deepEqual(merged.remap.dropped, [2]); assert.deepEqual(merged.remap.auto, []);
});

test('遣：从无草稿候选预览并保存后重建——每笔首末点与预览一致；带错的旧标记在加载时被重取，页面上明确翻转的（direction_manual）保留', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-region-identity-'));
  for (const d of ['bridges', 'auto', 'reviews']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  const {ctx, store, inputOf, state} = storeFor(dir);
  const input = inputOf('遣');
  const f = fixture['遣'];
  // draft.mjs 无草稿时的基准：落盘候选（order／reversed 按区域存）。
  const candidateBase = {...f.candidate, hash: input.hash};
  const preview = state(input, candidateBase);
  assert.equal(preview.raw.length, f.candidate.order.length);
  assert.equal(fs.existsSync(draftFile(dir, '遣')), false, '预览不落盘');
  // 候选里存的方向按区域解释：每笔预览方向与候选产物一致（按槽位解释则 11点、1竖 等会反）。
  preview.order.forEach((region, slot) => {
    assert.ok(sameDirection(directed(preview, slot), f.candidate.medians[slot]), `第 ${slot + 1} 笔方向应与候选一致`);
    assert.equal(preview.reversed[region], !!f.candidate.reversed[region]);
  });
  // 保存（等同页面保存）后以草稿重建：逐笔首末点与预览一致。
  store.bridgeWrite(input, preview);
  const record = JSON.parse(fs.readFileSync(draftFile(dir, '遣'), 'utf8'));
  assert.deepEqual(record.order, preview.order); assert.deepEqual(record.reversed, preview.reversed);
  const rebuilt = state(input, record);
  assert.deepEqual(rebuilt.raw, preview.raw); assert.deepEqual(rebuilt.order, preview.order); assert.deepEqual(rebuilt.reversed, preview.reversed);
  rebuilt.order.forEach((_, slot) => assert.deepEqual(directed(rebuilt, slot), directed(preview, slot)));
  // 生成端按草稿重建（/api/generate 的草稿路径）：产物中线方向与预览一致。
  const glyph = generate(input, ctx.catalog.characters['遣'], ctx.catalog.models, record).glyph;
  glyph.medians.forEach((line, slot) => assert.ok(sameDirection(line, directed(preview, slot)), `重建后第 ${slot + 1} 笔方向应与预览一致`));
  // 翻第 1 笔所在区域再加载：与规则相反的翻转按规则取回（design D15、任务 7.3 ②——当初人工是对的就算规则错，回画板改规则），方向与预览一致、direction_fixed 记下它。
  const flipped = preview.reversed.map((v, i) => i === preview.order[0] ? !v : v);
  const flippedState = state(input, {...candidateBase, reversed: flipped});
  assert.deepEqual(flippedState.direction_fixed, [1], '画反的第 1 笔被重取');
  flippedState.order.forEach((_, slot) => assert.ok(sameDirection(directed(flippedState, slot), directed(preview, slot)), `重取后第 ${slot + 1} 笔方向应与预览一致`));
  // 页面上明确翻转并保存的（direction_manual 记着这个区域）是人工的决定：加载与按草稿生成都保留它，direction_fixed 不提它
  const manual = {...state(input, candidateBase), reversed: flipped, direction_manual: [preview.order[0]]};
  const kept = state(input, manual);
  assert.deepEqual([kept.direction_fixed, kept.direction_manual, kept.reversed], [[], [preview.order[0]], flipped], '人工翻转保留');
  assert.ok(!sameDirection(directed(kept, 0), directed(preview, 0)), '人工翻转的第 1 笔方向与预览相反');
  const glyph2 = generate(input, ctx.catalog.characters['遣'], ctx.catalog.models, {...manual, bridges: preview.bridges, preserve_bridges: preview.preserve_bridges, cap_precision: preview.cap_precision, cut_style: preview.cut_style, auto_recovery: preview.auto_recovery}).glyph;
  assert.ok(!sameDirection(glyph2.medians[0], directed(preview, 0)), '按草稿生成也保留人工翻转');
  assert.equal(fs.existsSync(draftFile(dir, '遣')), true);
});

test('屑：同一组桥上改 order 或 median_overrides——区域身份稳定，中线覆盖跟着所选轮廓走', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-region-identity-'));
  for (const d of ['bridges', 'auto', 'reviews']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  const {ctx, store, inputOf, state} = storeFor(dir);
  const input = inputOf('屑');
  const f = fixture['屑'];
  const draft = {...f.draft, hash: input.hash};
  const base = state(input, draft);
  // 在草稿文件里放一条第 1 笔的中线覆盖（按笔序槽位编号）。
  fs.writeFileSync(draftFile(dir, '屑'), JSON.stringify({...draft, median_overrides: {0: draft.medians?.[0] ?? base.medians[base.order[0]]}}));
  // 改 order：把第 1、2 笔对调，桥不变。横落到了横折的区域上，名形不符：没有人工记号的错对位按规则换回（order_repaired）；
  // 页面上录过笔顺的（order_manual）是人工的决定，照用。
  const order = [...draft.order]; [order[0], order[1]] = [order[1], order[0]];
  const repaired = state(input, {...draft, order});
  assert.deepEqual([repaired.order_repaired, repaired.order], [[[1, 2]], draft.order], '没有人工记号的错对位按规则换回');
  const reordered = state(input, {...draft, order, order_manual: true});
  assert.equal(reordered.order_manual, true);
  assert.ok(same(reordered.raw, base.raw), '同一组桥下区域编号不随 order 变');
  assert.deepEqual(matchRegions(base.raw, reordered.raw).map, Array.from(base.raw, (_, i) => i));
  assert.equal(reordered.remap, undefined, '桥没变不做重新映射');
  assert.deepEqual(reordered.reversed, draft.reversed, '方向按区域存，不随 order 变');
  store.bridgeWrite(input, reordered);
  const written = JSON.parse(fs.readFileSync(draftFile(dir, '屑'), 'utf8'));
  // 覆盖仍挂在原来那块轮廓（原区 3，现第 2 笔）上。
  assert.deepEqual(Object.keys(written.median_overrides), [String(order.indexOf(draft.order[0]))]);
  assert.ok(same(written.median_overrides[order.indexOf(draft.order[0])], base.medians[draft.order[0]]));
  // 只预览（bridgeState）不会动草稿文件。
  const before = fs.readFileSync(draftFile(dir, '屑'), 'utf8');
  state(input, {...written, order: draft.order});
  assert.equal(fs.readFileSync(draftFile(dir, '屑'), 'utf8'), before);
});

test('屑：换角部切刀后两个区域变形——改桥前的笔序／方向按区域身份带过去，未变区域保留、变形区域默认对应并列出', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-region-identity-'));
  for (const d of ['bridges', 'auto', 'reviews']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  const {ctx, store, inputOf, state} = storeFor(dir);
  const input = inputOf('屑');
  const f = fixture['屑'];
  const draft = {...f.draft, hash: input.hash};
  const previous = state(input, draft);
  // 短角刀换成到 2横 左下的长刀：横折、撇 两个区域轮廓变了，其余 8 个区域不变（区域数仍为 10）。
  const key = b => b.map(p => p.map(v => +v.toFixed(1)).join(',')).sort().join('|');
  const old = f.draft.bridges.find(b => key(b) === key([[240.6, 803.8], [227.3, 773.1]]));
  assert.ok(old, '夹具里应有短角刀');
  // 新刀的另一个端点贴到端点列表里最近的点（2横 左下角）。
  const endpoints = endpointsFor(input).endpoints;
  const target = endpoints.map(e => e.point).sort((a, b) => Math.hypot(a[0] - 227.3, a[1] - 614.4) - Math.hypot(b[0] - 227.3, b[1] - 614.4))[0];
  assert.ok(Math.hypot(target[0] - 227.3, target[1] - 614.4) < 0.6, '端点列表里应有 227.3,614.4');
  const bridges = [...f.draft.bridges.filter(b => b !== old), [old[0], target]];
  validateBridges(bridges, endpoints);
  const next = state(input, {...draft, bridges, order: undefined, reversed: undefined}, previous);
  assert.equal(next.raw.length, previous.raw.length);
  assert.ok(next.remap, '桥集变化应有 remap 记录');
  // 横折 区域（丢了沿撇右缘的细颈）轮廓大变 → 没有对应、按默认对应；撇 区域只多了细颈，近似匹配仍算同一区域；其余 8 个区域轮廓完全相同。
  assert.equal(next.remap.kept.length, 9); assert.deepEqual(next.remap.auto, [9]); assert.deepEqual(next.remap.dropped, [3]);
  assert.deepEqual([...next.order].sort((a, b) => a - b), Array.from({length: 10}, (_, i) => i), '新笔序仍是完整排列');
  let exact = 0;
  next.remap.kept.forEach(j => {
    const i = next.remap.map.indexOf(j);
    if (same(next.raw[j], previous.raw[i])) exact++;
    assert.equal(next.order.indexOf(j), previous.order.indexOf(i), `区 ${j + 1} 保留槽位`);
    assert.equal(next.reversed[j], previous.reversed[i], `区 ${j + 1} 保留方向`);
  });
  assert.equal(exact, 8, '8 个区域轮廓完全相同，1 个（撇）只多了细颈靠近似匹配');
  // 不带 previous 时同样的桥变化只能靠默认对应（与之前的行为一致）。
  const plain = state(input, {...draft, bridges, order: undefined, reversed: undefined});
  assert.equal(plain.remap, undefined);
  // 模拟编号整体对调（区 2↔3）：映射把每笔仍对到原来的轮廓上。
  const swapped = [...previous.raw]; [swapped[2], swapped[3]] = [swapped[3], swapped[2]];
  const {order, remap} = carryCorrespondence(previous.raw, swapped, {order: previous.order, reversed: previous.reversed, defaults: {order: swapped.map((_, i) => i), reversed: swapped.map(() => false)}});
  previous.order.forEach((region, slot) => assert.ok(same(swapped[order[slot]], previous.raw[region]), `第 ${slot + 1} 笔仍对到原来的轮廓`));
  assert.deepEqual(remap.dropped, []); assert.deepEqual(remap.auto, []);
});

test('整笔中线覆盖：区域数与笔数不符时（删桥合并、加桥切开）不改挂，仍挂在原来的笔号上；区域数回到笔数后按区域身份跟到那一笔的新槽位', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-region-identity-override-'));
  for (const d of ['bridges', 'auto', 'reviews']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  const {ctx, store, inputOf, state} = storeFor(dir);
  const input = inputOf('屑');
  const f = fixture['屑'];
  const draft = {...f.draft, hash: input.hash};
  const base = state(input, draft);
  // 第 3 笔放一条整笔覆盖（写回 D26 就是往草稿里加 median_overrides），再按同一组桥存一次：记下每一笔覆盖所在区域的轮廓哈希
  const line = base.medians[base.order[2]];
  store.bridgeWrite(input, base);
  const seeded = JSON.parse(fs.readFileSync(draftFile(dir, '屑'), 'utf8'));
  fs.writeFileSync(draftFile(dir, '屑'), JSON.stringify({...seeded, median_overrides: {2: line}}));
  store.bridgeWrite(input, base);
  const before = JSON.parse(fs.readFileSync(draftFile(dir, '屑'), 'utf8'));
  assert.deepEqual(Object.keys(before.override_regions), ['2'], '记下覆盖所在区域的轮廓哈希');
  const key = b => b.map(p => p.map(v => +v.toFixed(1)).join(',')).sort().join('|');
  const old = before.bridges.find(b => key(b) === key([[240.6, 803.8], [227.3, 773.1]]));
  const without = list => list.filter(b => b !== old);
  // 删桥：横折、撇合成一块（区域数比笔数少 1）——覆盖仍在第 3 笔的槽位上
  const merged = state(input, {...before, bridges: without(before.bridges), preserve_bridges: without(before.preserve_bridges ?? []), order: undefined, reversed: undefined}, state(input, before));
  assert.equal(merged.raw.length, base.raw.length - 1, '删桥后区域少一');
  store.bridgeWrite(input, merged);
  const afterMerge = JSON.parse(fs.readFileSync(draftFile(dir, '屑'), 'utf8'));
  assert.deepEqual(Object.keys(afterMerge.median_overrides), ['2'], '区域数与笔数不符：覆盖不改挂');
  assert.deepEqual(Object.keys(afterMerge.override_regions), ['2'], '轮廓哈希沿用');
  // 把桥加回来：区域数回到笔数——覆盖跟到第 3 笔那一块轮廓所在的槽位
  const restored = state(input, {...afterMerge, bridges: before.bridges, preserve_bridges: before.preserve_bridges ?? [], order: undefined, reversed: undefined}, state(input, afterMerge));
  assert.equal(restored.raw.length, base.raw.length, '加回桥后区域数复原');
  store.bridgeWrite(input, restored);
  const afterRestore = JSON.parse(fs.readFileSync(draftFile(dir, '屑'), 'utf8'));
  const slot = Number(Object.keys(afterRestore.median_overrides)[0]);
  assert.ok(same(afterRestore.median_overrides[slot], line), '覆盖的点没变');
  assert.equal(restored.raw[restored.order[slot]], base.raw[base.order[2]], '覆盖按轮廓哈希找回原来那一块：合并块切开、槽位重排之后跟到它的新槽位');
  assert.equal(afterRestore.override_regions[slot], before.override_regions['2'], '轮廓哈希仍是那一块');
});

test('修桥页：删桥后页面不带笔序／方向，服务端按区域身份把改桥前的对应带过去，只让合并块走默认对应（隔离服务，屑）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-region-identity-server-'));
  for (const d of ['bridges', 'auto', 'reviews']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  const f = fixture['屑'];
  // /api/edit 绑定当前候选版本：隔离目录里放一份空产物、未验收的候选（会被标成过期，/api/edit 允许过期候选）。
  fs.writeFileSync(path.join(dir, 'auto', '5c51.json'), JSON.stringify({char: '屑', expected_count: 10, path: f.font_input.path, hash: f.font_input.hash, glyph: {char: '屑', strokes: [], medians: []}, bridges: [], order: [], reversed: [], review: 'pending', status: 'needs_review', reasons: [], revision: 'fixture', source: {}}));
  fs.writeFileSync(draftFile(dir, '屑'), JSON.stringify({id: 'production-5c51', char: '屑', font: f.font_input.font, hash: f.font_input.hash, bridges: f.draft.bridges, automatic_bridges: f.draft.bridges,
    preserve_bridges: f.draft.bridges, cap_precision: 'native', cut_style: 'straight', auto_recovery: false, order: f.draft.order, reversed: f.draft.reversed, extra_endpoints: [], updated_at: f.draft.updated_at}));
  const port = await new Promise(ok => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const p = probe.address().port; probe.close(() => ok(p)); }); });
  const base = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['app/server/index.mjs'], {cwd: root, env: {...process.env, PORT: String(port), DATA_DIR: dir}, stdio: ['ignore', 'pipe', 'pipe']});
  const api = async (route, body) => { const r = await fetch(base + route, body ? {method: 'POST', headers: {'Content-Type': 'application/json', Origin: base}, body: JSON.stringify(body)} : undefined); return r.json(); };
  try {
    await new Promise((res, rej) => { child.once('error', rej); child.stdout.once('data', res); });
    const state = await api('/api/state?id=production-5c51');
    assert.deepEqual(state.order, f.draft.order); assert.deepEqual(state.reversed.map(Boolean), f.draft.reversed.map(Boolean));
    const key = b => b.map(p => p.map(v => +v.toFixed(1)).join(',')).sort().join('|');
    const old = state.bridges.find(b => key(b) === key([[240.6, 803.8], [227.3, 773.1]]));
    const edit = {id: state.id, preserve_bridges: state.preserve_bridges, cap_precision: state.cap_precision, cut_style: state.cut_style, auto_recovery: state.auto_recovery, order: undefined, reversed: undefined};
    // 页面「删桥」：横折、撇 合成一块（区域 10→9）→ 其余 8 个区域方向不变、相对次序不变（槽位按旧先后改排），合并块走默认对应并列出。
    const removed = await api('/api/edit', {...edit, action: 'remove_bridge', bridges: state.bridges.filter(b => b !== old)});
    assert.equal(removed.raw.length, 9); assert.equal(removed.remap?.kept.length, 8); assert.equal(removed.remap?.auto.length, 1);
    const keptBefore = removed.remap.kept.map(j => state.order.indexOf(removed.remap.map.indexOf(j))), keptAfter = removed.remap.kept.map(j => removed.order.indexOf(j));
    assert.deepEqual(keptAfter, keptBefore.map(s => [...keptBefore].sort((a, b) => a - b).indexOf(s)), '保留区域的相对次序不变');
    removed.remap.kept.forEach(j => assert.equal(removed.reversed[j], state.reversed[removed.remap.map.indexOf(j)]));
    const savedRemoved = JSON.parse(fs.readFileSync(draftFile(dir, '屑'), 'utf8'));
    assert.deepEqual(savedRemoved.order, removed.order, '草稿写入的是带过来的笔序');
    // 「恢复提取的笔序与方向」仍是整体默认对应，不做映射。
    const restored = await api('/api/edit', {...edit, action: 'restore_order', bridges: removed.bridges});
    assert.equal(restored.remap, undefined);
  } finally { child.kill(); }
});
