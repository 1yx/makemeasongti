// 单侧笔缘的法向测量、宽度修复与端头延拓。
// 输入为已经选好的宋体轮廓和参考缘，返回顺序沿参考缘，运笔方向由调用方安排。
const STEP = 4; // 参考缘上的站距
const TAN = 8; // 切线的中心差分半窗
const PROBE = 2.5; // 判「墨在哪一侧」的探针距离
const JUMP_STEP = 0.52; // 相邻站半宽每单位弧长的跳变门槛（覆盖 53° 鳞斜坡 0.66、起笔衬线 0.60、岔口 25）
const JUMP_SLOPE = 0.35; // 相邻站斜率突然改变量的门槛（抓住对边折角；平滑圆弧单步 < 0.05）
const SETTLE = 0.36; // 异常区间两端回稳的斜率上限
const RISE = 0.32,
  FALL = -0.22; // 中段鼓包上坡／下坡回稳斜率
const BODY_TOL = 0.03; // 端头衬线区的延长：半宽回到局部笔身的这个比例以内才算进笔身（连续 3 站）
const SERIF_LOOK = 6; // 延长时局部笔身取紧挨衬线区外侧这么多站的中位
const SERIF_MAX = 40; // 端头衬线区最多延长这么多站
const SLOPE_TOL = 0.1; // 端点站的半宽斜率与笔身斜率差这么多以内才算同一走势
const LINEAR_LOOK = 10; // 直线延拓：方向取末尾这么多点的最小二乘直线
const SMOOTH_BACK = 2.2; // 回到光滑行进：c'·T 至少这么大
const SMOOTH_TURN = 18; // 回到光滑行进：转角至多这么大（度）
const FORK_REACH = 25; // 找去程／回程交点时向燕尾两侧各看几站
const TOUCH = 2.0; // 没有交点时算重合的距离
const EXT_STEP = 2; // 端头延拓的步长
const EXT_REACH = 80; // 圆头／切面端帽延拓距离
const SERIF_REACH = 260; // 端头衬线区（长鳞、大顿笔）延拓距离
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const EXTENDERS = {
  linear: (pts) => linearNatural(pts, { reach: SERIF_REACH, step: EXT_STEP }),
  natural: (pts) =>
    extendNatural(pts, { reach: SERIF_REACH, step: EXT_STEP, fitFrom: 0.4 }),
};
// ---------- 零件：曲线 ----------
// 最小二乘圆（Kåsa）
function fitCircle(pts) {
  const n = pts.length;
  if (n < 3) return null;
  const mx = pts.reduce((s, p) => s + p[0], 0) / n,
    my = pts.reduce((s, p) => s + p[1], 0) / n;
  let Suu = 0,
    Suv = 0,
    Svv = 0,
    Suuu = 0,
    Svvv = 0,
    Suvv = 0,
    Svuu = 0;
  for (const [x, y] of pts) {
    const u = x - mx,
      v = y - my;
    Suu += u * u;
    Suv += u * v;
    Svv += v * v;
    Suuu += u * u * u;
    Svvv += v * v * v;
    Suvv += u * v * v;
    Svuu += v * u * u;
  }
  const det = Suu * Svv - Suv * Suv;
  if (Math.abs(det) < 1e-9) return null;
  const uc = (0.5 * (Suuu + Suvv) * Svv - 0.5 * (Svvv + Svuu) * Suv) / det,
    vc = (Suu * 0.5 * (Svvv + Svuu) - Suv * 0.5 * (Suuu + Suvv)) / det;
  const cx = mx + uc,
    cy = my + vc;
  return {
    cx,
    cy,
    r: pts.reduce((s, [x, y]) => s + Math.hypot(x - cx, y - cy), 0) / n,
  };
}

// 把折线按弧长参数化
function parametrize(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++)
    cum.push(cum[i - 1] + dist(pts[i], pts[i - 1]));
  const total = cum[cum.length - 1];
  const at = (s) => {
    s = Math.max(0, Math.min(total, s));
    let i = 0;
    while (i + 1 < cum.length - 1 && cum[i + 1] < s) i++;
    const t = (s - cum[i]) / (cum[i + 1] - cum[i] || 1);
    return [
      pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t,
      pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t,
    ];
  };
  return { cum, total, at };
}

