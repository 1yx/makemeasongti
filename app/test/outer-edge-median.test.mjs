// 参考缘垂线中线（app/lib/bridges/outer-edge-median.mjs，OpenSpec folded-stroke-median-sampling design D26、D27）。
// 顶层两级分派：笔名 → 类 → 策略对象（类是用户主动定的；「类似提」沿用「常规提」，「竖钩」里的「类似竖」沿用「常规竖」），
// 再用零件库拼出五步纯几何流程。夹具是用户 2026-12-14 定稿的七笔：
//  汰 3 提（带瓣、凹弯、长锋；参考缘链两段、往返分叉在瓣心上方折返，折返端延拓到离瓣底一个半宽处）、
//  汰 7 点（宽窄差 4 倍、圆头收笔；参考缘尽头外两侧自然延拓后取中点，无折角）、
//  一 1 横（最常规的横：笔身等宽，收笔鳞是端头衬线区——鳞内不取垂线中点，笔身两侧曲线自然延拓到出墨迹）、
//  逊 3 横（类似提：两端渐细，起笔顿笔衬线是端头衬线区；起端由延拓补到墨迹头）、
//  中 1 竖（起笔衬线是斜切面下方的渐变段：按「半宽回到笔身」判出，直线延拓到墨迹头；收笔同样）、
//  中 4 竖（悬针竖穿过横：两端接合块是衬线区，直线延拓）、置 7 竖（斜竖、下端搭在横上）；
//  撇 9 笔、捺 5 笔、平撇 1 笔、横竖点各几笔（用户 2026-12-14 画）：撇、捺的起笔顿头／收笔尖／捺脚是端头衬线区，两端按直线延拓。
// 断言：中线各点离手调／现行自动中线 ≤ 6（撇捺起笔头没画到参考缘里的三笔另记）、端头位置、端头衬线区的判别、汰 7 末端无折角、按（笔名, 类）分派与沿用。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {pathToRings, outlineMedian} from '../lib/bridges/outline-median.mjs';
import {referenceMedian, strategyFor, kindOf, STRATEGIES, STRATEGY, joinRuns, fitCircle, extendNatural, linearNatural} from '../lib/bridges/outer-edge-median.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
const run = (char, k) => {
  const g = read(`data/reviewed/${char}.json`), hand = read(`data/hand-medians/${char}.json`);
  const info = pathToRings(g.strokes[k - 1]);
  const runs = hand.outer_edges.find(s => s.stroke === k).runs;
  const feature = read('data/catalog.json').characters[char].sequence[k - 1][0];
  return {r: referenceMedian(info, feature, runs, {strokePath: g.strokes[k - 1]}), hand: hand.strokes?.find(s => s.stroke === k)?.points ?? null, auto: outlineMedian(g.strokes[k - 1], feature).points, ring: info[0]};
};
const insideOf = ring => p => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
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
  const {r, hand: handM} = run('汰', 3);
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
  const {r, hand: handM, ring} = run('汰', 7);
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
  assert.ok(r.points.every(insideOf(ring)), '中线全在墨迹内');
});

test('一 1 横（最常规的横）：收笔鳞判为端头衬线区，鳞内不取垂线中点，笔身两侧曲线自然延拓到出墨迹，中线是一条直线', () => {
  const {r, auto, ring} = run('一', 1);
  assert.ok(r.points, r.reason);
  assert.ok(r.tailSerif, '收笔鳞（对边 53° 斜坡）判为端头衬线区');
  assert.equal(r.headSerif, null, '起笔斜切面不是衬线区');
  assert.equal(r.gaps.length, 0, '笔身没有中段鼓包');
  assert.ok(r.tailExt.pts.length > 20, `鳞区由延拓补足（${r.tailExt.pts.length} 点）`);
  const ys = r.points.map(p => p[1]);
  assert.ok(Math.max(...ys) - Math.min(...ys) < 1.5, `中线是直线（y 范围 ${Math.min(...ys).toFixed(1)}–${Math.max(...ys).toFixed(1)}）`);
  assert.ok(Math.abs(r.points[0][0] - 57.4) < 3 && Math.abs(r.points.at(-1)[0] - 977.4) < 4, `起 ${r.points[0].map(v => v.toFixed(1))} 止 ${r.points.at(-1).map(v => v.toFixed(1))}`);
  const h2g = sampleLine(auto, 60).map(p => distTo(p, r.points)), g2h = sampleLine(r.points, 60).map(p => distTo(p, auto));
  assert.ok(Math.max(...h2g, ...g2h) <= 6, `与现行自动中线最大差 ${Math.max(...h2g, ...g2h).toFixed(1)}（收笔端按规则比自动中线多走到鳞尖）`);
  assert.ok(r.points.every(insideOf(ring)), '中线全在墨迹内');
});

