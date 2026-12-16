import { pathToRings } from "../geometry/outline-median.mjs";
import { classify } from "../geometry/stroke-classes.mjs";
import { vertical, verticalIndex } from "./vertical_atlas.mjs";

export const axes = [
  "基本形态",
  "头部衬线",
  "尾部衬线",
  "头部覆盖",
  "尾部覆盖",
];
export const lifting = {
  常规提: ["距7", "打3"],
  竖身提: ["冲2", "次2", "汉3", "江3", "冯2"],
};
const yn = (b) => (b ? "有" : "无");
export function describe([base, head, tail, hc, tc]) {
  return [
    base,
    head === "无" ? "无头部衬线" : head + "头部衬线",
    tail + "尾部衬线",
    hc === "有" ? "头部被覆盖" : "头部未覆盖",
    tc === "有" ? "尾部被覆盖" : "尾部未覆盖",
  ].join(" · ");
}
function inside([x, y], rings) {
  let hit = false;
  for (const ring of rings) {
    let a = ring.at(-1);
    for (const b of ring) {
      if (
        a[1] > y !== b[1] > y &&
        x < a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1])
      )
        hit = !hit;
      a = b;
    }
  }
  return hit;
}
// The median supplies only an endpoint and an inward direction. Measure the
// local width and contact on the original outlines in this coordinate system.
function end(line, rings, neighbors) {
  const [x, y] = line[0],
    next = line.find(([u, v]) => Math.hypot(u - x, v - y) > 45) ?? line.at(-1);
  const len = Math.hypot(next[0] - x, next[1] - y) || 1,
    dx = (next[0] - x) / len,
    dy = (next[1] - y) / len;
  const point = (s, t) => [x + dx * s - dy * t, y + dy * s + dx * t];
  const possible = neighbors.filter(
    ({ size: [l, b, w, h] }) =>
      x >= l - 75 && x <= l + w + 75 && y >= b - 75 && y <= b + h + 75,
  );
  const local = rings.map((r) =>
    r.map(([u, v]) => [
      (u - x) * dx + (v - y) * dy,
      (v - y) * dx - (u - x) * dy,
    ]),
  );
  function width(s) {
    const hits = [];
    for (const ring of local) {
      let a = ring.at(-1);
      for (const b of ring) {
        if (a[0] > s !== b[0] > s)
          hits.push(a[1] + ((s - a[0]) * (b[1] - a[1])) / (b[0] - a[0]));
        a = b;
      }
    }
    hits.sort((a, b) => a - b);
    for (let i = 0; i < hits.length - 1; i += 2)
      if (hits[i] < 8 && hits[i + 1] > -8) return hits[i + 1] - hits[i];
    return 0;
  }
  const body = [52, 65, 78, 91, 104].map(width).sort((a, b) => a - b)[2];
  const peak = Math.max(
    ...[-32, -24, -16, -8, 0, 8, 16, 24, 32, 40].map(width),
  );
  let overlap = 0,
    oblique = 0;
  if (possible.length) {
    for (const t of [-16, -8, 0, 8, 16]) {
      for (let s = -36; s <= 20; s += 4) {
        const p = point(s, t);
        if (!inside(p, rings)) continue;
        const covered = (p) => possible.some((n) => inside(p, n.rings));
        if (covered(point(s + 3, t)) && inside(point(s + 3, t), rings))
          overlap++;
        else if (s > 6 && covered(point(s - 5, t))) oblique++;
        break;
      }
    }
  }
  // A sloping seam may meet the next stroke exactly without overlapping it.
  const seam =
    possible.length &&
    local.some((ring) =>
      ring.some(([u, v], i) => {
        const [a, b] = ring[(i + 1) % ring.length],
          s = (u + a) / 2,
          t = (v + b) / 2;
        if (
          Math.abs(t) > 24 ||
          Math.abs(s) > 22 ||
          Math.abs(v - b) < 25 ||
          Math.abs(u - a) < 2.5
        )
          return false;
        return [-0.22, 0, 0.22].every((f) => {
          const p = point(s + (u - a) * f - 4, t + (v - b) * f);
          return !inside(p, rings) && possible.some((n) => inside(p, n.rings));
        });
      }),
    );
  const horizontalWidths = Array.from({ length: 28 }, (_, i) =>
    width(4 + i * 6),
  ).filter((w) => w > 8);
  const shaft = horizontalWidths.slice(-5).sort((a, b) => a - b)[2];
  return {
    flared:
      horizontalWidths.length >= 10 &&
      Math.max(...horizontalWidths) > Math.max(47, shaft * 1.55),
    ratio: body >= 12 ? peak / body : 1,
    extra: peak - body,
    covered: overlap >= 2 || oblique >= 2 || !!seam,
  };
}

