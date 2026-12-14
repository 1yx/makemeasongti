// 参考缘垂线中线（OpenSpec folded-stroke-median-sampling，design D26；用户 2026-12-14 在 汰 3、汰 7、一 1、逊 3 上定稿）。
// 只用该笔的轮廓环与用户在画板上沿轮廓边吸附画出的参考缘链（data/hand-medians/<字>.json 的 outer_edges），
// 不看笔名、不用骨架、不做栅格化。字形坐标 x 向右、y 向上。
// 规则（五步，全是纯几何）：
//  1. 沿参考缘每 STEP 单位站一站，垂直于参考缘切线（前后各 TAN 单位的中心差分）向墨迹里打垂线，记半宽 r(s) = 弦长 / 2；
//     墨迹在哪一侧按「两侧探针在环内的多数」定。
//  2. 一维序列 r(s) 上的异常区间（陡跳 |dr/ds| > JUMP_STEP，或相邻斜率突变 |Δ(dr/ds)| > JUMP_SLOPE）：
//     往两侧扩到斜率回稳；贴近首／末端的区间并到端点，判为「端头衬线区」（如 一 1 收笔鳞、逊 3 起笔顿笔衬线）；
//     落在笔身中段的区间（两侧都是笔身，如 汰 3 岔口）用两端值与两端斜率的三次 Hermite 缓慢过渡，且不超过原 r(s)。
//     平滑加粗的点（汰 7：宽窄差 4 倍，|dr/ds| ≤ 0.34、单步斜率变化 < 0.05）不触发。
//  3. 等距偏置曲线 c(s) = p(s) + r(s)·n(s) 在参考缘曲率半径小于 r 处越过渐屈线，中线行进方向相对参考缘切线倒过来
//     （c'·T < 0，燕尾尖点、不再光滑）：这段往返分叉不取中线。
//  4. 分叉折返点是去程折线与回程折线最深入折返处的真实交点（没有交点时取相距 ≤ TOUCH 的最深重合点）；
//     若交点沿瓣轴（去程方向与回程反方向的角平分线）到瓣底轮廓的距离超过交点处笔身半宽 R，则把中线沿瓣轴延拓到离瓣底恰好 R 处的圆心 T，
//     在 T 折返（使「T 到瓣底的距离」＝「交点到侧壁的半宽 R」），中间燕尾一律不取（汰 3 提的瓣）。
//  5. 端头衬线区与参考缘尽头之外的端帽（起端、收端对称处理）：保留干净笔身的参考缘与对边，两条曲线各自按 C¹ 圆弧自然延拓，
//     在两条延拓曲线之间沿参考缘法向取中点，直到中点出墨迹（回缩 2）。既统一处理 一 1 收笔鳞、逊 3 起笔衬线，也处理 汰 7 圆头收笔（无折角）。
// 输出 {points, stations, skipped, fork, headSerif, tailSerif, headExt, tailExt, extended}。
const STEP = 4;          // 参考缘上的站距
const TAN = 8;           // 切线的中心差分半窗
const PROBE = 2.5;       // 判「墨在哪一侧」的探针距离
const JUMP_STEP = 0.52;  // 相邻站半宽每单位弧长的跳变门槛（覆盖 53° 鳞斜坡 0.66、起笔衬线 0.60、岔口 25）
const JUMP_SLOPE = 0.35; // 相邻站斜率突然改变量的门槛（抓住对边折角；平滑圆弧单步 < 0.05）
const SETTLE = 0.36;     // 异常区间两端回稳的斜率上限
const RISE = 0.32, FALL = -0.22; // 中段鼓包上坡／下坡回稳斜率
const SMOOTH_BACK = 2.2; // 回到光滑行进：c'·T 至少这么大
const SMOOTH_TURN = 18;  // 回到光滑行进：转角至多这么大（度）
const FORK_REACH = 25;   // 找去程／回程交点时向燕尾两侧各看几站
const TOUCH = 2.0;       // 没有交点时算重合的距离
const EXT_STEP = 2;      // 端头延拓的步长
const EXT_REACH = 80;    // 圆头／切面端帽延拓距离
const SERIF_REACH = 260; // 端头衬线区（长鳞、大顿笔）延拓距离

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// 最小二乘圆（Kåsa）
export function fitCircle(pts) {
  const n = pts.length;
  if (n < 3) return null;
  const mx = pts.reduce((s, p) => s + p[0], 0) / n, my = pts.reduce((s, p) => s + p[1], 0) / n;
  let Suu = 0, Suv = 0, Svv = 0, Suuu = 0, Svvv = 0, Suvv = 0, Svuu = 0;
  for (const [x, y] of pts) { const u = x - mx, v = y - my; Suu += u * u; Suv += u * v; Svv += v * v; Suuu += u * u * u; Svvv += v * v * v; Suvv += u * v * v; Svuu += v * u * u; }
  const det = Suu * Svv - Suv * Suv;
  if (Math.abs(det) < 1e-9) return null;
  const uc = (0.5 * (Suuu + Suvv) * Svv - 0.5 * (Svvv + Svuu) * Suv) / det, vc = (Suu * 0.5 * (Svvv + Svuu) - Suv * 0.5 * (Suuu + Suvv)) / det;
  const cx = mx + uc, cy = my + vc;
  return {cx, cy, r: pts.reduce((s, [x, y]) => s + Math.hypot(x - cx, y - cy), 0) / n};
}

