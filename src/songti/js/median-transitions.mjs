// 在轮廓中线定向后修整端帽和转折。坐标为 1024 字形单位，y 向上。
// 不读取手调中线。各类只处理能辨认出两端切向的局部形状。
import {
  dist,
  measure,
  makeInside,
  parametrize,
  rayHits,
  STEP,
} from "./edge-measure.mjs";

const add = (p, d, s = 1) => [p[0] + d[0] * s, p[1] + d[1] * s];
const unit = (a, b) => add([0, 0], add(b, a, -1), 1 / (dist(a, b) || 1));
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
function cubic(a, b, c, d) {
  return Array.from({ length: 17 }, (_, i) => {
    const t = i / 16,
      u = 1 - t;
    return a.map(
      (v, k) =>
        v * u ** 3 +
        3 * b[k] * u * u * t +
        3 * c[k] * u * t * t +
        d[k] * t ** 3,
    );
  });
}

// 平点里的下行点。起笔取短切边中心，末端若绕回圆头侧面，退至笔身并接到底部。
function dotCaps(base, ring) {
  const start = base[0],
    end = base.at(-1),
    body = base.at(-4);
  if (
    start[1] - end[1] < Math.abs(end[0] - start[0]) ||
    body[1] - end[1] < 12 ||
    Math.abs(body[0] - end[0]) > 10 ||
    dist(end, base.at(-3)) > 15
  )
    return;
  const minY = Math.min(...ring.map((p) => p[1]));
  const bottom = ring.filter((p) => p[1] - minY < 0.2);
  const tip = mid(bottom[0], bottom.at(-1));
  if (dist(tip, end) > 10) return;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i],
      b = ring[(i + 1) % ring.length],
      head = mid(a, b);
    if (
      dist(a, b) >= 9 &&
      dist(a, b) < 36 &&
      dist(head, start) < 6 &&
      Math.abs(a[0] - b[0]) > Math.abs(a[1] - b[1])
    )
      return [head, ...base.slice(1, -3), tip];
  }
}

// 朝左的钩尖有一条短而近乎竖直的切边。两侧沿轮廓分别回溯到竖身、钩底尖角。
function hookEdges(ring, tip) {
  const pts = dist(ring[0], ring.at(-1)) < 0.1 ? ring.slice(0, -1) : ring;
  const at = (i) => pts[(i + pts.length) % pts.length];
  for (let i = 0; i < pts.length; i++) {
    const a = at(i),
      b = at(i + 1);
    if (
      dist(tip, mid(a, b)) > 8 ||
      Math.abs(a[0] - b[0]) > 4 ||
      dist(a, b) < 8 ||
      dist(a, b) > 32
    )
      continue;
    const step = a[1] > b[1] ? 1 : -1,
      topIndex = step === 1 ? i : (i + 1) % pts.length;
    const upper = [],
      lower = [];
    for (let k = 0; k < pts.length; k++) {
      const p = at(topIndex - k * step);
      upper.push(p);
      if (p[1] > tip[1] + 105) break;
    }
    for (let k = 1; k < pts.length; k++) {
      const p = at(topIndex + k * step);
      lower.push(p);
      if (p[1] < tip[1] - 30 && at(topIndex + (k + 1) * step)[1] >= p[1]) break;
    }
    if (
      upper.at(-1)[1] > tip[1] + 95 &&
      lower.at(-1)[1] < tip[1] - 30 &&
      lower.at(-1)[0] > tip[0] + 50
    )
      return [upper.reverse(), lower];
  }
}