// 折线末端的 C¹ 圆弧自然延拓：末端切线取最后两点方向，曲率取末段拟合圆的曲率（圆心落在切线的哪一侧由拟合圆定）
function extendNatural(
  pts,
  { reach = EXT_REACH, step = EXT_STEP, fitFrom = 0.4 } = {},
) {
  if (pts.length < 6) return [];
  const sub = pts.slice(Math.floor(pts.length * fitFrom));
  const circ = fitCircle(sub);
  const pEnd = pts[pts.length - 1],
    pPrev = pts[pts.length - 2];
  let tx = pEnd[0] - pPrev[0],
    ty = pEnd[1] - pPrev[1];
  const tl = Math.hypot(tx, ty) || 1;
  tx /= tl;
  ty /= tl;
  const out = [];
  if (!circ || !(circ.r < 3000)) {
    for (let ds = step; ds <= reach; ds += step)
      out.push([pEnd[0] + tx * ds, pEnd[1] + ty * ds]);
    return out;
  }
  const sg =
    Math.sign(-ty * (circ.cx - pEnd[0]) + tx * (circ.cy - pEnd[1])) || 1;
  const r = circ.r;
  const cx = pEnd[0] + -ty * sg * r,
    cy = pEnd[1] + tx * sg * r;
  const a0 = Math.atan2(pEnd[1] - cy, pEnd[0] - cx);
  for (let ds = step; ds <= reach; ds += step) {
    const a = a0 + sg * (ds / r);
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

// 折线末端的直线延拓：方向取末段（最后 LINEAR_LOOK 个点，默认 10）的最小二乘拟合直线，从末点沿这条直线走
function linearNatural(pts, { reach = EXT_REACH, step = EXT_STEP } = {}) {
  if (pts.length < 2) return [];
  const sub = pts.slice(Math.max(0, pts.length - LINEAR_LOOK));
  const n = sub.length,
    mx = sub.reduce((s, p) => s + p[0], 0) / n,
    my = sub.reduce((s, p) => s + p[1], 0) / n;
  let sxx = 0,
    syy = 0,
    sxy = 0;
  for (const [x, y] of sub) {
    const u = x - mx,
      v = y - my;
    sxx += u * u;
    syy += v * v;
    sxy += u * v;
  }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy),
    dx = Math.cos(th),
    dy = Math.sin(th);
  const pEnd = pts[pts.length - 1],
    pPrev = pts[Math.max(0, pts.length - 3)];
  const sgn =
    Math.sign((pEnd[0] - pPrev[0]) * dx + (pEnd[1] - pPrev[1]) * dy) || 1;
  const out = [];
  for (let ds = step; ds <= reach; ds += step)
    out.push([pEnd[0] + sgn * dx * ds, pEnd[1] + sgn * dy * ds]);
  return out;
}

// ---------- 零件：几何 ----------
// 射线与折线的全部交点（s > sMin），按距离排
function rayHits(pts, closed, p, dir, sMin) {
  const hits = [],
    n = pts.length,
    m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const a = pts[i],
      b = pts[(i + 1) % n];
    const vx = b[0] - a[0],
      vy = b[1] - a[1],
      det = dir[0] * -vy - dir[1] * -vx;
    if (Math.abs(det) < 1e-9) continue;
    const rx = a[0] - p[0],
      ry = a[1] - p[1];
    const s = (rx * -vy - ry * -vx) / det,
      t = (dir[0] * ry - dir[1] * rx) / det;
    if (s > sMin && t >= -1e-9 && t <= 1 + 1e-9)
      hits.push({ s, pt: [p[0] + dir[0] * s, p[1] + dir[1] * s] });
  }
  hits.sort((u, v) => u.s - v.s);
  const clean = [];
  for (const h of hits)
    if (!clean.length || h.s - clean.at(-1).s > 0.3) clean.push(h);
  return clean;
}

export function makeInside(ring) {
  const n = ring.length;
  return (p) => {
    let c = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = ring[i],
        b = ring[j];
      if (
        a[1] > p[1] !== b[1] > p[1] &&
        p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
      )
        c = !c;
    }
    return c;
  };
}