// 把折线按弧长参数化
function parametrize(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i], pts[i - 1]));
  const total = cum[cum.length - 1];
  const at = s => {
    s = Math.max(0, Math.min(total, s));
    let i = 0; while (i + 1 < cum.length - 1 && cum[i + 1] < s) i++;
    const t = (s - cum[i]) / ((cum[i + 1] - cum[i]) || 1);
    return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t];
  };
  return {cum, total, at};
}

// 折线末端的 C¹ 圆弧自然延拓：末端切线取最后两点方向，曲率取末段拟合圆的曲率（圆心落在切线的哪一侧由拟合圆定）
export function extendNatural(pts, {reach = EXT_REACH, step = EXT_STEP, fitFrom = 0.4} = {}) {
  if (pts.length < 6) return [];
  const sub = pts.slice(Math.floor(pts.length * fitFrom));
  const circ = fitCircle(sub);
  const pEnd = pts[pts.length - 1], pPrev = pts[pts.length - 2];
  let tx = pEnd[0] - pPrev[0], ty = pEnd[1] - pPrev[1];
  const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
  const out = [];
  if (!circ || !(circ.r < 3000)) {
    for (let ds = step; ds <= reach; ds += step) out.push([pEnd[0] + tx * ds, pEnd[1] + ty * ds]);
    return out;
  }
  const sg = Math.sign((-ty) * (circ.cx - pEnd[0]) + tx * (circ.cy - pEnd[1])) || 1;
  const r = circ.r;
  const cx = pEnd[0] + (-ty) * sg * r, cy = pEnd[1] + tx * sg * r;
  const a0 = Math.atan2(pEnd[1] - cy, pEnd[0] - cx);
  for (let ds = step; ds <= reach; ds += step) {
    const a = a0 + sg * (ds / r);
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

// 射线与折线的全部交点（s > sMin），按距离排
function rayHits(pts, closed, p, dir, sMin) {
  const hits = [], n = pts.length, m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const vx = b[0] - a[0], vy = b[1] - a[1], det = dir[0] * (-vy) - dir[1] * (-vx);
    if (Math.abs(det) < 1e-9) continue;
    const rx = a[0] - p[0], ry = a[1] - p[1];
    const s = (rx * (-vy) - ry * (-vx)) / det, t = (dir[0] * ry - dir[1] * rx) / det;
    if (s > sMin && t >= -1e-9 && t <= 1 + 1e-9) hits.push({s, pt: [p[0] + dir[0] * s, p[1] + dir[1] * s]});
  }
  hits.sort((u, v) => u.s - v.s);
  const clean = [];
  for (const h of hits) if (!clean.length || h.s - clean.at(-1).s > 0.3) clean.push(h);
  return clean;
}

function makeInside(ring) {
  const n = ring.length;
  return p => {
    let c = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  };
}

// 线段 [p1,p2] 与 [p3,p4] 的交点（含端点），平行或不相交给 null
function segCross(p1, p2, p3, p4) {
  const d1x = p2[0] - p1[0], d1y = p2[1] - p1[1], d2x = p4[0] - p3[0], d2y = p4[1] - p3[1];
  const det = d1x * (-d2y) - d1y * (-d2x);
  if (Math.abs(det) < 1e-9) return null;
  const rx = p3[0] - p1[0], ry = p3[1] - p1[1];
  const t = (rx * (-d2y) - ry * (-d2x)) / det, u = (d1x * ry - d1y * rx) / det;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return [p1[0] + d1x * t, p1[1] + d1y * t];
}

// 把外缘链的若干段接成一条（相邻段首尾相接时去掉重复点）
export function joinRuns(runs) {
  const chain = [];
  for (const run of runs ?? []) for (const p of run) {
    if (!chain.length || dist(p, chain[chain.length - 1]) > 0.05) chain.push([p[0], p[1]]);
  }
  return chain;
}

// rings：该笔的轮廓环数组（取最长的环），outerRuns：手画外缘的几段折线。
export function outerEdgeMedian(rings, outerRuns) {
  const ring = (rings ?? []).slice().sort((a, b) => b.length - a.length)[0];
  const chain = joinRuns(outerRuns);
  const fail = reason => ({points: null, reason, stations: [], skipped: [], fork: null, extended: []});
  if (!ring || ring.length < 3) return fail('没有轮廓');
  if (chain.length < 3) return fail('没有外缘');
  const inside = makeInside(ring);
  const C = parametrize(chain), total = C.total;
  if (total < 2 * STEP) return fail('外缘太短');

  // 第 1 步：每站的外缘切线、垂线方向、半宽
  const raw = [];
  for (let s = 0; ; s = Math.min(total, s + STEP)) {
    const p = C.at(s), a = C.at(Math.max(0, s - TAN)), b = C.at(Math.min(total, s + TAN));
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const tx = (b[0] - a[0]) / l, ty = (b[1] - a[1]) / l;
    raw.push({s, p, tx, ty, nx: -ty, ny: tx});
    if (s >= total) break;
  }
  let leftIn = 0, rightIn = 0;
  for (const st of raw) {
    if (inside([st.p[0] + st.nx * PROBE, st.p[1] + st.ny * PROBE])) leftIn++;
    if (inside([st.p[0] - st.nx * PROBE, st.p[1] - st.ny * PROBE])) rightIn++;
  }
  const side = leftIn >= rightIn ? 1 : -1;
  for (const st of raw) {
    st.nx *= side; st.ny *= side;
    const hits = rayHits(ring, true, st.p, [st.nx, st.ny], 1);
    st.hits = hits;
    st.rayR = hits.length ? hits[0].s / 2 : 0;
    st.exit = hits[0]?.pt ?? null;
  }
  // 链的首／末站若正落在轮廓顶点上（参考缘与对边在笔画的尖端相接），这一站的垂线贴着邻边掠过，量不出宽度：不当作量测站，
  // 端头由第 5 步的自然延拓补到尖端。只在最前／最后 2 站里找，离轮廓顶点 0.3 以内才算（环顶点可能被取整到 0.1）。
  const onRingVertex = p => ring.some(q => dist(p, q) < 0.3);
  for (const st of raw.slice(0, 2)) if (st.rayR > 0 && onRingVertex(st.p)) st.rayR = 0;
  for (const st of raw.slice(-2)) if (st.rayR > 0 && onRingVertex(st.p)) st.rayR = 0;
  const live = raw.filter(st => st.rayR > 0);
  if (live.length < 3) return fail('垂线打不到对边');

  // 第 2 步：一维异常区间（中段鼓包 → Hermite 过渡；贴近端点的 → 端头衬线区，由第 5 步双侧延拓）
  const M = raw.length, dr = new Array(M).fill(0), r0 = raw.map(st => st.rayR || NaN);
  for (let i = 1; i < M - 1; i++) dr[i] = (r0[i + 1] - r0[i - 1]) / Math.max(1, raw[i + 1].s - raw[i - 1].s);
  dr[0] = M > 1 ? (r0[1] - r0[0]) / Math.max(1, raw[1].s - raw[0].s) : 0;
  dr[M - 1] = M > 1 ? (r0[M - 1] - r0[M - 2]) / Math.max(1, raw[M - 1].s - raw[M - 2].s) : 0;
  const bad = new Array(M).fill(false);
  for (let i = 1; i < M - 1; i++) {
    if (!(r0[i] > 0)) { bad[i] = true; continue; }
    const dL = (r0[i] - r0[i - 1]) / Math.max(1, raw[i].s - raw[i - 1].s);
    const dR = (r0[i + 1] - r0[i]) / Math.max(1, raw[i + 1].s - raw[i].s);
    if (Math.max(Math.abs(dL), Math.abs(dR)) > JUMP_STEP || Math.abs(dR - dL) > JUMP_SLOPE) bad[i] = true;
  }
  const allGaps = [];
  for (let i = 0; i < M; i++) {
    if (!bad[i]) continue;
    let L = i, R = i;
    while (R + 1 < M && (bad[R + 1] || Math.abs(dr[R + 1]) > SETTLE)) R++;
    while (L > 0 && r0[L] > 0 && (Math.abs(dr[L]) > SETTLE || (r0[L] > r0[L - 1] + 1.4 && dr[L] > RISE))) L--;
    while (R < M - 1 && r0[R] > 0 && (Math.abs(dr[R]) > SETTLE || (r0[R] > r0[R + 1] + 0.8 && dr[R] < FALL))) R++;
    if (L <= 4) L = 0;
    if (R >= M - 5) R = M - 1;
    if (allGaps.length && L <= allGaps[allGaps.length - 1][1] + 4) allGaps[allGaps.length - 1][1] = Math.max(allGaps[allGaps.length - 1][1], R);
    else allGaps.push([L, R]);
    i = R;
  }
  const headSerif = allGaps.find(([L, R]) => L === 0 && R < M - 4) ?? null;
  const tailSerif = allGaps.find(([L, R]) => R === M - 1 && L > 3) ?? null;
  const gaps = allGaps.filter(([L, R]) => L > 0 && R < M - 1);
  const bodyStart = headSerif ? headSerif[1] : 0;
  const bodyEnd = tailSerif ? tailSerif[0] : M - 1;

  const rSmooth = r0.slice();
  const clampSlope = v => Math.max(-0.35, Math.min(0.35, v));
  for (const [L, R] of gaps) {
    const sL = raw[L].s, sR = raw[R].s, span = Math.max(1, sR - sL), rL = r0[L], rR = r0[R];
    const mL = L > 0 && r0[Math.max(0, L - 2)] > 0 ? clampSlope((r0[L] - r0[Math.max(0, L - 2)]) / Math.max(1, raw[L].s - raw[Math.max(0, L - 2)].s)) : 0;
    const mR = R < M - 1 && r0[Math.min(M - 1, R + 2)] > 0 ? clampSlope((r0[Math.min(M - 1, R + 2)] - r0[R]) / Math.max(1, raw[Math.min(M - 1, R + 2)].s - raw[R].s)) : 0;
    for (let k = L + 1; k < R; k++) {
      if (!(r0[k] > 0)) continue;
      const t = (raw[k].s - sL) / span, t2 = t * t, t3 = t2 * t;
      const val = (2 * t3 - 3 * t2 + 1) * rL + (t3 - 2 * t2 + t) * span * mL + (-2 * t3 + 3 * t2) * rR + (t3 - t2) * span * mR;
      rSmooth[k] = Math.min(r0[k], Math.max(1, val));
    }
  }
  const stations = raw.slice(bodyStart, bodyEnd + 1).filter(st => st.rayR > 0).map(st => {
    const k = raw.indexOf(st), r = rSmooth[k];
    return {...st, k, r, inGap: gaps.some(([L, R]) => k > L && k < R), mid: [st.p[0] + st.nx * r, st.p[1] + st.ny * r], end: [st.p[0] + st.nx * 2 * r, st.p[1] + st.ny * 2 * r]};
  });

  // 第 3 步：非光滑燕尾（中线相对外缘切线倒着走）
  const S = stations.length, skip = new Array(S).fill(false), dotT = new Array(S).fill(4), turn = new Array(S).fill(0);
  for (let i = 1; i < S - 1; i++) {
    const a = stations[i - 1].mid, c = stations[i].mid, b = stations[i + 1].mid;
    dotT[i] = (b[0] - a[0]) * stations[i].tx + (b[1] - a[1]) * stations[i].ty;
    const u1 = [c[0] - a[0], c[1] - a[1]], u2 = [b[0] - c[0], b[1] - c[1]];
    const l1 = Math.hypot(...u1) || 1, l2 = Math.hypot(...u2) || 1;
    turn[i] = Math.acos(Math.max(-1, Math.min(1, (u1[0] * u2[0] + u1[1] * u2[1]) / (l1 * l2)))) * 180 / Math.PI;
  }
  const tails = [];
  for (let i = 1; i < S - 1; i++) {
    if (dotT[i] >= 0) continue;
    let a = i, b = i;
    while (b + 1 < S - 1 && (dotT[b + 1] < 0 || turn[b + 1] > 45)) b++;
    while (a > 1 && (dotT[a] < SMOOTH_BACK || turn[a] > SMOOTH_TURN)) a--;
    while (b < S - 2 && (dotT[b] < SMOOTH_BACK || turn[b] > SMOOTH_TURN)) b++;
    tails.push({a, b});
    i = b;
  }

  // 第 4 步：去程与回程的真实交点＝分叉折返点
  let fork = null;
  for (const t of tails) {
    let best = null;
    const lo = Math.max(1, t.a - FORK_REACH), hi = Math.min(S - 2, t.b + FORK_REACH);
    for (let i = t.a; i >= lo; i--) for (let j = t.b; j <= hi; j++) {
      const X = segCross(stations[i - 1].mid, stations[i].mid, stations[j].mid, stations[j + 1].mid);
      if (X && (!best || i - j > best.depth)) best = {depth: i - j, cutA: i - 1, cutB: j + 1, X, kind: 'cross'};
    }
    if (!best) for (let i = t.a; i >= lo; i--) for (let j = t.b; j <= hi; j++) {
      const d = dist(stations[i].mid, stations[j].mid);
      if (d <= TOUCH && (!best || i - j > best.depth)) best = {depth: i - j, cutA: i, cutB: j, X: [(stations[i].mid[0] + stations[j].mid[0]) / 2, (stations[i].mid[1] + stations[j].mid[1]) / 2], kind: 'touch'};
    }
    if (best) {
      for (let k = best.cutA + 1; k < best.cutB; k++) skip[k] = true;
      // 交点处笔身半宽 R（第一条线长度）：沿瓣轴向前找瓣底 B，若 dist(X, B) > R，把折返点延拓到离瓣底恰好 R 的 T（第二条线长度 = 第一条线长度）
      const R = (stations[best.cutA].r + stations[best.cutB].r) / 2;
      const inPrev = stations[Math.max(0, best.cutA - 4)].mid, inCur = stations[best.cutA].mid;
      const outCur = stations[best.cutB].mid, outNext = stations[Math.min(S - 1, best.cutB + 4)].mid;
      const unit = (u, v) => { const dx = v[0] - u[0], dy = v[1] - u[1], l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l]; };
      const dIn = unit(inPrev, inCur), dOutBack = unit(outNext, outCur);
      let ax = dIn[0] + dOutBack[0], ay = dIn[1] + dOutBack[1];
      const al = Math.hypot(ax, ay) || 1; ax /= al; ay /= al;
      const hitB = rayHits(ring, true, best.X, [ax, ay], 1)[0];
      let tip = best.X, bottom = hitB?.pt ?? null;
      if (hitB && hitB.s > R + 1) {
        tip = [best.X[0] + ax * (hitB.s - R), best.X[1] + ay * (hitB.s - R)];
      }
      fork = {...best, R, axis: [ax, ay], bottom, tip};
    }
    else { for (let k = t.a + 1; k < t.b; k++) skip[k] = true; fork = {cutA: t.a, cutB: t.b, X: null, tip: null, kind: 'none'}; }
    break;  // 一条外缘链上只处理最前面的一处往返
  }

  const body = [];
  for (let i = 0; i < S; i++) {
    if (skip[i] || !inside(stations[i].mid)) continue;
    body.push(stations[i].mid);
    if (fork?.X && i === fork.cutA) {
      body.push(fork.X);
      if (fork.tip && dist(fork.tip, fork.X) > 1) { body.push(fork.tip); body.push(fork.X); }
    }
  }

  // 第 5 步：起端与收端的双侧自然延拓（统一处理端头衬线区、斜切面与圆头收笔）
  function extendEndDual(atStart, isSerif) {
    const valid = stations.filter((st, i) => !skip[i] && st.exit);
    const empty = {pts: [], ext: [], outerExt: [], oppExt: [], trimCount: 0};
    if (valid.length < 6) return empty;
    let refPts = valid.map(st => st.p), oppPts = valid.map(st => st.exit);
    if (atStart) { refPts = refPts.slice().reverse(); oppPts = oppPts.slice().reverse(); }
    let trimCount = 0;
    if (!isSerif) {
      const probe = extendNatural(refPts, {reach: 20, step: 3})[0];
      if (!probe) return empty;
      const dx = probe[0] - refPts.at(-1)[0], dy = probe[1] - refPts.at(-1)[1], l = Math.hypot(dx, dy) || 1;
      const nSign = atStart ? -side : side;
      const hits = rayHits(ring, true, probe, [-(dy / l) * nSign, (dx / l) * nSign], 0.2);
      const endMid = atStart ? body[0] : body.at(-1);
      const nearTip = hits.length >= 2;
      if (!nearTip && (!endMid || !inside([endMid[0] + dx / l * 3, endMid[1] + dy / l * 3]))) return empty;
      if (nearTip) {
        trimCount = Math.min(8, Math.floor(valid.length * 0.15), Math.max(0, valid.length - 8));
        if (trimCount > 0) oppPts = oppPts.slice(0, oppPts.length - trimCount);
      }
    }
    const reach = isSerif ? SERIF_REACH : EXT_REACH;
    const outerExt = extendNatural(refPts, {reach, step: EXT_STEP, fitFrom: 0.4});
    const oppExt = extendNatural(oppPts, {reach: reach + 60, step: EXT_STEP, fitFrom: 0.4});
    const keepTail = Math.max(10, trimCount + 6);
    const refFull = [...refPts.slice(-keepTail), ...outerExt];
    const oppFull = [...oppPts.slice(-keepTail), ...oppExt];
    const Rfull = parametrize(refFull);
    const startIdx = Math.max(0, (refFull.length - outerExt.length) - 1 - trimCount);
    const s0 = Rfull.cum[startIdx], nSign = atStart ? -side : side;
    const ext = [], pts = [];
    for (let s = s0 + EXT_STEP; s <= Rfull.total - TAN; s += EXT_STEP) {
      const p = Rfull.at(s), a = Rfull.at(Math.max(0, s - TAN)), b = Rfull.at(Math.min(Rfull.total, s + TAN));
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = -(b[1] - a[1]) / l * nSign, ny = (b[0] - a[0]) / l * nSign;
      const hit = rayHits(oppFull, false, p, [nx, ny], 1)[0];
      if (!hit) break;
      const mid = [(p[0] + hit.pt[0]) / 2, (p[1] + hit.pt[1]) / 2];
      if (!inside(mid)) break;
      pts.push(mid);
      ext.push({p, exit: hit.pt, mid, pastEnd: s > Rfull.cum[refFull.length - outerExt.length - 1]});
    }
    if (pts.length > 1) { pts.pop(); ext.pop(); }
    return {pts: atStart ? pts.reverse() : pts, ext, outerExt: [refPts.at(-1), ...outerExt], oppExt: [oppPts.at(-1), ...oppExt], trimCount};
  }

  const headExt = extendEndDual(true, !!headSerif);
  const tailExt = extendEndDual(false, !!tailSerif);
  const trimmedBody = body.slice(headExt.trimCount, body.length - tailExt.trimCount);
  const points = [...headExt.pts, ...trimmedBody, ...tailExt.pts];
  const extended = [...headExt.ext, ...tailExt.ext];
  const outerExtPts = [...(headExt.outerExt.length > 1 ? headExt.outerExt : []), ...(tailExt.outerExt.length > 1 ? tailExt.outerExt : [])];
  const oppExtPts = [...(headExt.oppExt.length > 1 ? headExt.oppExt : []), ...(tailExt.oppExt.length > 1 ? tailExt.oppExt : [])];

  return {points, stations, skipped: stations.filter((_, i) => skip[i]), fork, headSerif, tailSerif, headExt, tailExt, extended, outerExtPts, oppExtPts, side, gaps};
}