test('逊 3 横（更像提）：起笔顿笔衬线判为端头衬线区，起端由延拓补到墨迹头；两端渐细的笔身全程垂线中点', () => {
  const {r, auto, ring} = run('逊', 3);
  assert.ok(r.points, r.reason);
  assert.ok(r.headSerif, '起笔顿笔衬线判为端头衬线区');
  assert.equal(r.tailSerif, null, '收笔尖端没有衬线区');
  assert.equal(r.gaps.length, 0);
  assert.ok(r.headExt.pts.length >= 8, `起端由延拓补到墨迹头（${r.headExt.pts.length} 点）`);
  assert.ok(Math.abs(r.points[0][0] - 309.2) < 4 && Math.abs(r.points[0][1] - 353) < 4, `起 ${r.points[0].map(v => v.toFixed(1))}`);
  assert.ok(Math.abs(r.points.at(-1)[0] - 566.7) < 4 && Math.abs(r.points.at(-1)[1] - 507.5) < 4, `止 ${r.points.at(-1).map(v => v.toFixed(1))}`);
  const h2g = sampleLine(auto, 60).map(p => distTo(p, r.points)), g2h = sampleLine(r.points, 60).map(p => distTo(p, auto));
  assert.ok(Math.max(...h2g, ...g2h) <= 6, `与现行自动中线最大差 ${Math.max(...h2g, ...g2h).toFixed(1)}`);
  const rs = r.stations.map(st => st.r);
  assert.ok(rs[0] > 30 && rs.at(-1) < 10, `半宽 ${rs[0].toFixed(1)} → ${rs.at(-1).toFixed(1)}`);
  assert.ok(maxTurn(r.points) < 25, `相邻段最大转角 ${maxTurn(r.points).toFixed(1)}°`);
  assert.ok(r.points.every(insideOf(ring)), '中线全在墨迹内');
});

test('工具：相邻段首尾相接的外缘合成一条链；拟合圆与自然延拓', () => {
  // 首尾相接的段拼成一条；不相接的各自独立（两段就是一笔的两条边，没有外缘内缘之分）
  const a = joinRuns([[[0, 0], [1, 0], [2, 0]], [[2, 0], [3, 0]], [[3, 0], [4, 1]]]);
  assert.deepEqual(a.chain, [[0, 0], [1, 0], [2, 0], [3, 0], [4, 1]]); assert.deepEqual(a.others, []);
  const b = joinRuns([[[0, 0], [0, 100]], [[10, 0], [10, 80]], [[0, 100], [0, 140]]]);
  assert.deepEqual(b.chain, [[0, 0], [0, 100], [0, 140]], '首尾相接的先拼，最长的作参考缘'); assert.deepEqual(b.others, [[[10, 0], [10, 80]]]);
  const c2 = joinRuns([[[0, 0], [0, 100]], [[0, 104], [0, 140]]]);
  assert.deepEqual(c2.chain, [[0, 0], [0, 100], [0, 140]], '首尾相距 ≤ 6 也算相接，相接处的点只留一个'); assert.deepEqual(c2.others, []);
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
  assert.match(referenceMedian([[[0, 0], [10, 0], [10, 10], [0, 10]]], '横', []).reason, /没有参考缘/);
});

test('按（笔名, 类）两级分派：横、竖、撇、捺、平撇的端头衬线区按直线延拓，点按 C¹ 圆弧；平撇／类似提沿用，类似竖沿用常规竖；未知笔名走默认', () => {
  assert.equal(strategyFor('竖').ends, 'linear');
  assert.equal(strategyFor('横').ends, 'linear');
  assert.equal(strategyFor('撇').ends, 'linear');
  assert.equal(strategyFor('捺').ends, 'linear');
  assert.equal(strategyFor('平撇').ends, 'linear', '平撇与撇共用一套');
  assert.equal(strategyFor('点').ends, 'natural');
  assert.equal(STRATEGIES.平撇.kinds.常规平撇, STRATEGY.常规撇, '平撇的「常规平撇」直接引用常规撇');
  assert.equal(strategyFor('不存在').ends, 'natural');
  assert.equal(strategyFor(null).ends, 'natural');
  assert.equal(strategyFor('竖钩').ends, 'natural', '竖钩默认还没定规则，走默认');
  assert.equal(strategyFor('竖钩', '类似竖').ends, 'linear', '类似竖沿用常规竖');
  assert.equal(strategyFor('横', '类似提'), strategyFor('提'), '类似提在 STRATEGIES 里直接引用常规提的策略对象');
  assert.equal(STRATEGIES.横.kinds.类似提, STRATEGY.常规提);
  assert.equal(kindOf('横', read('data/reviewed/逊.json').strokes[2]), '类似提');
  assert.equal(kindOf('横', read('data/reviewed/一.json').strokes[0]), null, '常规横判不出「类似提」就用默认类');
  const {r: v} = run('中', 1), {r: h} = run('一', 1), {r: t} = run('逊', 3), {r: p} = run('拿', 7), {r: n} = run('木', 4);
  assert.deepEqual([v.kind, v.strategy.ends], ['常规竖', 'linear']);
  assert.deepEqual([h.kind, h.strategy.ends], ['常规横', 'linear']);
  assert.deepEqual([t.kind, t.strategy.ends], ['类似提', 'natural']);
  assert.deepEqual([p.kind, p.strategy.ends], ['常规撇', 'linear'], '平撇默认就是常规撇');
  assert.deepEqual([n.kind, n.strategy.ends], ['常规捺', 'linear']);
  // 直线延拓是直线：延拓点都在末段拟合直线上
  const ext = linearNatural([[0, 0], [0, 100], [0, 200], [0, 300]], {reach: 60, step: 10});
  assert.ok(ext.every(p => Math.abs(p[0]) < 1e-9)); assert.deepEqual(ext.map(p => p[1]), [310, 320, 330, 340, 350, 360]);
});