// 线段 [p1,p2] 与 [p3,p4] 的交点（含端点），平行或不相交给 null
function segCross(p1, p2, p3, p4) {
  const d1x = p2[0] - p1[0],
    d1y = p2[1] - p1[1],
    d2x = p4[0] - p3[0],
    d2y = p4[1] - p3[1];
  const det = d1x * -d2y - d1y * -d2x;
  if (Math.abs(det) < 1e-9) return null;
  const rx = p3[0] - p1[0],
    ry = p3[1] - p1[1];
  const t = (rx * -d2y - ry * -d2x) / det,
    u = (d1x * ry - d1y * rx) / det;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return [p1[0] + d1x * t, p1[1] + d1y * t];
}
// ---------- 零件：第 1 步 打垂线 ----------
// 返回 {raw, side, fail}。每站：s、p、切线 (tx,ty)、垂线 (nx,ny)（指向墨内）、rayR 半宽、exit 对边命中点。
function measure(ring, chain, inside) {
  const C = parametrize(chain),
    total = C.total;
  const raw = [];
  for (let s = 0; ; s = Math.min(total, s + STEP)) {
    const p = C.at(s),
      a = C.at(Math.max(0, s - TAN)),
      b = C.at(Math.min(total, s + TAN));
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    raw.push({
      s,
      p,
      tx: (b[0] - a[0]) / l,
      ty: (b[1] - a[1]) / l,
      nx: -(b[1] - a[1]) / l,
      ny: (b[0] - a[0]) / l,
    });
    if (s >= total) break;
  }
  let leftIn = 0,
    rightIn = 0;
  for (const st of raw) {
    if (inside([st.p[0] + st.nx * PROBE, st.p[1] + st.ny * PROBE])) leftIn++;
    if (inside([st.p[0] - st.nx * PROBE, st.p[1] - st.ny * PROBE])) rightIn++;
  }
  const side = leftIn >= rightIn ? 1 : -1;
  for (const st of raw) {
    st.nx *= side;
    st.ny *= side;
    const hits = rayHits(ring, true, st.p, [st.nx, st.ny], 1);
    st.rayR = hits.length ? hits[0].s / 2 : 0;
    st.exit = hits[0]?.pt ?? null;
  }
  // 链的首／末站若正落在轮廓顶点上（参考缘与对边在笔画的尖端相接），这一站的垂线贴着邻边掠过，量不出宽度：不当作量测站，
  // 端头交给第 5 步的延拓补到尖端。只在最前／最后 2 站里找，离轮廓顶点 0.3 以内才算（环顶点可能被取整到 0.1）。
  const onRingVertex = (p) => ring.some((q) => dist(p, q) < 0.3);
  for (const st of raw.slice(0, 2))
    if (st.rayR > 0 && onRingVertex(st.p)) st.rayR = 0;
  for (const st of raw.slice(-2))
    if (st.rayR > 0 && onRingVertex(st.p)) st.rayR = 0;
  return { raw, side, total };
}

// ---------- 零件：第 2 步 异常区间 ----------
// 返回 {allGaps, headSerif, tailSerif, gaps, rBody}。
// allGaps：按斜率判的异常区间（站下标闭区间）；headSerif / tailSerif：端头衬线区（再按「半宽回到笔身」延长）；gaps：笔身中段的鼓包区。
function gapsOf(raw) {
  const M = raw.length,
    dr = new Array(M).fill(0),
    r0 = raw.map((st) => st.rayR || NaN);
  for (let i = 1; i < M - 1; i++)
    dr[i] = (r0[i + 1] - r0[i - 1]) / Math.max(1, raw[i + 1].s - raw[i - 1].s);
  dr[0] = M > 1 ? (r0[1] - r0[0]) / Math.max(1, raw[1].s - raw[0].s) : 0;
  dr[M - 1] =
    M > 1
      ? (r0[M - 1] - r0[M - 2]) / Math.max(1, raw[M - 1].s - raw[M - 2].s)
      : 0;
  const bad = new Array(M).fill(false);
  for (let i = 1; i < M - 1; i++) {
    if (!(r0[i] > 0)) {
      bad[i] = true;
      continue;
    }
    const dL = (r0[i] - r0[i - 1]) / Math.max(1, raw[i].s - raw[i - 1].s);
    const dR = (r0[i + 1] - r0[i]) / Math.max(1, raw[i + 1].s - raw[i].s);
    if (
      Math.max(Math.abs(dL), Math.abs(dR)) > JUMP_STEP ||
      Math.abs(dR - dL) > JUMP_SLOPE
    )
      bad[i] = true;
  }
  const allGaps = [];
  for (let i = 0; i < M; i++) {
    if (!bad[i]) continue;
    let L = i,
      R = i;
    while (R + 1 < M && (bad[R + 1] || Math.abs(dr[R + 1]) > SETTLE)) R++;
    while (
      L > 0 &&
      r0[L] > 0 &&
      (Math.abs(dr[L]) > SETTLE || (r0[L] > r0[L - 1] + 1.4 && dr[L] > RISE))
    )
      L--;
    while (
      R < M - 1 &&
      r0[R] > 0 &&
      (Math.abs(dr[R]) > SETTLE || (r0[R] > r0[R + 1] + 0.8 && dr[R] < FALL))
    )
      R++;
    if (L <= 4) L = 0;
    if (R >= M - 5) R = M - 1;
    if (allGaps.length && L <= allGaps[allGaps.length - 1][1] + 4)
      allGaps[allGaps.length - 1][1] = Math.max(
        allGaps[allGaps.length - 1][1],
        R,
      );
    else allGaps.push([L, R]);
    i = R;
  }
  return serifOf(raw, allGaps, r0);
}

