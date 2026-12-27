// 将二次曲线展平，构建偶奇填充的格网与欧氏距离场。

import { TINY_RING } from "./parameters.mjs";
import { sub } from "./vectors.mjs";

// ---------- 路径 → 环 ----------
// SVG 路径（M L H V Q T C S Z）→ 顶点环数组；曲线按 ≤5 单位的弦长细分成折线。rings.straight 记录直线命令（L H V Z）落到的
// [环号, 起点下标, 终点下标]，端帽与撇折接头靠它找笔画的平直端边（衬线边）。
export function pathToRings(d) {
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) ?? [];
  let i = 0,
    cmd = null,
    cur = [0, 0],
    start = [0, 0],
    ring = null,
    prevCtrl = null;
  const rings = [],
    straight = [],
    pending = [],
    tiny = [];
  const num = () => parseFloat(tokens[i++]);
  const flush = () => {
    if (ring && ring.length > 2) {
      // 外接框不到 TINY_RING 的环是切口留下的退化环（点环、1×1 的小环——已验收字里一万多个，真实墨迹里没有孔）：不算墨迹，
      // 留着会在栅格上苗出一个缺口，细化从缺口长出长刺（纽 第 5 笔竖的中线在并笔处鼓出 8）。全是退化环时留最大的那个，免得笔画成空。
      const w =
          Math.max(...ring.map((p) => p[0])) -
          Math.min(...ring.map((p) => p[0])),
        h =
          Math.max(...ring.map((p) => p[1])) -
          Math.min(...ring.map((p) => p[1]));
      if (w < TINY_RING && h < TINY_RING) {
        tiny.push(ring);
        ring = null;
        pending.length = 0;
        return;
      }
      const id = rings.length;
      for (const [a, b] of pending)
        if (a < ring.length && b < ring.length) straight.push([id, a, b]);
      rings.push(ring);
    }
    ring = null;
    pending.length = 0;
  };
  const line = (p) => {
    if (ring) pending.push([ring.length - 1, ring.length]);
    ring.push(p);
    cur = p;
    prevCtrl = null;
  };
  const cubic = (c1, c2, p) => {
    const n = Math.max(
      6,
      Math.ceil(
        (Math.hypot(...sub(c1, cur)) +
          Math.hypot(...sub(c2, c1)) +
          Math.hypot(...sub(p, c2))) /
          5,
      ),
    );
    for (let k = 1; k <= n; k++) {
      const t = k / n,
        a = (1 - t) ** 3,
        b = 3 * (1 - t) ** 2 * t,
        c = 3 * (1 - t) * t * t,
        e = t ** 3;
      ring.push([
        a * cur[0] + b * c1[0] + c * c2[0] + e * p[0],
        a * cur[1] + b * c1[1] + c * c2[1] + e * p[1],
      ]);
    }
    prevCtrl = c2;
    cur = p;
  };
  const quad = (c, p) =>
    cubic(
      [cur[0] + (2 * (c[0] - cur[0])) / 3, cur[1] + (2 * (c[1] - cur[1])) / 3],
      [p[0] + (2 * (c[0] - p[0])) / 3, p[1] + (2 * (c[1] - p[1])) / 3],
      p,
    );
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
    if (!cmd) break;
    const rel = cmd === cmd.toLowerCase(),
      C = cmd.toUpperCase();
    const ox = rel ? cur[0] : 0,
      oy = rel ? cur[1] : 0;
    const at = () => [ox + num(), oy + num()];
    if (C === "M") {
      const p = at();
      flush();
      ring = [p];
      cur = p;
      start = p;
      cmd = rel ? "l" : "L";
    } else if (C === "L") line(at());
    else if (C === "H") line([ox + num(), cur[1]]);
    else if (C === "V") line([cur[0], oy + num()]);
    else if (C === "Q") quad(at(), at());
    else if (C === "T")
      quad(
        prevCtrl
          ? [2 * cur[0] - prevCtrl[0], 2 * cur[1] - prevCtrl[1]]
          : [...cur],
        at(),
      );
    else if (C === "C") cubic(at(), at(), at());
    else if (C === "S") {
      const c1 = prevCtrl
        ? [2 * cur[0] - prevCtrl[0], 2 * cur[1] - prevCtrl[1]]
        : [...cur];
      cubic(c1, at(), at());
    } else if (C === "Z") {
      if (ring && Math.hypot(...sub(cur, start)) > 0.5)
        pending.push([ring.length - 1, 0]);
      flush();
      cur = [...start];
    } else break;
  }
  flush();
  if (!rings.length && tiny.length)
    rings.push(
      tiny.reduce((a, r) =>
        Math.max(...r.map((p) => p[0])) -
          Math.min(...r.map((p) => p[0])) +
          Math.max(...r.map((p) => p[1])) -
          Math.min(...r.map((p) => p[1])) >
        Math.max(...a.map((p) => p[0])) -
          Math.min(...a.map((p) => p[0])) +
          Math.max(...a.map((p) => p[1])) -
          Math.min(...a.map((p) => p[1]))
          ? r
          : a,
      ),
    );
  rings.straight = straight;
  return rings;
}

// ---------- 栅格 ----------
export function boundsOf(rings, pad = 4) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const ring of rings)
    for (const [x, y] of ring) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  return [
    Math.floor(x0) - pad,
    Math.floor(y0) - pad,
    Math.ceil(x1) + pad,
    Math.ceil(y1) + pad,
  ];
}

// 扫描线栅格化（奇偶填充）：像素中心 (x0 + (c+0.5)/scale, y0 + (r+0.5)/scale)，行 r 对应 y 向上坐标。
export function rasterize(rings, box, scale = 1) {
  const [x0, y0, x1, y1] = box,
    w = Math.ceil((x1 - x0) * scale),
    h = Math.ceil((y1 - y0) * scale);
  const data = new Uint8Array(w * h),
    xs = [],
    edges = [];
  for (const ring of rings)
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length];
      if (a[1] !== b[1]) edges.push(a[1] < b[1] ? [a, b] : [b, a]);
    }
  for (let r = 0; r < h; r++) {
    const y = y0 + (r + 0.5) / scale;
    xs.length = 0;
    for (const [a, b] of edges)
      if (a[1] <= y && y < b[1])
        xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil((xs[k] - x0) * scale - 0.5)),
        c1 = Math.min(w, Math.ceil((xs[k + 1] - x0) * scale - 0.5));
      for (let c = c0; c < c1; c++) data[r * w + c] = 1;
    }
  }
  return { w, h, data, x0, y0, scale };
}

// 一维平方距离变换（Felzenszwalb–Huttenlocher）。
function edt1d(f, d, n, v, z) {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

// 二维欧氏距离变换：墨迹内每个像素到最近的墨迹外像素的距离（像素单位）；墨迹外为 0。
export function edt(grid, w, h) {
  const INF = 1e12,
    n = Math.max(w, h),
    f = new Float64Array(n),
    d = new Float64Array(n),
    v = new Int32Array(n),
    z = new Float64Array(n + 1);
  const g = new Float64Array(w * h),
    out = new Float64Array(w * h);
  for (let c = 0; c < w; c++) {
    for (let r = 0; r < h; r++) f[r] = grid[r * w + c] ? INF : 0;
    edt1d(f, d, h, v, z);
    for (let r = 0; r < h; r++) g[r * w + c] = d[r];
  }
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) f[c] = g[r * w + c];
    edt1d(f, d, w, v, z);
    for (let c = 0; c < w; c++) out[r * w + c] = Math.sqrt(d[c]);
  }
  return out;
}