export const bends = {
  折后斜下: ["乙1", "吃6"],
  折后直下: ["丸2", "仇4", "轨6"],
};
export const folds = { 平横直折: ["巾2"], 平横弧折: ["勺2"], 斜横折: ["也1"] };
// Follow the upper and right outer edges away from the corner and the hook.
export function foldForm(rings, [x, y, w, h]) {
  function edge(axis, u) {
    let max = -Infinity;
    for (const ring of rings) {
      let a = ring.at(-1);
      for (const b of ring) {
        if (a[axis] > u !== b[axis] > u) {
          const t = (u - a[axis]) / (b[axis] - a[axis]);
          max = Math.max(max, a[1 - axis] + t * (b[1 - axis] - a[1 - axis]));
        }
        a = b;
      }
    }
    return max;
  }
  const a = edge(0, x + 0.16 * w),
    b = edge(0, x + 0.56 * w);
  if (Number.isFinite(a + b) && Math.abs(b - a) > 0.4 * w * 0.14)
    return "斜横折";
  const xs = Array.from({ length: 9 }, (_, j) =>
    edge(1, y + h * (0.74 - 0.061 * j)),
  );
  if (!xs.every(Number.isFinite)) return "折段待辨";
  const sag = xs
    .map((v, i) => v - xs[0] - ((xs.at(-1) - xs[0]) * i) / 8)
    .sort((a, b) => a - b);
  return Math.max(Math.abs(sag[1]), Math.abs(sag[7])) >
    Math.max(1.25, h * 0.003)
    ? "平横弧折"
    : "平横直折";
}

// Fit the middle of the shaft, away from both serifs and component seams.
export function shaftAngle(
  rings,
  [, bottom, , height],
  start = 0.2,
  span = 0.6,
) {
  const samples = [];
  for (let i = 0; i < 13; i++) {
    const y = bottom + height * (start + (span / 12) * i);
    const cuts = [];
    for (const ring of rings) {
      let a = ring.at(-1);
      for (const b of ring) {
        if (a[1] > y !== b[1] > y)
          cuts.push(a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]));
        a = b;
      }
    }
    cuts.sort((a, b) => a - b);
    let width = 0,
      x;
    for (let j = 1; j < cuts.length; j += 2) {
      const w = cuts[j] - cuts[j - 1];
      if (w > width) {
        width = w;
        x = (cuts[j] + cuts[j - 1]) / 2;
      }
    }
    if (width > 0) samples.push([x, y]);
  }
  const slopes = [];
  for (const [x, y] of samples)
    for (const [u, v] of samples)
      if (v - y >= height * span * (5 / 12)) slopes.push((u - x) / (v - y));
  slopes.sort((a, b) => a - b);
  return (
    (Math.atan(slopes[Math.floor(slopes.length / 2)] ?? 0) * 180) / Math.PI
  );
}

export const slantLimit = 2;
export function makeAnalyzer(archive, paths, dims) {
  const verticalMatch = verticalIndex(archive, paths);
  return function analyze(k, g, field, lines) {
    const shapes = g[field].map((id) => ({
      rings: pathToRings(paths[id]),
      size: dims[id],
    }));
    return shapes.map(({ rings, size }, i) => {
      const n = g.seq[i][0],
        id = g[field][i],
        path = paths[id],
        key = k + (i + 1);
      const line = lines[i],
        neighbors = shapes.filter((_, j) => i !== j);
      const head = end(line, rings, neighbors),
        tail = end([...line].reverse(), rings, neighbors);
      if (n === "竖") {
        const label = verticalMatch(k, i, id)[0],
          v = vertical.find((v) => v.label === label);
        if (!v) throw Error(key + " 缺少竖画轮廓");
        const angle = shaftAngle(rings, size);
        (g[field + "Angles"] ??= {})[i] = Number(angle.toFixed(2));
        const dims = [
          Math.abs(angle) >= slantLimit ? "斜竖" : "直竖",
          v.detail.startsWith("短")
            ? "短"
            : v.detail.startsWith("长")
              ? "长"
              : "无",
          yn(v.family.endsWith("有尾部衬线")),
          yn(v.detail.includes("头部被覆盖")),
          yn(tail.covered),
        ];
        return dims;
      }
      // Drop all component and character identities when deriving basic shape.
      const [base] = classify("", { seq: [[n, "", 0]] }, 0, path, size);
      // Between 24% and 60% below the top, excluding the turn and the bottom hook.
      const form =
        n === "横折弯钩"
          ? shaftAngle(rings, size, 0.4, 0.36) >= 18
            ? "折后斜下"
            : "折后直下"
          : n === "横折钩"
            ? foldForm(rings, size)
            : n === "竖钩"
              ? size[3] > 485
                ? "长竖钩"
                : "短竖钩"
              : base;
      const headSerif =
        !["点", "平点", "捺", "平捺"].includes(n) &&
        head.ratio > 1.16 &&
        head.extra > 7;
      const tailSerif =
        n === "横"
          ? form !== "类似提" && tail.flared
          : !/[钩撇提点]$/.test(n) &&
            form !== "类似提" &&
            tail.ratio > 1.3 &&
            tail.extra > 10;
      return [
        form,
        headSerif ? (head.ratio >= 1.38 ? "长" : "短") : "无",
        yn(tailSerif),
        yn(head.covered),
        yn(tail.covered),
      ];
    });
  };
}
