// 参考缘与自动识别的钩边共用同一套垂线测量。
export const STEP = 4; // 参考缘上的站距
const TAN = 8; // 切线的中心差分半窗
const PROBE = 2.5; // 判「墨在哪一侧」的探针距离
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// 把折线按弧长参数化
export function parametrize(pts) {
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

// 射线与折线的全部交点（s > sMin），按距离排
export function rayHits(pts, closed, p, dir, sMin) {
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

// ---------- 零件：第 1 步 打垂线 ----------
// 返回 {raw, side, fail}。每站：s、p、切线 (tx,ty)、垂线 (nx,ny)（指向墨内）、rayR 半宽、exit 对边命中点。
// other：另一条边（用户画了第二段参考缘时）。有它时垂线优先打到它上面（另一条边只画到弧线部分：它覆盖得到的站量真宽度，
// 覆盖不到的站照旧打轮廓），并记 st.viaOther
export function measure(ring, chain, inside, other = null) {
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
    const oh = other ? rayHits(other, false, st.p, [st.nx, st.ny], 1) : [];
    const useOther = oh.length > 0 && (!hits.length || oh[0].s < hits[0].s + 1);
    st.hits = hits;
    st.viaOther = useOther;
    st.rayR = useOther ? oh[0].s / 2 : hits.length ? hits[0].s / 2 : 0;
    st.exit = useOther ? oh[0].pt : (hits[0]?.pt ?? null);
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
