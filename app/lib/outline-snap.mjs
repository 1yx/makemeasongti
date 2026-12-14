// 轮廓边吸附（#/median-lab 画外缘模式）：把笔画轮廓环按弧长参数化，支持鼠标点击拖动沿轮廓连续吸附画线、
// 贴近拐角轻磁吸、防薄笔画跨边跳变、跨过半周不翻转、可沿边拖动起止端点微调，以及从已保存的折线还原到环上弧段。
// 零依赖纯几何模块：前端画板（MedianLabPage）与 Node 单测共用。

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const round1 = v => Math.round(v * 10) / 10;
const roundPt = p => [round1(p[0]), round1(p[1])];
const mod = (x, m) => ((x % m) + m) % m;

// 环上从 u 到 s（模 L）的最短有符号增量，落在 (-L/2, L/2]
function shortestDelta(u, s, L) {
  let d = mod(s - u, L);
  if (d > L / 2) d -= L;
  return d;
}

// 点 q 到线段 ab 的最近点与参数 t ∈ [0, 1]
function projectSegment(a, b, q) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 > 1e-12 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2)) : 0;
  const pt = [a[0] + dx * t, a[1] + dy * t];
  return {t, pt, d: dist(q, pt)};
}

// 把 strokeOutlineInfo 的 rings 预处理为按弧长参数化的闭合环，顺便标出转角 ≥ 20° 的拐角顶点（端帽交角、折角、笔尖）
export function prepareRings(rawRings, {cornerAngle = 20} = {}) {
  const out = [];
  for (let ringIndex = 0; ringIndex < (rawRings?.length ?? 0); ringIndex++) {
    const raw = rawRings[ringIndex];
    if (!Array.isArray(raw) || raw.length < 3) continue;
    const pts = [];
    for (const p of raw) {
      if (!Array.isArray(p) || p.length !== 2) continue;
      if (!pts.length || dist(pts[pts.length - 1], p) > 1e-3) pts.push([+p[0], +p[1]]);
    }
    if (pts.length > 1 && dist(pts[0], pts[pts.length - 1]) <= 1e-3) pts.pop();
    const n = pts.length;
    if (n < 3) continue;
    const segLen = new Array(n);
    const cum = new Array(n + 1);
    cum[0] = 0;
    for (let i = 0; i < n; i++) {
      segLen[i] = dist(pts[i], pts[(i + 1) % n]);
      cum[i + 1] = cum[i] + segLen[i];
    }
    const L = cum[n];
    if (L <= 1e-3) continue;
    const corners = [];
    for (let i = 0; i < n; i++) {
      const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
      const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
      const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
      if (lu < 1e-6 || lv < 1e-6) continue;
      const cos = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv)));
      const angle = Math.acos(cos) * 180 / Math.PI;
      if (angle >= cornerAngle) corners.push({idx: i, s: cum[i], pt: pts[i], angle});
    }
    out.push({ringIndex, pts, segLen, cum, L, corners});
  }
  return out;
}

// 按弧长 u（允许超出 [0, L)，自动取模）求环上的坐标
export function pointAt(ring, u) {
  const {pts, segLen, cum, L} = ring;
  const n = pts.length;
  const s = mod(u, L);
  let lo = 0, hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= s) lo = mid; else hi = mid - 1;
  }
  const len = segLen[lo];
  const t = len > 1e-9 ? Math.max(0, Math.min(1, (s - cum[lo]) / len)) : 0;
  const a = pts[lo], b = pts[(lo + 1) % n];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

// 同一条边上的拐角磁吸：同时限制弧长差与欧氏距离，避免在薄笔画上跳到对边拐角
function snapCorner(ring, u, q, cornerSnap) {
  const p = pointAt(ring, u);
  if (!(cornerSnap > 0) || !ring.corners.length) return {u, pt: p, corner: false};
  let best = null;
  for (const c of ring.corners) {
    const du = shortestDelta(u, c.s, ring.L);
    if (Math.abs(du) > cornerSnap * 1.8) continue;
    const dp = dist(p, c.pt);
    if (dp > cornerSnap) continue;
    const dq = dist(q, c.pt);
    if (dq > cornerSnap * 2.2) continue;
    if (!best || dp < best.dp) best = {u: u + du, pt: [...c.pt], dp};
  }
  return best ? {u: best.u, pt: best.pt, corner: true} : {u, pt: p, corner: false};
}

