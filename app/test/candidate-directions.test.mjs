// 候选的区域方向标记与修桥区的约定（2026-12-09 回归：刷新已验收产物时按新中线重算了 reversed，272 字里 228 字在修桥区倒着画）：
// reversed[区域] 相对「按当前切分桥重新提取的追踪中线」要不要反转，修桥区（bridgeState）每次重新提取后套它定展示方向；换中线不动它，
// 同步候选时按重新提取的追踪中线取、再把产物中线反着存回区域中线。已验收候选在修桥区展示的方向须与产物中线一致。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createContext} from '../server/context.mjs';
import {createBridgeStore} from '../server/bridge-store.mjs';
import {generate} from '../lib/production-core.mjs';
import {extract, endpointsFor, validateBridges, mergePieces} from '../lib/bridge-core.mjs';
import {defaultReversed} from '../lib/bridges/shared.mjs';
import {syncRegionDirections, directionMismatches, shownMedian, tracerRelative} from '../server/candidate-directions.mjs';

const root = new URL('../../', import.meta.url).pathname;
const dir = root + 'data';
const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/hand-medians.json', import.meta.url), 'utf8')).strokes;

test('同步：标记按重新提取的追踪中线取（追踪中线与书写方向相反的笔为 true），区域中线反着存回；修桥区展示方向与产物中线一致', () => {
  // 三个区域：0 横、1 竖、2 撇折；槽位顺序 横、撇折、竖（order[槽位]＝区域）。产物中线按槽位给，都是书写方向。
  const heng = [[100, 500], [300, 500], [500, 500]], shu = [[400, 800], [400, 400]], zhe = [[600, 800], [500, 600], [450, 500]];
  // 重新提取的追踪中线（按区域）：横与撇折描反了，竖同向
  const traced = [[[500, 500], [300, 500], [100, 500]], shu, [[450, 500], [500, 600], [600, 800]]];
  const state = {order: [0, 2, 1], reversed: [false, false, false], medians: traced};
  const candidate = {order: [0, 2, 1], sequence: [['横'], ['撇折'], ['竖']], reversed: [false, false, false], medians: traced.map(m => [...m]), glyph: {medians: [heng, zhe, shu]}};
  const synced = syncRegionDirections(candidate, state, null);
  assert.deepEqual(candidate.reversed, [true, false, true]);
  assert.equal(synced.changed, 2);
  assert.deepEqual(candidate.medians[0], [...heng].reverse());
  assert.deepEqual(candidate.medians[1], shu);
  assert.deepEqual(candidate.medians[2], [...zhe].reverse());
  // 修桥区：重新提取的追踪中线套同步后的标记 → 与产物中线同向
  assert.deepEqual(synced.mismatches, []);
  assert.deepEqual(directionMismatches(candidate, {...state, reversed: candidate.reversed}), []);
  assert.deepEqual(shownMedian({...state, reversed: candidate.reversed}, 0), heng);
  assert.deepEqual(shownMedian({...state, reversed: candidate.reversed}, 2), zhe);
  // 从前的错法：按产物中线（已是书写方向）算标记 → 全 false → 描反了的两笔在修桥区就倒着画
  const wrong = {order: [0, 2, 1], sequence: [['横'], ['撇折'], ['竖']], glyph: {medians: [heng, zhe, shu]}};
  assert.deepEqual(wrong.sequence.map(([f], slot) => defaultReversed(f, wrong.glyph.medians[slot], undefined)), [false, false, false]);
  assert.deepEqual(directionMismatches(wrong, {...state, reversed: [false, false, false]}), [1, 2]);
  assert.equal(tracerRelative('竖', [[400, 400], [400, 800]], null), true, '竖从下往上描的就是反的');
  assert.equal(tracerRelative('横折钩', [[600, 800], [400, 400]], [[600, 800], [400, 400]]), false, '没有方向规则的笔名看参考中线');
});

const ctx = createContext(root, dir);
const store = createBridgeStore(ctx, {generate, extract, endpointsFor, validateBridges, mergePieces});
const readCandidate = char => { const f = ctx.files(char, 'auto'); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
const accepted = char => { const f = ctx.files(char, 'reviews'); if (!fs.existsSync(f)) return null; const r = JSON.parse(fs.readFileSync(f, 'utf8')); return ['reviewed_pass', 'automatic_pass'].includes(r.decision) ? r : null; };
// 核对的字：人工标准的字、回归字 纷 绍，加上本地刷新过中线的已验收候选（按码点排序取前 40，控制用时）
const refreshed = fs.readdirSync(dir + '/auto').filter(f => /^[0-9a-f]+\.json$/.test(f)).sort().map(f => String.fromCodePoint(parseInt(f.slice(0, -5), 16))).filter(c => ctx.catalog.characters[c] && readCandidate(c)?.median_refresh).slice(0, 40);
const chars = [...new Set([...fixtures.map(s => s.char), '纷', '绍', ...refreshed])].filter(c => ctx.catalog.characters[c]);

test('已验收候选在修桥区（重新提取后套 reversed）展示的方向与产物中线一致', () => {
  let checked = 0;
  const skipped = [];
  for (const char of chars) {
    const candidate = readCandidate(char);
    if (!candidate || !accepted(char) || !store.bridgeInput(char)) { skipped.push(char); continue; }
    const state = store.bridgeState(store.bridgeInput(char), candidate);
    assert.deepEqual(state.order, candidate.order, `${char}：修桥区的笔序应与候选一致`);
    const bad = directionMismatches(candidate, state);
    assert.deepEqual(bad, [], `${char}：修桥区里第 ${bad.join('、')} 笔画反了（候选 reversed ${JSON.stringify(candidate.reversed)}）`);
    checked++;
  }
  assert.ok(checked >= 10, `只核对了 ${checked} 个字：${skipped.join('')}`);
});