// 端头衬线区：斜率判出的贴近端点的区间，再按「半宽回到笔身」延长（用户 2026-12-14：中 1 起笔衬线下方 r 平滑回落的那段也是衬线）。
// 笔身的半宽是一条平线，取中间 60% 站的众数为 rBody；衬线区从斜率回稳处继续往外推，直到连续 3 站都落在 rBody 的 BODY_TOL 以内。
// 没判出端头衬线区、但首／末几站的半宽明显偏离 rBody 且一路回到 rBody 的（起笔顿笔／斜切面造成的渐变），也判为端头衬线区。
function serifOf(raw, allGaps, r0) {
  const M = raw.length;
  const headSerif0 = allGaps.find(([L, R]) => L === 0 && R < M - 4) ?? null;
  const tailSerif0 = allGaps.find(([L, R]) => R === M - 1 && L > 3) ?? null;
  const mid0 = Math.floor(M * 0.2),
    mid1 = Math.max(mid0 + 2, Math.floor(M * 0.8));
  const mids = r0
    .slice(mid0, mid1)
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  const rBody = mids.length ? mids[Math.floor(mids.length / 2)] : 0;
  // 端点往里走：第 i 站算不算「已在笔身」——半宽的局部斜率（前后各 2 站）与笔身斜率（紧挨外侧 SERIF_LOOK 站的中位斜率）一致，
  // 且半宽与从那里沿笔身斜率外推回去的值接近（渐细笔画也能比）。连续 3 站都算才算进笔身。
  const medianSlope = (from, step) => {
    const w = [];
    for (
      let i = from, n = 0;
      i >= 0 && i < M && n < SERIF_LOOK;
      i += step, n++
    ) {
      const sl = slopeAt(i);
      if (sl != null) w.push(sl);
    }
    return w.length ? w.sort((u, v) => u - v)[Math.floor(w.length / 2)] : null;
  };
  const slopeAt = (i) =>
    i - 2 >= 0 && i + 2 < M && r0[i - 2] > 0 && r0[i + 2] > 0
      ? (r0[i + 2] - r0[i - 2]) / Math.max(1, raw[i + 2].s - raw[i - 2].s)
      : null;
  const inBody = (i, step) => {
    if (!(r0[i] > 0)) return false;
    // 笔身（紧挨外侧 SERIF_LOOK 站）：半宽中位 m 与斜率中位 b；端点站须斜率与 b 一致、半宽与「从 m 沿 b 外推回本站」的值接近。
    // 鳞（一 1 收笔：半宽 15 → 30 再回落）与瓣（汰 3）半宽是笔身的两倍，斜率再像也进不了笔身
    const ref = [],
      vals = [];
    for (
      let j = i + step, n = 0;
      j >= 0 && j < M && n < SERIF_LOOK;
      j += step, n++
    ) {
      const sl = slopeAt(j);
      if (sl != null) ref.push(sl);
      if (r0[j] > 0) vals.push(r0[j]);
    }
    if (vals.length < 2) return true;
    const b = ref.sort((u, v) => u - v)[Math.floor(ref.length / 2)] ?? 0;
    const m = vals.sort((u, v) => u - v)[Math.floor(vals.length / 2)];
    const sm =
      raw[Math.min(M - 1, Math.max(0, i + step * Math.floor(SERIF_LOOK / 2)))]
        .s;
    const expect = m - b * (sm - raw[i].s);
    if (Math.abs(r0[i] - expect) > BODY_TOL * Math.max(1, expect)) return false;
    const sl = slopeAt(i);
    return sl == null || Math.abs(sl - b) <= SLOPE_TOL;
  };
  const settleBody = (start, step, stop) => {
    let run = 0;
    for (
      let i = start, n = 0;
      step > 0 ? i <= stop : i >= stop;
      i += step, n++
    ) {
      if (n > SERIF_MAX) return null;
      if (inBody(i, step)) {
        if (++run >= 3) return i - step * 2;
      } else run = 0;
    }
    return null;
  };
  // 起笔顿头（撇、捺的头）：对边先鼓出来再收回（头 4、人 1：半宽 18 → 54 → 36），或起点比渐细的笔身粗、落得比笔身快
  // （拿 1：43 → 34，斜率是笔身的两倍）。从起点找到半宽停止下降（局部极大之后的平台）为止，都算衬线区
  const headBulge = () => {
    let k = 0;
    while (k + 1 < mid0 && !(r0[k] > 0)) k++;
    if (k + 2 >= mid0) return null;
    // 峰：从头几个站里找最大值；峰后连续 3 站不再下降（或开始按笔身斜率缓变）处为衬线区末
    let peak = k;
    for (let i = k; i < Math.min(mid0, k + 8); i++)
      if (r0[i] > (r0[peak] || 0)) peak = i;
    const after = Math.min(M - 1, peak + 8);
    if (!(r0[peak] > 1.15 * (r0[after] || 0))) {
      // 没有明显的鼓：看斜率——顿笔段落得比笔身快得多
      const bodySlope = medianSlope(peak + SERIF_LOOK, 1);
      let j = k;
      while (
        j + 1 < mid0 &&
        slopeAt(j) != null &&
        bodySlope != null &&
        slopeAt(j) < bodySlope - 0.08
      )
        j++;
      return j >= k + 2 ? j : null;
    }
    let j = peak;
    while (j + 1 < mid0 && r0[j + 1] < r0[j] - 0.3) j++;
    return j >= k + 2 ? j : null;
  };
  let headSerif = headSerif0,
    tailSerif = tailSerif0;
  {
    if (headSerif0) {
      const e = settleBody(headSerif0[1], 1, mid0);
      if (e != null && e > headSerif0[1]) headSerif = [0, e];
    } else if (!(tailSerif0 && tailSerif0[0] <= 6)) {
      // 没判出衬线区：起笔顿头（对边先鼓后收 / 起点比渐细笔身粗），或起点几站偏离笔身
      const b = headBulge();
      if (b != null) {
        const e = settleBody(b, 1, mid0);
        headSerif = [0, e ?? b];
      } else {
        let k = 0;
        while (k + 1 < mid0 && !inBody(k, 1)) k++;
        if (k >= 2) {
          const e = settleBody(k, 1, mid0);
          if (e != null) headSerif = [0, e];
        }
      }
    }
    if (tailSerif0) {
      const e = settleBody(tailSerif0[0], -1, mid1);
      if (e != null && e < tailSerif0[0]) tailSerif = [e, M - 1];
    } else if (!(headSerif && headSerif[1] >= M - 7)) {
      let k = M - 1;
      while (k - 1 >= mid1 && !inBody(k, -1)) k--;
      if (M - 1 - k >= 2) {
        const e = settleBody(k, -1, mid1);
        if (e != null) tailSerif = [e, M - 1];
      }
    }
    // 两端衬线区不能碰头：碰头时（整条都是衬线）保留斜率判出的那两段
    if (headSerif && tailSerif && tailSerif[0] <= headSerif[1]) {
      headSerif = headSerif0;
      tailSerif = tailSerif0;
    }
  }
  // 紧挨端头衬线区的中段鼓包区并进衬线区（木 1：参考缘画进了鳞的下缘，鳞前那一段被判成中段鼓包——它与衬线是同一个特征）
  let gaps = allGaps.filter(([L, R]) => L > 0 && R < M - 1);
  if (headSerif)
    for (const [L, R] of gaps.slice())
      if (L <= headSerif[1] + SERIF_LOOK && R > headSerif[1]) {
        headSerif = [0, Math.max(headSerif[1], R)];
        gaps = gaps.filter((g) => g[0] !== L);
      }
  if (tailSerif)
    for (const [L, R] of gaps.slice())
      if (R >= tailSerif[0] - SERIF_LOOK && L < tailSerif[0]) {
        tailSerif = [Math.min(tailSerif[0], L), M - 1];
        gaps = gaps.filter((g) => g[0] !== L);
      }
  return { allGaps, headSerif, tailSerif, gaps, rBody, r0 };
}

