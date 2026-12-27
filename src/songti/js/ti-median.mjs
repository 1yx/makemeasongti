import { contours, tool } from "./svg.mjs";
import { bounds, distance } from "./shared.mjs";
import { referenceMedian, makeInside } from "./outer-edge-median.mjs";
import { pathToRings } from "./outline-median.mjs";
// 横的「类似提」：中线是直的横里，起粗收细、宽度沿笔单调收窄的那种（马、子、孔 一族部件里写成提的横：首/中 ≈ 1.5、末/中 ≈ 0.55）。
// 沿轮廓最小二乘主轴量 11 个截面宽，按书写方向排（x 大的一端是收笔）；常规横收笔有鳞（末/中 ≥ 1.4）或等宽，不在此列。
// 返回 '类似提' 或 null。只用轮廓，不看笔名以外的东西。
const TAPER = Object.freeze({ head: 1.15, tail: 0.8, sections: 11 });
export function taperKind(strokePath) {
  let ring;
  try {
    ring = pathToRings(strokePath)
      .slice()
      .sort((a, b) => b.length - a.length)[0];
  } catch {
    return null;
  }
  if (!ring || ring.length < 4) return null;
  const xs = ring.map((p) => p[0]),
    ys = ring.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2,
    cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  let sxx = 0,
    syy = 0,
    sxy = 0;
  for (const p of ring) {
    const dx = p[0] - cx,
      dy = p[1] - cy;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy),
    ux = Math.cos(th),
    uy = Math.sin(th),
    vx = -uy,
    vy = ux;
  const proj = ring.map((p) => [
    (p[0] - cx) * ux + (p[1] - cy) * uy,
    (p[0] - cx) * vx + (p[1] - cy) * vy,
  ]);
  let t0 = Infinity,
    t1 = -Infinity;
  for (const [t] of proj) {
    t0 = Math.min(t0, t);
    t1 = Math.max(t1, t);
  }
  const n = TAPER.sections,
    ws = [];
  for (let k = 1; k <= n; k++) {
    const t = t0 + ((t1 - t0) * k) / (n + 1);
    let lo = Infinity,
      hi = -Infinity;
    for (let i = 0; i < proj.length; i++) {
      const a = proj[i],
        b = proj[(i + 1) % proj.length];
      if ((a[0] - t) * (b[0] - t) > 0 || a[0] === b[0]) continue;
      const u = (t - a[0]) / (b[0] - a[0]),
        v = a[1] + (b[1] - a[1]) * u;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    if (!Number.isFinite(lo)) return null;
    ws.push(hi - lo);
  }
  // 横从左往右写：主轴朝左时把截面顺序倒过来
  if (ux < 0) ws.reverse();
  const mid = (ws[4] + ws[5] + ws[6]) / 3;
  if (!(mid > 0)) return null;
  const head = (ws[0] + ws[1] + ws[2]) / 3 / mid,
    tail = (ws[n - 3] + ws[n - 2] + ws[n - 1]) / 3 / mid;
  return head >= TAPER.head && tail <= TAPER.tail ? "类似提" : null;
}

const regular = Object.freeze({ edge: "上缘", ends: "linear" });
const tiStrategies = Object.freeze({
  常规提: regular,
  类似提: regular,
  竖身提: Object.freeze({ edge: "右缘", ends: "natural" }),
});

// 沿右上角的右侧下降，在圆头前停下，避免法线转向上方。
function rightEdge(ring, fraction = 0.05) {
  const [, b, , t] = bounds(ring);
  const high = ring
    .filter((p) => p[1] >= t - 0.025 * (t - b))
    .sort((a, b) => b[0] - a[0])[0];
  const start = ring.indexOf(high),
    n = ring.length;
  const step = ring[(start + 1) % n][0] > ring[(start + n - 1) % n][0] ? 1 : -1;
  const edge = [high];
  for (let j = 1; j < n; j++) {
    const p = ring[(start + j * step + n) % n];
    edge.push(p);
    if (p[1] <= b + fraction * (t - b)) break;
  }
  return edge;
}

// 左端斜切面的上角到右端尖部的上角。轮廓可顺时针或逆时针。
function upperEdge(ring) {
  const [l, , r, t] = bounds(ring),
    n = ring.length;
  const start = ring.findIndex(([x]) => x === l);
  const end = ring.findIndex(([x, y]) => y === t && x >= r - 0.13 * (r - l));
  if (end < 0) return [];
  const paths = [1, -1].map((step) => {
    const line = [ring[start]];
    for (let i = start; i !== end;) {
      i = (i + n + step) % n;
      line.push(ring[i]);
    }
    return line;
  });
  return (
    paths.find((path) =>
      path.every(
        ([x, y], i) =>
          !i || (x >= path[i - 1][0] - 0.1 && y >= path[i - 1][1] - 0.5),
      ),
    ) ?? []
  );
}

// 竖身提的圆头比斜提末段粗，底部以上还有向左伸出的小臂。
// 只用长宽比可能把竖钩误当成竖身提。
export function hasStem(ring, l, b, w, h) {
  // A diagonal entry can also be broad below and thin above.
  if (h <= w || hasRisingEntry(ring, l, b, w, h)) return false;
  function width(f) {
    const y = b + f * h,
      xs = [];
    for (let i = 0; i < ring.length; i++) {
      const [x0, y0] = ring.at(i - 1),
        [x1, y1] = ring[i];
      if (y0 > y !== y1 > y) xs.push(x0 + ((x1 - x0) * (y - y0)) / (y1 - y0));
    }
    if (xs.length !== 2) return 0;
    return Math.abs(xs[1] - xs[0]);
  }
  const tail = width(0.85);
  return (
    tail > 0 &&
    tail < width(0.15) * 0.75 &&
    ring.some(
      ([x, y]) => x < l + 0.05 * w && y > b + 0.2 * h && y < b + 0.7 * h,
    )
  );
}

// A clipped diagonal rise still has a broad oblique opening at the left.
export function hasRisingEntry(ring, l, b, w, h) {
  return ring.some(([x, y], i) => {
    const [u, v] = ring.at(i - 1);
    return (
      Math.min(x, u) < l + 0.05 * w &&
      Math.min(y, v) < b + 0.1 * h &&
      (x - u) * (y - v) < 0 &&
      Math.abs(x - u) > 0.15 * w &&
      Math.abs(y - v) > 0.15 * h
    );
  });
}

export function tiMedian(path, name) {
  if (name !== "提" && name !== "横") return null;
  const taper = name === "横" ? taperKind(path) : null;
  if (name === "横" && !taper) return null;
  // 与 outline-median 同口径，忽略像素修边产生的小环，保留真正的断笔供原路线验收。
  const rings = contours(path).filter((edges) => {
    const [l, b, r, t] = bounds(edges.map((e) => e.start));
    return r - l >= 3 || t - b >= 3;
  });
  if (rings.length !== 1) return null;
  const ring = tool.svg.getPolygonApproximation(rings[0], 1);
  if (ring.length < 4) return null;
  const [l, b, r, t] = bounds(ring),
    w = r - l,
    h = t - b;
  if (w < 60 || h < 10) return null;
  const vertical = hasStem(ring, l, b, w, h);
  if (vertical && taper) return null;
  if (!vertical && h > 1.35 * w && !hasRisingEntry(ring, l, b, w, h))
    return null;
  const kind = taper ?? (vertical ? "竖身提" : "常规提");
  const strategy = tiStrategies[kind],
    edge = vertical ? rightEdge(ring) : upperEdge(ring);
  if (edge.length < 2) return null;
  const res = referenceMedian(ring, edge, strategy);
  if (!res?.points?.length || res.fork) return null;
  const line = vertical ? res.points.slice().reverse() : res.points;
  const a = line[0],
    z = line.at(-1);
  if (z[0] <= a[0] || z[1] <= a[1]) return null;
  if (vertical) {
    if (
      a[1] > b + 0.1 * h ||
      z[1] < t - 0.08 * h ||
      a[0] < l + 0.14 * w ||
      a[0] > l + 0.65 * w
    )
      return null;
  } else if (a[0] > l + 0.2 * w || z[0] < r - 0.1 * w) return null;
  const inside = makeInside(ring);
  for (let i = 0; i < line.length; i++) {
    const p = line[i],
      q = line[i - 1] ?? p;
    if (!inside(p) || !p.every(Number.isFinite)) return null;
    if (vertical ? p[1] < q[1] - 1 : p[0] < q[0] - 1) return null;
    const n = Math.ceil(distance(p, q) / 2);
    for (let j = 1; j < n; j++)
      if (!inside(p.map((v, k) => v + ((q[k] - v) * j) / n))) return null;
  }
  return { kind, side: strategy.edge, edge, line };
}
