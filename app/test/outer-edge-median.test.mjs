// 外缘垂线中线（app/lib/bridges/outer-edge-median.mjs，OpenSpec folded-stroke-median-sampling design D26）：
// 用画板上手画的外缘链算中线，五步纯几何规则。夹具是用户 2026-12-14 定稿的两笔：
//  汰 3 提（带瓣、凹弯、长锋；外缘链两段、往返分叉在瓣心上方折返，折返端延拓到离瓣底一个半宽处）、
//  汰 7 点（宽窄差 4 倍、圆头收笔；外缘尽头外两侧自然延拓后取中点，无折角）。
// 断言：中线各点离手调中线 ≤ 6、手调中线各处离中线 ≤ 6（汰 3 手调里折返点以下那段按新规则不再画，只比折返点以上）、
// 分叉折返点的位置与折返端、汰 7 末端不出墨迹且无折角（相邻段转角 < 25°）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {pathToRings} from '../lib/bridges/outline-median.mjs';
import {outerEdgeMedian, joinRuns, fitCircle, extendNatural} from '../lib/bridges/outer-edge-median.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
const tai = () => {
  const g = read('data/reviewed/汰.json'), hand = read('data/hand-medians/汰.json');
  return {g, hand};
};
const run = (g, hand, k) => {
  const info = pathToRings(g.strokes[k - 1]);
  const runs = hand.outer_edges.find(s => s.stroke === k).runs;
  return {r: outerEdgeMedian(info, runs), hand: hand.strokes.find(s => s.stroke === k).points, ring: info[0]};
};
const distTo = (p, l) => { let bd = 1e9; for (let i = 1; i < l.length; i++) { const a = l[i - 1], b = l[i], vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2)); bd = Math.min(bd, Math.hypot(p[0] - a[0] - vx * t, p[1] - a[1] - vy * t)); } return bd; };
const sampleLine = (pts, K) => {
  const c = [0]; for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const T = c[c.length - 1], out = [];
  for (let m = 0; m < K; m++) {
    const s = T * m / (K - 1); let i = 0; while (i + 1 < c.length - 1 && c[i + 1] < s) i++;
    const t = (s - c[i]) / ((c[i + 1] - c[i]) || 1);
    out.push([pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t]);
  }
  return out;
};
const maxTurn = line => {
  let worst = 0;
  for (let i = 1; i < line.length - 1; i++) {
    const u = [line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]], v = [line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]];
    const lu = Math.hypot(...u) || 1, lv = Math.hypot(...v) || 1;
    worst = Math.max(worst, Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv)))) * 180 / Math.PI);
  }
  return worst;
};

test('汰 3 提：沿外缘垂线取中点，凹弯处缓慢过渡，往返在去程／回程交点折返并延拓到离瓣底一个半宽处', () => {
  const {g, hand} = tai();
  const {r, hand: handM} = run(g, hand, 3);
  assert.ok(r.points, r.reason);
  assert.ok(r.gaps.length >= 1, '凹弯／岔口处检测到突兀鼓包区间');
  assert.equal(r.fork?.kind, 'cross', '去程与回程有真实交点');
  const X = r.fork.X;
  assert.ok(Math.abs(X[0] - 174.2) < 2 && Math.abs(X[1] + 15.2) < 3, `交点在瓣心上方 (${X.map(v => v.toFixed(1))})`);
  const tip = r.fork.tip;
  assert.ok(tip && Math.abs(tip[0] - 172.5) < 2.5 && Math.abs(tip[1] + 34.4) < 3, `折返端 (${tip?.map(v => v.toFixed(1))})`);
  assert.ok(Math.abs(r.fork.R - Math.hypot(tip[0] - r.fork.bottom[0], tip[1] - r.fork.bottom[1])) < 1.5, '第二条线的长度等于第一条（折返端离瓣底 = 半宽）');
  assert.ok(r.skipped.length > 20, '燕尾段不取中线');
  // 中线里恰有两次经过交点附近：去程 → 交点 → 折返端 → 交点 → 回程
  const nearX = r.points.filter(p => Math.hypot(p[0] - X[0], p[1] - X[1]) < 1.5).length;
  assert.ok(nearX >= 2, `去程与回程都经过交点（${nearX} 次）`);
  // 与手调中线对照：手调线折返点以下那段（走到瓣心的小回头）按新规则就是现在的折返端，整段都比
  const h2g = sampleLine(handM, 80).map(p => distTo(p, r.points));
  const g2h = sampleLine(r.points, 160).map(p => distTo(p, handM));
  assert.ok(Math.max(...h2g) <= 6, `手调 → 中线最大 ${Math.max(...h2g).toFixed(1)}`);
  assert.ok(Math.max(...g2h) <= 6, `中线 → 手调最大 ${Math.max(...g2h).toFixed(1)}`);
  assert.ok(Math.abs(r.points[0][0] - 66) < 3 && Math.abs(r.points[0][1] - 199) < 3, `起笔在入笔尾巴正中 (${r.points[0].map(v => v.toFixed(1))})`);
  assert.ok(Math.abs(r.points.at(-1)[0] - 343) < 3 && Math.abs(r.points.at(-1)[1] - 677) < 3, `收笔到锋尖 (${r.points.at(-1).map(v => v.toFixed(1))})`);
});