// ---------- 零件：笔身站 ----------
// 取笔身段（去掉端头衬线区）的站；中段鼓包区做三次 Hermite 过渡（不超过原值）
function bodyStations(raw, { headSerif, tailSerif, gaps, r0 }) {
  const M = raw.length;
  const bodyStart = headSerif ? headSerif[1] : 0,
    bodyEnd = tailSerif ? tailSerif[0] : M - 1;
  const rSmooth = r0.slice();
  const clampSlope = (v) => Math.max(-0.35, Math.min(0.35, v));
  for (const [L, R] of gaps) {
    const sL = raw[L].s,
      sR = raw[R].s,
      span = Math.max(1, sR - sL),
      rL = r0[L],
      rR = r0[R];
    const mL =
      L > 0 && r0[Math.max(0, L - 2)] > 0
        ? clampSlope(
            (r0[L] - r0[Math.max(0, L - 2)]) /
              Math.max(1, raw[L].s - raw[Math.max(0, L - 2)].s),
          )
        : 0;
    const mR =
      R < M - 1 && r0[Math.min(M - 1, R + 2)] > 0
        ? clampSlope(
            (r0[Math.min(M - 1, R + 2)] - r0[R]) /
              Math.max(1, raw[Math.min(M - 1, R + 2)].s - raw[R].s),
          )
        : 0;
    for (let k = L + 1; k < R; k++) {
      if (!(r0[k] > 0)) continue;
      const t = (raw[k].s - sL) / span,
        t2 = t * t,
        t3 = t2 * t;
      const val =
        (2 * t3 - 3 * t2 + 1) * rL +
        (t3 - 2 * t2 + t) * span * mL +
        (-2 * t3 + 3 * t2) * rR +
        (t3 - t2) * span * mR;
      rSmooth[k] = Math.min(r0[k], Math.max(1, val));
    }
  }
  return raw
    .slice(bodyStart, bodyEnd + 1)
    .filter((st) => st.rayR > 0)
    .map((st) => {
      const k = raw.indexOf(st),
        r = rSmooth[k];
      return {
        ...st,
        k,
        r,
        inGap: gaps.some(([L, R]) => k > L && k < R),
        mid: [st.p[0] + st.nx * r, st.p[1] + st.ny * r],
        end: [st.p[0] + st.nx * 2 * r, st.p[1] + st.ny * 2 * r],
      };
    });
}