// 两条边按各自中点线距钩尖的弧长配对。只截去端头穿进竖身的异常测站。
function hookTrack(ring, upper, lower) {
  const inside = makeInside(ring);
  function stations(chain) {
    const { raw } = measure(ring, chain, inside);
    const points = raw
      .filter((s) => s.exit && s.s % STEP === 0)
      .map((s) => ({ mid: mid(s.p, s.exit), r: dist(s.p, s.exit) / 2 }));
    const widths = points
      .slice(Math.floor(points.length * 0.25), Math.ceil(points.length * 0.75))
      .map((s) => s.r);
    const lo = Math.min(...widths) * 0.5,
      hi = Math.max(...widths) * 1.5 + 4;
    const bad = (s) => s.r < lo || s.r > hi;
    while (points.length > 6 && bad(points[0])) points.shift();
    while (points.length > 6 && bad(points.at(-1))) points.pop();
    let length = 0;
    for (let i = points.length - 1; i >= 0; i--) {
      if (i + 1 < points.length)
        length += dist(points[i].mid, points[i + 1].mid);
      points[i].length = length;
    }
    return points;
  }
  const top = stations(upper),
    bottom = stations(lower.slice().reverse());
  if (!bottom.length) return [];
  let j = 0;
  return top.map((s) => {
    const gap = (b) => Math.abs(b.length - s.length);
    while (j + 1 < bottom.length && gap(bottom[j + 1]) < gap(bottom[j])) j++;
    const b = bottom[j];
    return gap(b) <= STEP * 1.5 && dist(b.mid, s.mid) < (b.r + s.r) * 1.3
      ? mid(s.mid, b.mid)
      : s.mid;
  });
}

function leftHook(base, ring, edges) {
  const [chain, lower] = edges;
  const path = parametrize(chain);
  for (let s = 15; s < path.total - 15; s++) {
    const p = path.at(s),
      u = unit(path.at(s - 15), p),
      v = unit(p, path.at(s + 15));
    if (
      u[1] > -0.65 ||
      v[0] > -0.55 ||
      u[0] * v[0] + u[1] * v[1] >= Math.SQRT1_2
    )
      continue;
    const j = base.findLastIndex((q) => q[1] > p[1] + 14);
    if (j < 1 || j >= base.length - 2) return;
    const x = base[j][0],
      w = x - path.at(s - 45)[0];
    if (
      w < 10 ||
      w > 65 ||
      x - base.at(-1)[0] < 4 * w ||
      Math.abs(x - base[j - 1][0]) > 5
    )
      return;
    const upper = [p, ...chain.filter((_, i) => path.cum[i] > s)];
    const tail = hookTrack(ring, upper, lower).filter(
      (q) => q[0] < p[0] - 1.75 * w,
    );
    if (tail.length < 5 || dist(tail.at(-1), base.at(-1)) > 8) return;
    // 钩腿向右下延伸约 1.25 个竖身半宽，再用弧线接竖段。
    const a = tail[0],
      d = unit(a, tail[4]);
    if (d[0] > -0.65 || d[1] < 0) return;
    const e = add(a, [1.25, (1.25 * d[1]) / d[0] - 0.19], w);
    if (e[0] >= x || e[1] >= p[1]) return;
    const stem = [x, p[1]];
    const turn = cubic(stem, [x, p[1] - w], add(e, [0.75, 0.19], w), e);
    const extension = cubic(
      e,
      add(e, [-0.4, 0.25], w),
      add(a, [0.4, (0.4 * d[1]) / d[0]], w),
      a,
    );
    return [
      ...base.slice(0, j + 1),
      ...turn,
      ...extension.slice(1),
      ...tail.slice(1),
    ];
  }
}

function straightFoot(base, ring, name) {
  let j = base.length - 1;
  while (j > 1 && dist(base[j], base[j - 1]) < 50) j--;
  const [x, y] = base[j],
    end = base.at(-1);
  if (
    Math.abs(x - base[j - 1][0]) >= 3 ||
    Math.abs(x - end[0]) <= 8 ||
    Math.abs(x - end[0]) > 35 ||
    base[j - 1][1] <= y
  )
    return;
  const hit = rayHits(ring, true, [x, y + 6], [0, -1], 1)[0];
  if (!hit || Math.abs(hit.pt[1] - end[1]) > 30) return;
  // 横折钩须确认末梢向右偏离、竖身下方仍有墨迹，避免抹掉向左的短钩。
  if (name === "横折钩" && (end[0] - x < 16 || end[1] - hit.pt[1] < 8)) return;
  return [...base.slice(0, j), [x, hit.pt[1] + 2]];
}