// 全局最近边吸附（悬停预览与落笔定位）
export function snapNearest(preparedRings, q, {cornerSnap = 0} = {}) {
  let best = null;
  for (const ring of preparedRings) {
    const {pts, segLen, cum} = ring;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const hit = projectSegment(pts[i], pts[(i + 1) % n], q);
      if (!best || hit.d < best.d) best = {ring, s: cum[i] + hit.t * segLen[i], d: hit.d};
    }
  }
  if (!best) return null;
  const c = snapCorner(best.ring, best.s, q, cornerSnap);
  return {ringIndex: best.ring.ringIndex, u: c.u, pt: c.pt, dist: dist(q, c.pt), corner: c.corner};
}

// 拖动时的连续弧长追踪：从 uCur 跟着指针 q 沿环推进，利用「弧长绕路量 detour = max(0, |du| - 1.35 * chord)」抑制跨过薄笔画跳到对边，
// 同时允许沿同一条直边／曲边快速扫过任意长度，并能自然跨过半周、往回撤回甚至越过起点反向。
export function advanceSnap(ring, uCur, uStart, q, {cornerSnap = 0, detourWeight = 0.85} = {}) {
  const {pts, segLen, cum, L} = ring;
  const n = pts.length;
  const maxSpan = 0.98 * L;
  const pCur = pointAt(ring, uCur);
  let best = {u: uCur, pt: pCur, d: dist(q, pCur), score: dist(q, pCur)};
  for (let i = 0; i < n; i++) {
    const hit = projectSegment(pts[i], pts[(i + 1) % n], q);
    const s = cum[i] + hit.t * segLen[i];
    let du = shortestDelta(uCur, s, L);
    let u = uCur + du;
    let pt = hit.pt;
    let d = hit.d;
    if (Math.abs(u - uStart) > maxSpan) {
      u = uStart + Math.sign(u - uStart) * maxSpan;
      du = u - uCur;
      pt = pointAt(ring, u);
      d = dist(q, pt);
    }
    const chord = dist(pt, pCur);
    const detour = Math.max(0, Math.abs(du) - chord * 1.35);
    const score = d + detourWeight * detour;
    if (score < best.score) best = {u, pt, d, score};
  }
  const c = snapCorner(ring, best.u, q, cornerSnap);
  let u = c.u, pt = c.pt, corner = c.corner;
  if (Math.abs(u - uStart) > maxSpan) {
    u = uStart + Math.sign(u - uStart) * maxSpan;
    pt = pointAt(ring, u);
    corner = false;
  }
  return {u, pt, dist: dist(q, pt), corner};
}