// ---------- 零件：第 3 步 非光滑燕尾 ----------
// 等距偏置曲线在参考缘曲率半径小于 r 处越过渐屈线，中线相对参考缘切线倒着走（c'·T < 0）：返回每处燕尾两侧回到光滑行进的站 [a, b]
function swallowtails(stations) {
  const S = stations.length,
    dotT = new Array(S).fill(4),
    turn = new Array(S).fill(0);
  for (let i = 1; i < S - 1; i++) {
    const a = stations[i - 1].mid,
      c = stations[i].mid,
      b = stations[i + 1].mid;
    dotT[i] = (b[0] - a[0]) * stations[i].tx + (b[1] - a[1]) * stations[i].ty;
    const u1 = [c[0] - a[0], c[1] - a[1]],
      u2 = [b[0] - c[0], b[1] - c[1]];
    const l1 = Math.hypot(...u1) || 1,
      l2 = Math.hypot(...u2) || 1;
    turn[i] =
      (Math.acos(
        Math.max(-1, Math.min(1, (u1[0] * u2[0] + u1[1] * u2[1]) / (l1 * l2))),
      ) *
        180) /
      Math.PI;
  }
  const tails = [];
  for (let i = 1; i < S - 1; i++) {
    if (dotT[i] >= 0) continue;
    let a = i,
      b = i;
    while (b + 1 < S - 1 && (dotT[b + 1] < 0 || turn[b + 1] > 45)) b++;
    while (a > 1 && (dotT[a] < SMOOTH_BACK || turn[a] > SMOOTH_TURN)) a--;
    while (b < S - 2 && (dotT[b] < SMOOTH_BACK || turn[b] > SMOOTH_TURN)) b++;
    tails.push({ a, b });
    i = b;
  }
  return tails;
}

