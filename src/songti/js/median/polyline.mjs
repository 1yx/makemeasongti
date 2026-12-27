// 像素链与字形坐标转换、弧长重采样和折线简化。

import { SIMPLIFY_MAX_SEG } from "./parameters.mjs";
import { dot, sub } from "./vectors.mjs";

// ---------- 折线工具 ----------
export const toPoints = (chain, grid) =>
  chain.map((i) => {
    const c = i % grid.w,
      r = (i - c) / grid.w;
    return [grid.x0 + (c + 0.5) / grid.scale, grid.y0 + (r + 0.5) / grid.scale];
  });

export const polylineLength = (pts) =>
  pts
    .slice(1)
    .reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);

// 等弧长重采样成 n 个点（含两端）。
export function resampleN(pts, n) {
  const s = [0];
  for (let i = 1; i < pts.length; i++)
    s.push(
      s.at(-1) +
        Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]),
    );
  const L = s.at(-1),
    out = [];
  if (!L) return Array.from({ length: n }, () => [...pts[0]]);
  for (let k = 0; k < n; k++) {
    const d = (L * k) / (n - 1);
    let j = 1;
    while (j < s.length - 1 && s[j] < d) j++;
    const t = (d - s[j - 1]) / (s[j] - s[j - 1] || 1);
    out.push([
      pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * t,
      pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * t,
    ]);
  }
  return out;
}

export const segDist = (p, a, b) => {
  const ab = sub(b, a),
    l2 = dot(ab, ab) || 1;
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  return Math.hypot(p[0] - a[0] - ab[0] * t, p[1] - a[1] - ab[1] * t);
};

// Douglas–Peucker 简化（去近共线点、保留拐点），过长的一段再按 ≤ maxSeg 插点。
export function simplify(pts, eps, maxSeg = SIMPLIFY_MAX_SEG) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    let far = -1,
      dmax = 0;
    for (let k = i + 1; k < j; k++) {
      const d = segDist(pts[k], pts[i], pts[j]);
      if (d > dmax) {
        dmax = d;
        far = k;
      }
    }
    if (dmax > eps && far > 0) {
      keep[far] = 1;
      stack.push([i, far], [far, j]);
    }
  }
  const out = [];
  for (let i = 0; i < pts.length; i++)
    if (keep[i]) {
      if (out.length) {
        const a = out.at(-1),
          b = pts[i],
          L = Math.hypot(b[0] - a[0], b[1] - a[1]),
          n = Math.ceil(L / maxSeg);
        for (let q = 1; q < n; q++)
          out.push([
            a[0] + ((b[0] - a[0]) * q) / n,
            a[1] + ((b[1] - a[1]) * q) / n,
          ]);
      }
      out.push(pts[i]);
    }
  return out;
}