// 沿环切出 uStart → uEnd 的精确折线（保持拖动方向，跨过 0/L 接缝安全）
export function sliceRing(ring, uStart, uEnd) {
  const {pts, segLen, cum, L} = ring;
  const n = pts.length;
  let span = uEnd - uStart;
  if (Math.abs(span) < 1e-6) return [roundPt(pointAt(ring, uStart))];
  const maxSpan = 0.98 * L;
  if (Math.abs(span) > maxSpan) {
    span = Math.sign(span) * maxSpan;
    uEnd = uStart + span;
  }
  const s0 = mod(uStart, L);
  let seg = 0, hi = n - 1;
  while (seg < hi) {
    const mid = (seg + hi + 1) >> 1;
    if (cum[mid] <= s0) seg = mid; else hi = mid - 1;
  }
  const raw = [pointAt(ring, uStart)];
  if (span > 0) {
    let idx = (seg + 1) % n;
    let uNext = uStart + (cum[seg + 1] - s0);
    if (uNext <= uStart + 1e-6) { uNext += segLen[idx]; idx = (idx + 1) % n; }
    for (let guard = 0; guard < n + 2 && uNext < uEnd - 1e-6; guard++) {
      raw.push([...pts[idx]]);
      uNext += segLen[idx];
      idx = (idx + 1) % n;
    }
  } else {
    let idx, uNext;
    if (s0 - cum[seg] > 1e-6) {
      idx = seg;
      uNext = uStart - (s0 - cum[seg]);
    } else {
      idx = (seg - 1 + n) % n;
      uNext = uStart - segLen[idx];
    }
    for (let guard = 0; guard < n + 2 && uNext > uEnd + 1e-6; guard++) {
      raw.push([...pts[idx]]);
      idx = (idx - 1 + n) % n;
      uNext -= segLen[idx];
    }
  }
  raw.push(pointAt(ring, uEnd));
  const clean = [roundPt(raw[0])];
  for (let i = 1; i < raw.length - 1; i++) {
    const p = roundPt(raw[i]);
    if (dist(clean[clean.length - 1], p) >= 0.05) clean.push(p);
  }
  const last = roundPt(raw[raw.length - 1]);
  if (clean.length === 1 || dist(clean[clean.length - 1], last) >= 0.05) clean.push(last);
  else clean[clean.length - 1] = last;
  return clean;
}

// 从已保存的外缘折线还原回环上的 (ringIndex, uStart, uEnd)，以便刷新后仍能拖动起止端点微调
export function reconstructArc(preparedRings, polyline) {
  if (!Array.isArray(polyline) || polyline.length < 2 || !preparedRings.length) return null;
  let bestRing = null, bestErr = Infinity;
  for (const ring of preparedRings) {
    const step = Math.max(1, Math.floor(polyline.length / 16));
    let sum = 0, count = 0;
    for (let i = 0; i < polyline.length; i += step) {
      let minD = Infinity;
      for (let j = 0; j < ring.pts.length; j++) {
        const hit = projectSegment(ring.pts[j], ring.pts[(j + 1) % ring.pts.length], polyline[i]);
        if (hit.d < minD) minD = hit.d;
      }
      sum += minD; count++;
    }
    const avg = sum / Math.max(1, count);
    if (avg < bestErr) { bestErr = avg; bestRing = ring; }
  }
  if (!bestRing || bestErr > 12) return null;
  const start = snapNearest([bestRing], polyline[0], {cornerSnap: 0});
  if (!start) return null;
  let uCur = start.u;
  const uStart = start.u;
  for (let i = 1; i < polyline.length; i++) {
    const next = advanceSnap(bestRing, uCur, uStart, polyline[i], {cornerSnap: 0});
    uCur = next.u;
  }
  return {ringIndex: bestRing.ringIndex, uStart, uEnd: uCur, points: polyline.map(roundPt)};
}

// 命中检测：端点手柄优先，其次折线本体（用于悬停高亮与双击删除）
export function hitRunHandle(runs, q, reach) {
  let best = null;
  for (let i = 0; i < runs.length; i++) {
    const pts = runs[i].points;
    if (!pts || pts.length < 2) continue;
    const ds = dist(q, pts[0]), de = dist(q, pts[pts.length - 1]);
    if (ds < reach && (!best || ds < best.d)) best = {runIndex: i, handle: 'start', d: ds};
    if (de < reach && (!best || de < best.d)) best = {runIndex: i, handle: 'end', d: de};
  }
  return best;
}

export function hitRunBody(runs, q, reach) {
  let best = null;
  for (let i = 0; i < runs.length; i++) {
    const pts = runs[i].points;
    if (!pts || pts.length < 2) continue;
    for (let j = 1; j < pts.length; j++) {
      const hit = projectSegment(pts[j - 1], pts[j], q);
      if (hit.d < reach && (!best || hit.d < best.d)) best = {runIndex: i, d: hit.d};
    }
  }
  return best;
}