// ---------- 零件：第 4 步 交点折返 ----------
// 去程折线与回程折线最深入折返处的真实交点 = 分叉折返点（没有交点时取相距 ≤ TOUCH 的最深重合点）；
// 交点沿瓣轴到瓣底的距离超过交点处半宽 R 时，折返端延拓到离瓣底恰好 R 处。写入 skip，返回 fork
function forkAt(stations, tails, skip, ring) {
  const S = stations.length;
  for (const t of tails) {
    let best = null;
    const lo = Math.max(1, t.a - FORK_REACH),
      hi = Math.min(S - 2, t.b + FORK_REACH);
    for (let i = t.a; i >= lo; i--)
      for (let j = t.b; j <= hi; j++) {
        const X = segCross(
          stations[i - 1].mid,
          stations[i].mid,
          stations[j].mid,
          stations[j + 1].mid,
        );
        if (X && (!best || i - j > best.depth))
          best = { depth: i - j, cutA: i - 1, cutB: j + 1, X, kind: "cross" };
      }
    if (!best)
      for (let i = t.a; i >= lo; i--)
        for (let j = t.b; j <= hi; j++) {
          const d = dist(stations[i].mid, stations[j].mid);
          if (d <= TOUCH && (!best || i - j > best.depth))
            best = {
              depth: i - j,
              cutA: i,
              cutB: j,
              X: [
                (stations[i].mid[0] + stations[j].mid[0]) / 2,
                (stations[i].mid[1] + stations[j].mid[1]) / 2,
              ],
              kind: "touch",
            };
        }
    if (best) {
      for (let k = best.cutA + 1; k < best.cutB; k++) skip[k] = true;
      const R = (stations[best.cutA].r + stations[best.cutB].r) / 2;
      const unit = (u, v) => {
        const dx = v[0] - u[0],
          dy = v[1] - u[1],
          l = Math.hypot(dx, dy) || 1;
        return [dx / l, dy / l];
      };
      const dIn = unit(
        stations[Math.max(0, best.cutA - 4)].mid,
        stations[best.cutA].mid,
      );
      const dOut = unit(
        stations[Math.min(S - 1, best.cutB + 4)].mid,
        stations[best.cutB].mid,
      );
      let ax = dIn[0] + dOut[0],
        ay = dIn[1] + dOut[1];
      const al = Math.hypot(ax, ay) || 1;
      ax /= al;
      ay /= al;
      const hitB = rayHits(ring, true, best.X, [ax, ay], 1)[0];
      const tip =
        hitB && hitB.s > R + 1
          ? [best.X[0] + ax * (hitB.s - R), best.X[1] + ay * (hitB.s - R)]
          : best.X;
      return { ...best, R, axis: [ax, ay], bottom: hitB?.pt ?? null, tip };
    }
    for (let k = t.a + 1; k < t.b; k++) skip[k] = true;
    return { cutA: t.a, cutB: t.b, X: null, tip: null, kind: "none" }; // 一条参考缘链上只处理最前面的一处往返
  }
  return null;
}

