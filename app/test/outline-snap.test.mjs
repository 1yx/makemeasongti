// 轮廓边吸附（app/lib/outline-snap.mjs）单测：真字轮廓上的连续吸附拖动、薄笔画防跨边跳变、跨过半周不翻转、
// 拐角轻磁吸、跨 0/L 接缝切片（正反方向）、往回撤回、以及保存折线还原回环弧段。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {pathToRings} from '../lib/bridges/outline-median.mjs';
import {prepareRings, pointAt, snapNearest, advanceSnap, sliceRing, reconstructArc, hitRunHandle, hitRunBody} from '../lib/outline-snap.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const strokeRings = (char, k) => {
  const g = JSON.parse(fs.readFileSync(path.join(root, `data/reviewed/${char}.json`), 'utf8'));
  return prepareRings(pathToRings(g.strokes[k - 1]));
};

test('薄横（编 6）：沿下缘拖动时纵坐标晃到更靠近上缘，仍锁在下缘、不跨边跳变', () => {
  const rings = strokeRings('编', 6);
  assert.equal(rings.length, 1);
  const R = rings[0];
  // 编6 是 x∈[455.7, 861.2]、y∈[525.3, 556] 的 30.7px 薄横
  const start = snapNearest(rings, [470, 520], {cornerSnap: 0});
  assert.ok(Math.abs(start.pt[1] - 525.3) < 0.2, '落在下缘');
  let u = start.u;
  // 模拟鼠标从左拖到右，中段向上偏到 y=545（离上缘 556 只有 11，离下缘 525.3 有 20！）
  for (let x = 490; x <= 840; x += 25) {
    const y = x > 550 && x < 750 ? 545 : 522;
    const next = advanceSnap(R, u, start.u, [x, y], {cornerSnap: 0});
    u = next.u;
    assert.ok(Math.abs(next.pt[1] - 525.3) < 0.2, `x=${x} 不跳到上缘，实际 y=${next.pt[1]}`);
  }
  const poly = sliceRing(R, start.u, u);
  assert.equal(poly.length, 2);
  assert.ok(Math.abs(poly[0][1] - 525.3) < 0.2 && Math.abs(poly[1][1] - 525.3) < 0.2);
  assert.ok(poly[1][0] - poly[0][0] > 350);
});

test('长外缘跨过半周（七 2 竖弯钩）：从竖顶左沿→弯底→钩右一路拖超过半周长，绝不翻到内侧，保存后可完整还原', () => {
  const rings = strokeRings('七', 2);
  const R = rings[0];
  // 七2 竖顶左角在 (361.5, 846.8)，钩尖在 (879.6, 214)
  const start = snapNearest(rings, [360, 848], {cornerSnap: 10});
  assert.equal(start.corner, true, '吸到竖顶左角');
  // 构造一条粗略的「鼠标外侧拖拽轨迹」：竖左外侧 → 弯底外侧 → 钩右外侧
  const mouse = [
    [340, 750], [340, 600], [340, 450], [340, 300], [345, 160],
    [380, 60], [460, 10], [580, -10], [720, -10], [840, 5],
    [895, 50], [895, 130], [885, 212],
  ];
  let u = start.u;
  for (const q of mouse) {
    const next = advanceSnap(R, u, start.u, q, {cornerSnap: 10});
    u = next.u;
  }
  const span = Math.abs(u - start.u);
  assert.ok(span > R.L * 0.5, `总弧长 ${span.toFixed(0)} 超过半周长 ${(R.L / 2).toFixed(0)}`);
  const poly = sliceRing(R, start.u, u);
  assert.ok(poly.length > 50);
  // 经过竖左、弯底、钩右
  assert.ok(poly.some(p => p[0] < 380 && p[1] > 500), '经过竖的左侧');
  assert.ok(poly.some(p => p[0] > 500 && p[0] < 750 && p[1] < 20), '经过弯的下侧');
  assert.ok(poly.some(p => p[0] > 875 && p[1] > 100), '经过钩的右侧');
  // 还原后弧长、起止点一致
  const rec = reconstructArc(rings, poly);
  assert.ok(rec, '还原成功');
  assert.ok(Math.abs(Math.abs(rec.uEnd - rec.uStart) - span) < 2, '还原弧长不翻到另一半');
  assert.ok(Math.hypot(pointAt(R, rec.uStart)[0] - poly[0][0], pointAt(R, rec.uStart)[1] - poly[0][1]) < 0.5);
  assert.ok(Math.hypot(pointAt(R, rec.uEnd)[0] - poly.at(-1)[0], pointAt(R, rec.uEnd)[1] - poly.at(-1)[1]) < 0.5);
});

test('点（汰 7）：去掉起笔切面，从切面右上角沿右侧外缘拖到收笔，并支持往回撤回与跨接缝切片', () => {
  const rings = strokeRings('汰', 7);
  const R = rings[0];
  // 起笔切面两端：(519.2, 154.6) 与 (529.4, 171)；右侧外缘是从 (529.4, 171) 往右下绕到 (680, -15)
  const start = snapNearest(rings, [531, 173], {cornerSnap: 10});
  assert.equal(start.corner, true, '吸到起笔切面右角');
  assert.ok(Math.hypot(start.pt[0] - 529.4, start.pt[1] - 171) < 1);
  let u = start.u;
  for (const q of [[600, 145], [665, 95], [705, 30], [690, -18]]) {
    u = advanceSnap(R, u, start.u, q, {cornerSnap: 8}).u;
  }
  const poly = sliceRing(R, start.u, u);
  assert.ok(poly.some(p => p[0] > 695), '落在右侧外缘（x > 695）');
  assert.ok(!poly.some(p => Math.hypot(p[0] - 519.2, p[1] - 154.6) < 1), '不包含起笔直切面左角');
  // 往回撤回
  const back = advanceSnap(R, u, start.u, [665, 95], {cornerSnap: 8});
  assert.ok(Math.abs(back.u - start.u) < Math.abs(u - start.u), '拖动往回走时顺滑缩回');
});

test('跨 0/L 接缝的正反方向切片与命中检测', () => {
  const sq = prepareRings([[[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]]]);
  const R = sq[0];
  assert.equal(R.L, 400);
  // 正向跨接缝：u=350 → u=450（经过 (0,0)）
  const fwd = sliceRing(R, 350, 450);
  assert.deepEqual(fwd, [[0, 50], [0, 0], [50, 0]]);
  // 反向跨接缝：u=50 → u=-50（经过 (0,0)）
  const bwd = sliceRing(R, 50, -50);
  assert.deepEqual(bwd, [[50, 0], [0, 0], [0, 50]]);
  // 拐角磁吸不跨薄边跳到对边
  const thin = prepareRings([[[0, 0], [200, 0], [200, 14], [0, 14]]]);
  const hit = snapNearest(thin, [20, -2], {cornerSnap: 12});
  assert.equal(hit.corner, false, '离角 20px > 12，不乱吸');
  const near = snapNearest(thin, [5, -2], {cornerSnap: 12});
  assert.deepEqual(near.pt, [0, 0], '吸到下边左角，不吸到上边左角 (0,14)');
  // 端点手柄与折线本体命中
  const runs = [{points: fwd}];
  assert.equal(hitRunHandle(runs, [1, 49], 10)?.handle, 'start');
  assert.equal(hitRunHandle(runs, [49, 1], 10)?.handle, 'end');
  assert.equal(hitRunBody(runs, [2, 2], 10)?.runIndex, 0);
  assert.equal(hitRunBody(runs, [80, 80], 10), null);
});