test('汰 7 点：宽窄差 4 倍不触发过渡；圆头收笔两侧自然延拓后取中点，末端无折角、不出墨迹', () => {
  const {g, hand} = tai();
  const {r, hand: handM, ring} = run(g, hand, 7);
  assert.ok(r.points, r.reason);
  assert.equal(r.gaps.length, 0, '平滑加粗不是突兀鼓包');
  assert.equal(r.fork, null, '没有往返');
  assert.ok(r.extended.length >= 5, `圆头之外延拓取中点 ${r.extended.length} 站`);
  const h2g = sampleLine(handM, 80).map(p => distTo(p, r.points));
  const g2h = sampleLine(r.points, 120).map(p => distTo(p, handM));
  assert.ok(Math.max(...h2g) <= 6, `手调 → 中线最大 ${Math.max(...h2g).toFixed(1)}`);
  assert.ok(Math.max(...g2h) <= 6, `中线 → 手调最大 ${Math.max(...g2h).toFixed(1)}`);
  assert.ok(maxTurn(r.points) < 25, `相邻段最大转角 ${maxTurn(r.points).toFixed(1)}°（端帽处不拐弯）`);
  const end = r.points.at(-1);
  assert.ok(Math.abs(end[0] - 670.8) < 6 && Math.abs(end[1] + 17.5) < 6, `末端 (${end.map(v => v.toFixed(1))})`);
  // 中线每一点都在轮廓内（偶奇规则）
  const inside = p => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  assert.ok(r.points.every(inside), '中线全在墨迹内');
});

test('工具：相邻段首尾相接的外缘合成一条链；拟合圆与自然延拓', () => {
  const chain = joinRuns([[[0, 0], [1, 0], [2, 0]], [[2, 0], [3, 0]], [[3, 0], [4, 1]]]);
  assert.deepEqual(chain, [[0, 0], [1, 0], [2, 0], [3, 0], [4, 1]]);
  // 四分之一圆弧上的点：拟合圆回到圆心、半径
  const arc = [];
  for (let i = 0; i <= 20; i++) { const a = i / 20 * Math.PI / 2; arc.push([100 + 50 * Math.cos(a), 50 * Math.sin(a)]); }
  const c = fitCircle(arc);
  assert.ok(Math.abs(c.cx - 100) < 0.5 && Math.abs(c.cy) < 0.5 && Math.abs(c.r - 50) < 0.5);
  const ext = extendNatural(arc, {reach: 20, step: 2});
  assert.ok(ext.length >= 9);
  // 延拓点仍在同一个圆上（C¹、同曲率）
  for (const p of ext) assert.ok(Math.abs(Math.hypot(p[0] - 100, p[1]) - 50) < 1.5, `(${p.map(v => v.toFixed(1))})`);
  // 直线的延拓是直线
  const line = Array.from({length: 10}, (_, i) => [i * 10, 0]);
  for (const p of extendNatural(line, {reach: 30, step: 5})) assert.ok(Math.abs(p[1]) < 1e-6);
  // 没有外缘或外缘太短时说明原因
  assert.match(outerEdgeMedian([[[0, 0], [10, 0], [10, 10], [0, 10]]], []).reason, /没有外缘/);
});