// ---------- 零件：第 5 步 端头双侧延拓 ----------
// 端头衬线区（isSerif）里不取垂线中点：拿干净笔身的参考缘与对边两条曲线各自按策略给的方式延拓（竖：直线；其余：C¹ 圆弧），
// 在两条延拓曲线之间沿参考缘法向取中点直到出墨迹（回缩 2）。没有衬线区的端头若参考缘尽头外还有墨迹（圆头，汰 7），对边在收口前切出、
// 两条曲线都按 C¹ 圆弧延拓（这里不按笔名）。返回 {pts, ext, outerExt, oppExt, trimCount}
function extendEnd({
  ring,
  inside,
  side,
  stations,
  skip,
  body,
  atStart,
  isSerif,
  extendSerif,
  strategy,
}) {
  const valid = stations.filter((st, i) => !skip[i] && st.exit);
  const empty = { pts: [], ext: [], outerExt: [], oppExt: [], trimCount: 0 };
  if (valid.length < 6) return empty;
  let refPts = valid.map((st) => st.p),
    oppPts = valid.map((st) => st.exit);
  if (atStart) {
    refPts = refPts.slice().reverse();
    oppPts = oppPts.slice().reverse();
  }
  let trimCount = 0,
    extendRef = extendSerif,
    extendOpp = extendSerif;
  if (!isSerif) {
    // 端帽：参考缘尽头外还有墨迹（圆头，或用户从顿头下面才开始画参考缘的起笔头）。探测与延拓都按策略的延拓方式
    // （点才是 C¹ 圆弧；撇、捺、横、竖都是直线——用户 2026-12-14：延拓按直线延就好）
    // 参考缘按策略延拓（撇、捺、横、竖直线；点圆弧）；对边按它自己的走势 C¹ 圆弧延拓（顿头处的对边本来就是弯的，曲率小到可忽略时自动退化为直线）
    extendRef = EXTENDERS[strategy.ends];
    extendOpp = (pts) =>
      extendNatural(pts, { reach: EXT_REACH, step: EXT_STEP, fitFrom: 0.4 });
    const probe = extendRef(refPts.slice(-LINEAR_LOOK))[0];
    if (!probe) return empty;
    const dx = probe[0] - refPts.at(-1)[0],
      dy = probe[1] - refPts.at(-1)[1],
      l = Math.hypot(dx, dy) || 1;
    const nSign = atStart ? -side : side;
    const nearTip =
      rayHits(ring, true, probe, [-(dy / l) * nSign, (dx / l) * nSign], 0.2)
        .length >= 2;
    const endMid = atStart ? body[0] : body.at(-1);
    // 走出墨迹的方向才算端帽：参考缘端点沿切线前进 3 单位还在墨里，或垂线能打穿
    const forwardIn = endMid
      ? inside([endMid[0] + (dx / l) * 3, endMid[1] + (dy / l) * 3])
      : false;
    if (!nearTip && !forwardIn) return empty;
    if (nearTip && strategy.ends === "natural") {
      trimCount = Math.min(
        8,
        Math.floor(valid.length * 0.15),
        Math.max(0, valid.length - 8),
      );
      if (trimCount > 0) oppPts = oppPts.slice(0, oppPts.length - trimCount);
    }
  }
  const outerExt = extendRef(refPts),
    oppExt = extendOpp(oppPts);
  const keepTail = Math.max(10, trimCount + 6);
  const refFull = [...refPts.slice(-keepTail), ...outerExt];
  const oppFull = [...oppPts.slice(-keepTail), ...oppExt];
  const Rfull = parametrize(refFull);
  const startIdx = Math.max(
    0,
    refFull.length - outerExt.length - 1 - trimCount,
  );
  const s0 = Rfull.cum[startIdx],
    nSign = atStart ? -side : side;
  const ext = [],
    pts = [];
  for (let s = s0 + EXT_STEP; s <= Rfull.total - TAN; s += EXT_STEP) {
    const p = Rfull.at(s),
      a = Rfull.at(Math.max(0, s - TAN)),
      b = Rfull.at(Math.min(Rfull.total, s + TAN));
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = (-(b[1] - a[1]) / l) * nSign,
      ny = ((b[0] - a[0]) / l) * nSign;
    const hit = rayHits(oppFull, false, p, [nx, ny], 1)[0];
    if (!hit) break;
    const mid = [(p[0] + hit.pt[0]) / 2, (p[1] + hit.pt[1]) / 2];
    if (!inside(mid)) break;
    pts.push(mid);
    ext.push({
      p,
      exit: hit.pt,
      mid,
      pastEnd: s > Rfull.cum[refFull.length - outerExt.length - 1],
    });
  }
  if (pts.length > 1) {
    pts.pop();
    ext.pop();
  }
  return {
    pts: atStart ? pts.reverse() : pts,
    ext,
    outerExt: [refPts.at(-1), ...outerExt],
    oppExt: [oppPts.at(-1), ...oppExt],
    trimCount,
  };
}

export function referenceMedian(ring, chain, strategy) {
  const inside = makeInside(ring);
  const { raw, side } = measure(ring, chain, inside);
  if (raw.filter((st) => st.rayR > 0).length < 3) return null;
  const { headSerif, tailSerif, gaps, r0 } = gapsOf(raw);
  const stations = bodyStations(raw, { headSerif, tailSerif, gaps, r0 });
  const S = stations.length,
    skip = new Array(S).fill(false);
  const fork = forkAt(stations, swallowtails(stations), skip, ring);

  const body = [];
  for (let i = 0; i < S; i++) {
    if (skip[i] || !inside(stations[i].mid)) continue;
    body.push(stations[i].mid);
    if (fork?.X && i === fork.cutA) {
      body.push(fork.X);
      if (fork.tip && dist(fork.tip, fork.X) > 1) {
        body.push(fork.tip);
        body.push(fork.X);
      }
    }
  }

  const extendSerif = EXTENDERS[strategy.ends];
  const headExt = extendEnd({
    ring,
    inside,
    side,
    stations,
    skip,
    body,
    atStart: true,
    isSerif: !!headSerif,
    extendSerif,
    strategy,
  });
  const tailExt = extendEnd({
    ring,
    inside,
    side,
    stations,
    skip,
    body,
    atStart: false,
    isSerif: !!tailSerif,
    extendSerif,
    strategy,
  });
  const trimmedBody = body.slice(
    headExt.trimCount,
    body.length - tailExt.trimCount,
  );
  const points = [...headExt.pts, ...trimmedBody, ...tailExt.pts];

  return { points, stations, fork, gaps, headExt, tailExt };
}