// 斜钩的收笔向右上，沿这段反向延伸到最低点附近。
function risingHook(base) {
  const end = base.at(-1),
    bottom = Math.min(...base.map((p) => p[1]));
  const i = base.findIndex((p) => p[1] === bottom);
  const j = base.findLastIndex((p, k) => k < i && p[1] > bottom + 18);
  if (j < 1 || end[1] - bottom < 70 || base[i][0] >= end[0]) return;
  const a = base[j],
    z = add(end, [-0.238, -1], end[1] - bottom - 9),
    w = z[0] - a[0];
  if (w < 20 || w > 90 || dist(z, base[i]) > 30) return;
  const d = unit(base[j - 1], a);
  return [
    ...base.slice(0, j),
    ...cubic(a, add(a, d, w * 0.8), add(z, [-0.22, -1], w * 0.56), z),
    end,
  ];
}

function horizontalHook(base) {
  const x = Math.max(...base.map((p) => p[0])),
    i = base.findIndex((p) => p[0] === x);
  const j = base.findLastIndex((p, k) => k < i && p[1] >= base[0][1] - 1);
  if (j < 1 || i + 2 >= base.length || x - base[j][0] > 24) return;
  const d = unit(base[i + 1], base[i + 2]);
  if (d[0] >= -0.55 || d[1] >= 0 || dist(base[i + 1], base[i + 2]) < 20) return;
  const a = add(base[j], [-8, 0]),
    z = add(base[i + 1], d, 14);
  return [
    ...base.slice(0, j),
    ...cubic(a, add(a, [16, 0]), add(z, d, -14), z),
    ...base.slice(i + 2),
  ];
}

function leftBend(base, ring, name) {
  const x = Math.min(...base.map((p) => p[0]));
  if (name === "撇点") {
    const i = base.findLastIndex((p) => p[0] === x);
    if (
      i < 2 ||
      i + 2 >= base.length ||
      dist(base[i], base[i - 1]) >= 12 ||
      dist(base[i + 1], base[i]) <= 16
    )
      return;
    const a = base[i - 1],
      z = base[i + 2];
    if (z[0] <= a[0] || z[1] >= a[1] || dist(a, z) > 60) return;
    const curve = cubic(a, add(a, [-4, -19]), add(z, [-13, 4]), z);
    const line = [...base.slice(0, i - 1), ...curve, ...base.slice(i + 3)];
    const end = base.at(-1),
      hit = rayHits(ring, true, [end[0] - 2, end[1]], [0, -1], 0)[0];
    if (hit && hit.s < 10) line[line.length - 1] = add(hit.pt, [0, 0.5]);
    return line;
  }
  const i = base.findIndex((p) => p[0] === x);
  const j = base.findLastIndex((p, k) => k < i && p[1] > base[i][1] + 16);
  const k = base.findIndex((p, h) => h > i && p[0] > x + 30);
  if (j < 1 || k < 0 || k + 1 >= base.length || i - j < 2) return;
  const a = base[j],
    z = base[k],
    d = unit(base[j - 1], a),
    f = unit(z, base[k + 1]);
  if (f[0] < 0.85 || d[0] > -0.5 || d[1] > -0.34 || base[i - 1][0] - x > 12)
    return;
  const m = add(z, f, -((z[0] - x - 27) / f[0]));
  const start = add(base[i - 1], d, -Math.max(0, 84 * (Math.abs(d[0]) - 0.72)));
  if (start[1] >= a[1] || start[1] <= m[1]) return;
  return [
    ...base.slice(0, j + 1),
    ...cubic(start, add(start, d, 14), add(m, f, -19), m),
    ...base.slice(k),
  ];
}

export function medianTransition(base, ring, name) {
  if (base.length < 5 || ring.length < 4) return;
  switch (name) {
    case "平点":
      return dotCaps(base, ring);
    case "竖钩":
    case "横折钩": {
      const edges = hookEdges(ring, base.at(-1));
      if (edges) return leftHook(base, ring, edges);
      if (name === "横折钩") return straightFoot(base, ring, name);
      break;
    }
    case "横折":
      return straightFoot(base, ring, name);
    case "斜钩":
      return risingHook(base);
    case "横钩":
      return horizontalHook(base);
    case "撇点":
    case "撇折":
      return leftBend(base, ring, name);
  }
}