// 三笔竖：端头衬线区（起笔顿笔／接合块／斜切面下方的渐变）按「半宽回到笔身」切干净，直线延拓到墨迹两端
test('中 1、中 4、置 7 竖：端头衬线区按半宽回到笔身切干净，两端按直线延拓', () => {
  const cases = [['中', 1, [142.9, 659.9], [142.2, 219.9], 2.5], ['中', 4, [508.4, 852.1], [507.4, -73.9], 2.5], ['置', 7, [506.0, 599.6], [463.9, 439.6], 3.5]];
  for (const [char, k, head, tail, tol] of cases) {
    const {r, auto, ring} = run(char, k);
    assert.ok(r.points, r.reason);
    assert.ok(r.headSerif && r.tailSerif, `${char}${k}：两端都有衬线区（起 ${JSON.stringify(r.headSerif)} 收 ${JSON.stringify(r.tailSerif)}）`);
    assert.equal(r.gaps.length, 0, `${char}${k}：笔身没有中段鼓包`);
    assert.ok(Math.abs(r.points[0][0] - head[0]) < 3 && Math.abs(r.points[0][1] - head[1]) < 3, `${char}${k} 起 ${r.points[0].map(v => v.toFixed(1))}`);
    assert.ok(Math.abs(r.points.at(-1)[0] - tail[0]) < 3 && Math.abs(r.points.at(-1)[1] - tail[1]) < 3, `${char}${k} 止 ${r.points.at(-1).map(v => v.toFixed(1))}`);
    const h2g = sampleLine(auto, 60).map(p => distTo(p, r.points)), g2h = sampleLine(r.points, 80).map(p => distTo(p, auto));
    assert.ok(Math.max(...h2g, ...g2h) <= tol, `${char}${k} 与现行自动中线最大差 ${Math.max(...h2g, ...g2h).toFixed(1)}`);
    assert.ok(r.points.every(insideOf(ring)), `${char}${k} 中线全在墨迹内`);
  }
  // 中 1：起笔衬线区要一直切到 y≈613（斜切面下方 r 平滑回落的那段也是衬线，用户 2026-12-14 圈出），而不是只切到 641
  const {r} = run('中', 1);
  assert.ok(r.stations[0].p[1] < 618, `中 1 笔身首站 y=${r.stations[0].p[1].toFixed(1)}（须 < 618）`);
});

// 撇、捺、平撇、横、竖、点（用户 2026-12-14 画）：同一套五步规则直接出中线，端头衬线区（起笔顿头／收笔尖／捺脚／鳞／接合块）按直线延拓。
// 八 2、人 2 的起笔顿头没画进参考缘（八 2 从顿头下面开始画，人 2 起点在撇捺交叉的尖点上），拿 1 整笔渐细没有几何分界——这三笔的起端另记，不在这里断言
test('撇 9 笔、捺 5 笔、平撇、横、竖、点：与现行自动中线对照', () => {
  const cases = [
    // [字, 笔, 与自动中线最大差上限]
    ['丫', 2, 6], ['头', 4, 3], ['人', 1, 3], ['八', 1, 3], ['米', 2, 3], ['米', 5, 5], ['灵', 5, 6],
    ['拿', 7, 5],
    ['木', 4, 3], ['米', 6, 3], ['拿', 2, 3],
    ['木', 1, 3], ['米', 3, 3], ['木', 2, 3], ['米', 4, 3], ['米', 1, 5],
  ];
  for (const [char, k, tol] of cases) {
    const {r, auto, ring} = run(char, k);
    assert.ok(r.points, r.reason);
    const h2g = sampleLine(auto, 60).map(p => distTo(p, r.points)), g2h = sampleLine(r.points, 80).map(p => distTo(p, auto));
    const worst = sampleLine(auto, 60).map((p, i) => [h2g[i], p]).sort((x, y) => y[0] - x[0])[0];
    assert.ok(Math.max(...h2g, ...g2h) <= tol, `${char}${k}（${r.kind}）与自动中线最大差 ${Math.max(...h2g, ...g2h).toFixed(1)}（自动中线点 ${worst[1].map(v => v.toFixed(0))}）`);
    assert.ok(r.points.every(insideOf(ring)), `${char}${k} 中线全在墨迹内`);
    assert.ok(['常规横', '常规竖', '常规撇', '常规捺', '常规点'].includes(r.kind), `${char}${k} 归到 ${r.kind}`);
  }
  // 木 1 的参考缘画进了收笔鳞的下缘（用户：参考缘画多了，保持直线就好）：鳞前那段与鳞并成一个端头衬线区，中线是一条直线
  const {r} = run('木', 1);
  assert.equal(r.gaps.length, 0, '鳞前的鼓包并进衬线区，不是中段鼓包');
  const ys = r.points.map(p => p[1]);
  assert.ok(Math.max(...ys) - Math.min(...ys) < 2, `木 1 中线是直线（y 范围 ${Math.min(...ys).toFixed(1)}–${Math.max(...ys).toFixed(1)}）`);
  // 起／收笔顿头没画进参考缘的两笔：起端在自动中线起笔点 25 以内（参考缘从顿头下面开始画，由直线延拓补；对边按自己的走势圆弧延拓）
  for (const [char, k] of [['八', 2], ['拿', 1]]) {
    const {r, auto} = run(char, k);
    const d = Math.hypot(r.points[0][0] - auto[0][0], r.points[0][1] - auto[0][1]);
    assert.ok(d <= 25, `${char}${k} 起点 (${r.points[0].map(v => v.toFixed(1))}) 离自动中线起点 (${auto[0]}) ${d.toFixed(1)}`);
  }
});

// 覆盖撇／覆盖捺（用户 2026-12-14：这一撇／捺的起笔被别的笔画盖住；两条参考缘就是这一笔的两条边，彻底放弃外缘内缘的说法）：
// 右侧参考缘向上做 C¹ 曲线延拓，对左侧参考缘打垂线取中点，算出的中线与上边（别笔的边）的交点就是起笔点；第二段起点之前的站是切面区，不量。
test('覆盖撇 木 3、覆盖捺 人 2：两条参考缘；起笔点是中线延上去与上边的交点', () => {
  const m = run('木', 3);
  assert.ok(m.r.headExt.cap, '木 3 识别为两条边');
  assert.ok(m.hand, '用户手调过 木 3');
  const h2g = sampleLine(m.hand, 80).map(p => distTo(p, m.r.points)), g2h = sampleLine(m.r.points, 120).map(p => distTo(p, m.hand));
  assert.ok(Math.max(...h2g, ...g2h) <= 4, `木 3 与手调最大差 ${Math.max(...h2g, ...g2h).toFixed(1)}`);
  assert.ok(Math.hypot(m.r.points[0][0] - 467.8, m.r.points[0][1] - 590.1) < 4, `木 3 起笔点 ${m.r.points[0].map(v => v.toFixed(1))}（手调 (467.8, 590.1)）`);
  const n = run('人', 2);
  assert.ok(n.r.headExt.cap, '人 2 识别为两条边');
  assert.ok(n.hand, '用户手调过 人 2');
  // 人 2 的起笔点：中线延到撇的下缘弧上出墨迹处 (517, 710)；用户手画的 (515, 688) 靠下 22——待用户定，先只比 y < 685 的笔身
  const nh = sampleLine(n.hand.filter(p => p[1] < 685), 60).map(p => distTo(p, n.r.points)), ng = sampleLine(n.r.points.filter(p => p[1] < 685), 100).map(p => distTo(p, n.hand));
  assert.ok(Math.max(...nh, ...ng) <= 5, `人 2 笔身与手调最大差 ${Math.max(...nh, ...ng).toFixed(1)}`);
  assert.ok(n.r.points[0][1] > 695 && n.r.points[0][1] < 720, `人 2 起笔点 ${n.r.points[0].map(v => v.toFixed(1))}（在撇的下缘弧上）`);
  // 两条边：垂线优先打到第二段上
  assert.ok(m.r.stations.filter(st => st.viaOther).length > m.r.stations.length * 0.5, '木 3 多数站的对边是第二段参考缘');
  assert.ok(n.r.stations.filter(st => st.viaOther).length > n.r.stations.length * 0.5, '人 2 多数站的对边是第二段参考缘');
});
