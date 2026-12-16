import { pathToRings } from "../geometry/outline-median.mjs";
import fs from "node:fs";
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
  齐提: ["蟹18", "蜇12", "蚕9"],
  点水提: ["冲2", "次2", "汉3", "江3", "冯2"],
};
export const flatLimit = 8;
export const obliqueLimit = 8;
export const arcLimit = 0.07;
export const dotLimit = 300;
export const relativeNaLimit = 0.58;
// ⿰ 结构里居左的 酉：第 4 笔撇、第 5 笔竖弯被右半挤窄，单独成形态。
// 横撇写成横折形的只有 今、天、令，以及 ⿰ 结构里居右的 今（吟、黔一类）。
const jinRight = new Set(
  Object.entries(JSON.parse(fs.readFileSync("data/catalog.json", "utf8")).models)
    .filter(([, m]) => m.glyph?.operator === "⿰" && m.glyph.operandList?.[1] === "今")
    .map(([k]) => k),
);
export const foldLikeHengPie = (k) => k === "今" || k === "天" || k === "令" || jinRight.has(k);
export const youLeft = new Set(
  Object.entries(JSON.parse(fs.readFileSync("data/catalog.json", "utf8")).models)
    .filter(([, m]) => m.glyph?.operator === "⿰" && m.glyph.operandList?.[0] === "酉")
    .map(([k]) => k),
);
export const slantFoldLimit = 4, curvedFoldLimit = 0.1, arcFoldLimit = 0.009;
export const slantVerticalLimit = 2.5, riseLimit = 10, obliqueVerticalLimit = 40;
export const slantHookLimit = 25;
// 竖折折钩起始竖段的倾角（带符号，向左倒为正）：从起点沿中线一直走到不再下行。
export function leadingSlant(line) {
  const pts = line.filter(Boolean);
  if (pts.length < 2) return 0;
  let j = 0;
  while (j + 1 < pts.length && pts[j + 1][1] < pts[j][1] + 1) j++;
  const [[x0, y0], [x1, y1]] = [pts[0], pts[j]];
  return Math.abs(y0 - y1) > 5 ? (Math.atan2(x0 - x1, Math.abs(y0 - y1)) * 180) / Math.PI : 0;
}
// 竖折两段的几何：竖段相对竖直的倾角（带符号），横段相对水平的上扬度数。
export function verticalFold(line) {
  const pts = line.filter(Boolean);
  if (pts.length < 3) return { slant: 0, rise: 0 };
  let turn = 0;
  pts.forEach(([, y], i) => { if (y < pts[turn][1]) turn = i; });
  if (turn === 0 || turn === pts.length - 1) return { slant: 0, rise: 0 };
  const [a, b, c] = [pts[0], pts[turn], pts.at(-1)];
  return {
    // 带符号：竖段上端偏在末端右侧（向下左倒，撇势）为正。
    slant: (Math.atan2(a[0] - b[0], Math.abs(a[1] - b[1])) * 180) / Math.PI,
    rise: (Math.atan2(c[1] - b[1], Math.abs(c[0] - b[0])) * 180) / Math.PI,
  };
}
// 横折折后下行段的几何：相对竖直方向的倾角（度，底端偏左为正）与中线的弧度。
export function descendingFold(line) {
  const pts = line.filter(Boolean);
  if (pts.length < 3) return { angle: 0, sag: 0 };
  // 拐点取最右点（允许 2 个单位的抖动）所在位置，竖段的 x 抖动不影响。
  const right = Math.max(...pts.map(([x]) => x));
  const turn = pts.findIndex(([x]) => x >= right - 2);
  // 末尾 1–2 个采样点是中线算法补的端帽，会朝笔画底角偏，量折段方向与弧度时去掉。
  // 再去掉拐点本身（顿笔的角点不在折段方向上）。
  const rest = pts.slice(turn + 1, pts.length - (pts.length - turn >= 5 ? 2 : 1));
  if (rest.length < 2 || turn === 0) return { angle: 0, sag: 0 };
  const [[x0, y0], [x1, y1]] = [rest[0], rest.at(-1)];
  return {
    angle: (Math.atan2(x0 - x1, y0 - y1) * 180) / Math.PI,
    sag: chordSag(rest),
  };
}
// 中线各点到首尾连线的最大距离，除以连线长度。撇据此分短撇与长撇。
// 外框高度除以右半段笔身厚度：走之底捺起笔处有一个高耸的 ∧ 头，比值集中在 2.5–3.5。
export function peakRatio(rings, [, , w, h]) {
  const th = [];
  for (const f of [0.55, 0.65, 0.75, 0.85, 0.92]) {
    const xs = [], x = f * w;
    for (const ring of rings) {
      let p = ring.at(-1);
      for (const q of ring) {
        if ((p[0] > x) !== (q[0] > x)) xs.push(p[1] + ((q[1] - p[1]) * (x - p[0])) / (q[0] - p[0]));
        p = q;
      }
    }
    xs.sort((u, v) => u - v);
    let best = 0;
    for (let i = 1; i < xs.length; i += 2) best = Math.max(best, xs[i] - xs[i - 1]);
    th.push(best);
  }
  const body = th.sort((u, v) => u - v)[2];
  return body > 0 ? h / body : 0;
}
export function chordSag(line) {
  const pts = line.filter(Boolean);
  if (pts.length < 3) return 0;
  const [[x0, y0], [x1, y1]] = [pts[0], pts.at(-1)],
    len = Math.hypot(x1 - x0, y1 - y0);
  if (!(len > 0)) return 0;
  let worst = 0;
  for (const [x, y] of pts)
    worst = Math.max(worst, Math.abs((x1 - x0) * (y0 - y) - (x0 - x) * (y1 - y0)) / len);
  return worst / len;
}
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
// A rectangular stem seated between two bars has two exposed flat cuts.
// Check the actual end faces, independent of transferred guide endpoints.
function flushStem(rings, neighbors) {
  if (rings.length !== 1) return false;
  // outlineBounds rounds dimensions for display. Use unrounded vertices here.
  const ring = rings[0],
    xs = ring.map(p => p[0]), ys = ring.map(p => p[1]),
    x = Math.min(...xs), y = Math.min(...ys),
    w = Math.max(...xs) - x, h = Math.max(...ys) - y;
  if (w <= 0 || h <= w) return false;
  let area = 0, prev = ring.at(-1);
  for (const point of ring) {
    area += prev[0] * point[1] - point[0] * prev[1];
    prev = point;
  }
  if (Math.abs(Math.abs(area) / 2 - w * h) > 0.01) return false;
  return [[y, -1], [y + h, 1]].every(([edge, outward]) => {
    const probes = [0.03, 0.25, 0.5, 0.75, 0.97].map(t => x + w * t);
    const touches = (n, u, d) => inside([u, edge + outward * d], n.rings);
    return neighbors.some(n => n.name === "横" && probes.every(u => touches(n, u, 0.1))) &&
      !neighbors.some(n => probes.some(u => touches(n, u, -0.1)));
  });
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
  const touching = new Set(),
    hits = (p) => possible.filter((n) => inside(p, n.rings));
  if (possible.length) {
    for (const t of [-16, -8, 0, 8, 16]) {
      for (let s = -36; s <= 20; s += 4) {
        const p = point(s, t);
        if (!inside(p, rings)) continue;
        const beyond = hits(point(s + 3, t));
        if (beyond.length && inside(point(s + 3, t), rings)) {
          overlap++;
          beyond.forEach((n) => touching.add(n.name));
        } else if (s > 6) {
          const back = hits(point(s - 5, t));
          if (back.length) {
            oblique++;
            back.forEach((n) => touching.add(n.name));
          }
        }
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
        const probes = [-0.22, 0, 0.22].map((f) =>
          point(s + (u - a) * f - 4, t + (v - b) * f),
        );
        if (
          !probes.every((p) => !inside(p, rings) && hits(p).length)
        )
          return false;
        probes.forEach((p) => hits(p).forEach((n) => touching.add(n.name)));
        return true;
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
    names: [...touching],
  };
}

export const bends = {
  横折倾弯钩: ["乙1", "吃6"],
  横折垂弯钩: ["丸2", "仇4", "轨6"],
};
export const folds = { 齐横直折: ["巾2"], 齐横弧折: ["勺2"], 倾横折: ["也1"] };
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
  // 横段不一定从外框左缘开始（方 作左偏旁时钩伸得更靠左），角点处还有上翘的顿笔：
  // 按 2% 宽度取上缘剖面，只取落在顶部 15% 高带内的那一段，用相邻落差的中位数判斜（见下）。
  const prof = [];
  for (let f = 0; f <= 1.0001; f += 0.02) {
    const v = edge(0, x + f * w);
    if (Number.isFinite(v) && v >= y + 0.85 * h) prof.push(v);
  }
  // 只看上缘上升到角点顿笔之前的那一段，相邻落差的中位数超过 0.8% 高即斜。
  const peak = prof.indexOf(Math.max(...prof));
  const rise = prof.slice(1, peak + 1).map((v, i) => v - prof[i]);
  if (rise.length >= 3) {
    rise.sort((u, v) => u - v);
    if (rise[Math.floor(rise.length / 2)] > 0.008 * h) return "倾横折";
  }
  // 右缘从 70% 高取到 35% 高，避开底部的钩；偏离直线超过 1.2 个单位即弧折。
  const xs = Array.from({ length: 9 }, (_, j) =>
    edge(1, y + h * (0.7 - 0.044 * j)),
  );
  if (!xs.every(Number.isFinite)) return "齐横直折";
  const sag = xs
    .map((v, i) => v - xs[0] - ((xs.at(-1) - xs[0]) * i) / 8)
    .sort((u, v) => u - v);
  return Math.max(Math.abs(sag[1]), Math.abs(sag[7])) > 1.2
    ? "齐横弧折"
    : "齐横直折";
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

// Long-axis angle of a flat stroke in degrees above the horizontal, rising
// to the right counted positive. Least-squares fit over the outline points.
export function longAxisAngle(rings) {
  const pts = rings.flat(),
    n = pts.length,
    mx = pts.reduce((s, p) => s + p[0], 0) / n,
    my = pts.reduce((s, p) => s + p[1], 0) / n;
  let sxx = 0,
    sxy = 0,
    syy = 0;
  for (const [x, y] of pts) {
    const dx = x - mx,
      dy = y - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy),
    along = (t) => {
      const c = Math.cos(t),
        s = Math.sin(t);
      return sxx * c * c + 2 * sxy * c * s + syy * s * s;
    };
  const deg =
    ((along(theta) >= along(theta + Math.PI / 2)
      ? theta
      : theta + Math.PI / 2) *
      180) /
    Math.PI;
  return deg > 90 ? deg - 180 : deg < -90 ? deg + 180 : deg;
}

export const slantLimit = 2;
// 人工标记：按「字＋笔号」覆盖自动分类，值为 { 维度名: 值 }。
const flatFold = { 基本形态: "齐横直折", 头部衬线: "无", 尾部衬线: "有", 头部覆盖: "有", 尾部覆盖: "无" };
const bentFold = { 基本形态: "齐横弧折", 头部衬线: "无", 尾部衬线: "有", 头部覆盖: "有", 尾部覆盖: "无" };
const likeTilt = { 基本形态: "类似竖提" };
const walking = { 基本形态: "走之平捺" };
const yangFold = { 基本形态: "杨折" };
const likeNa = { 基本形态: "类似捺" };
export const manual = {
  严5: { 基本形态: "长撇", 头部衬线: "有", 尾部衬线: "无", 头部覆盖: "无", 尾部覆盖: "有" },
  严7: { 基本形态: "长撇", 头部衬线: "有", 尾部衬线: "无", 头部覆盖: "无", 尾部覆盖: "无" },
  八2: { 头部衬线: "有" },
  分2: { 头部衬线: "有" },
  公2: { 头部衬线: "有" },
  区3: { 基本形态: "类似点" },
  贝4: { 基本形态: "类似点" },
  冈4: { 基本形态: "类似点" },
  入2: { 基本形态: "入捺" },
  熟10: { 基本形态: "类似横斜钩" },
  纨5: { 基本形态: "类似横斜钩" },
  热5: { 基本形态: "类似横斜钩" },
  酉5: { 尾部覆盖: "无" },
  酌5: { 尾部覆盖: "无" },
  互2: { 头部覆盖: "无" },
  鸯9: { 基本形态: "倾竖折弯钩", 头部衬线: "短", 尾部衬线: "有", 头部覆盖: "有", 尾部覆盖: "无" },
  葛12: { 基本形态: "垂竖折", 头部衬线: "长", 尾部衬线: "有", 头部覆盖: "有", 尾部覆盖: "无" },
  发1: { 基本形态: "倾竖折" },
  晕8: { 尾部衬线: "有" },
  车2: { 尾部衬线: "有" },
  巴4: { 头部衬线: "短" },
  己3: { 头部衬线: "长" },
  求6: likeNa,
  绿11: likeNa,
  蟹9: { 基本形态: "长撇", 头部衬线: "无" },
  鼻13: { 基本形态: "长撇", 头部衬线: "无" },
  器8: { 基本形态: "长撇" },
  荡7: yangFold,
  场4: yangFold,
  汤4: yangFold,
  杨5: yangFold,
  畅6: yangFold,
  疲9: { 基本形态: "横直撇" },
  令4: { 基本形态: "类似横折", 尾部覆盖: "有" },
  矜1: { 基本形态: "横直撇" },
  矜9: { 基本形态: "类似横折" },
  贬8: walking,
  眨9: walking,
  切2: likeTilt,
  改3: likeTilt,
  窃7: likeTilt,
  砌7: likeTilt,
  顾4: likeTilt,
  顿4: likeTilt,
  四4: { 尾部衬线: "无" },
  哟8: bentFold,
  施3: bentFold,
  邀8: bentFold,
  簇9: bentFold,
  毓4: bentFold,
  珊6: flatFold,
  栅6: flatFold,
  柳8: flatFold,
  脉2: flatFold,
  壮2: { 尾部覆盖: "有" },
  资2: { 基本形态: "点水提" },
  虓2: { 基本形态: "类似横折提" },
  尘1: { 基本形态: "类似竖" },
  尖1: { 基本形态: "类似竖" },
  鹉4: { 头部衬线: "无" },
  飕7: { 头部衬线: "无" },
  整6: { 基本形态: "长撇", 头部衬线: "无" },
  飘14: { 基本形态: "长撇", 头部衬线: "无" },
  欤3: { 基本形态: "长撇", 头部衬线: "有" },
  癣5: { 基本形态: "常规提", 头部衬线: "有", 尾部衬线: "无", 头部覆盖: "无", 尾部覆盖: "有" },
  嘱13: { 尾部衬线: "无" },
};
const marked = (key, dims) => {
  for (const [axis, value] of Object.entries(manual[key] ?? {}))
    dims[axes.indexOf(axis)] = value;
  return dims;
};
export function makeAnalyzer(glyphs, paths, dims, verticalMatch = verticalIndex(glyphs, paths)) {
  const length = (id) => Math.hypot(dims[id][2], dims[id][3]);
  return function analyze(k, g, field, lines) {
    // 字内笔画长度的中位数，作为该字的尺度。
    const scale = g[field].map(length).sort((a, b) => a - b)[Math.floor(g[field].length / 2)];
    const shapes = g[field].map((id, i) => ({
      rings: pathToRings(paths[id]),
      size: dims[id],
      name: g.seq[i][0],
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
        if (flushStem(rings, neighbors)) {
          (g[field + "Angles"] ??= {})[i] = 0;
          return marked(key, ["垂竖", "无", "无", "无", "无"]);
        }
        const label = verticalMatch(k, i, id)[0],
          v = vertical.find((v) => v.label === label);
        if (!v) throw Error(key + " 缺少竖画轮廓");
        const angle = shaftAngle(rings, size);
        (g[field + "Angles"] ??= {})[i] = Number(angle.toFixed(2));
        // 头部覆盖：相邻轮廓相接或重叠，或对照样例本身属于头部被覆盖，任一成立即记为有。
        // 倾竖两端都只搭在横向笔画（横类，或竖折的底横）上：没有露出的衬线，也就没有覆盖可言。
        const bars = (n) => n.startsWith("横") || n === "竖折",
          form = Math.abs(angle) >= slantLimit ? "倾竖" : "垂竖",
          flushWithBars = (e) =>
            e.covered && e.names.length > 0 && e.names.every(bars),
          dims =
            form === "倾竖" && flushWithBars(head) && flushWithBars(tail)
              ? [form, "无", "无", "无", "无"]
              : [
                  form,
                  v.detail.startsWith("短")
                    ? "短"
                    : v.detail.startsWith("长")
                      ? "长"
                      : "无",
                  yn(v.family.endsWith("有尾部衬线")),
                  yn(head.covered || v.detail.includes("头部被覆盖")),
                  yn(tail.covered),
                ];
        // 尾部搭在邻笔上的竖，尾部没有衬线，只是搁在别的笔画上。
        if (dims[2] === "有" && tail.covered) dims[2] = "无";
        return marked(key, dims);
      }
      // Drop all component and character identities when deriving basic shape.
      const [base] = classify("", { seq: [[n, "", 0]] }, 0, path, size);
      // Between 24% and 60% below the top, excluding the turn and the bottom hook.
      let form;
      // 横折弯钩分横折倾弯钩（下行段倾斜 18° 以上）与横折垂弯钩；类似横斜钩（热、纨、熟 的丸、埶）靠人工标记。
      if (n === "横折弯钩")
        form =
          shaftAngle(rings, size, 0.4, 0.36) >= 18
            ? "横折倾弯钩"
            : "横折垂弯钩";
      else if (n === "横折钩") form = foldForm(rings, size);
      else if (n === "竖钩") form = "常规竖钩";
      else if (n === "提" && base === "常规提") {
        // 虫部底提一类：长轴几乎水平。角度记入 pathsAngles，卡片显示倾角。
        const angle = longAxisAngle(rings);
        (g[field + "Angles"] ??= {})[i] = Number(angle.toFixed(2));
        form = Math.abs(angle) < flatLimit ? "齐提" : "常规提";
      } else if (n === "横") {
        // 横分齐横、倾横、类似提：长轴向右上倾不足 8° 的都算齐横（不按长短分；向右下倾的也是齐横），起粗收细的仍为类似提。
        const angle = longAxisAngle(rings);
        (g[field + "Angles"] ??= {})[i] = Number(angle.toFixed(2));
        form =
          base === "类似提"
            ? "类似提"
            : angle >= obliqueLimit
              ? "倾横"
              : "齐横";
      } else if (n === "撇") {
        // 撇先按中线离首尾连线的偏离分成短撇与长撇，再由后面的衬线、覆盖规则收口。
        form =
          youLeft.has(k) && i === 3
            ? "左酉撇"
            : chordSag(line) < arcLimit
              ? "短撇"
              : "长撇";
      } else if (n === "捺") {
        // 捺分常规捺与类似点：按相对字内尺度（笔画长度中位数）判，不足 0.58 倍的是写成点形的短捺（木旁、丛、劲一类）。
        form = length(id) / scale < relativeNaLimit ? "类似点" : "常规捺";
      } else if (n === "平捺") {
        // 平捺分走之平捺与常规平捺：辶、之一类带 ∧ 头的，外框高约为笔身厚的 2–3.5 倍。
        const r = peakRatio(rings, size);
        form = r >= 2 && r <= 3.55 ? "走之平捺" : "常规平捺";
      } else if (n === "横折") {
        // 横折分横垂折与横倾折：折后下行段是直线且相对竖直倾斜 3° 以上的是倾折（马、丑、书、互 一类），
        // 垂直向下的和带弧度的（贝、弓 一类）都算垂折。
        const d = descendingFold(line);
        form = d.sag < curvedFoldLimit && Math.abs(d.angle) >= 3 ? "横倾折" : "横垂折";
      } else if (n === "横撇") {
        // 横撇分横直撇、横弧撇、类似横折：只有 今、天、令 及 ⿰ 右侧的 今 写成横折形；其余按折后下行段弧度分弧、直（偏离超过弦长的 0.9% 即弧：衤、礻、子、角、之 一类都算弧，饣、又、欠 一类的直线才算直）。
        form = foldLikeHengPie(k)
          ? "类似横折"
          : descendingFold(line).sag >= arcFoldLimit
            ? "横弧撇"
            : "横直撇";
      } else if (n === "横折折折钩") form = "乃折";
      else if (n === "竖折") {
        // 竖折分垂竖折、倾竖折、类似竖提：横段上扬 10° 以上的是山一类的竖提形；竖段向左倒（撇势）2.5° 以上算斜，向右倒的仍算垂。
        const d = verticalFold(line);
        // 竖段向左倒（撇势）2.5° 以上，或像 发、米 的竖折那样向右倒过 40°，都算斜；略向右倒的（屯、击、出）仍算垂。
        form =
          d.rise >= riseLimit
            ? "类似竖提"
            : d.slant >= slantVerticalLimit || d.slant <= -obliqueVerticalLimit
              ? "倾竖折"
              : "垂竖折";
      } else if (n === "竖折折钩") {
        // 竖折折弯钩分垂、斜：起始竖段倾斜 25° 以上的是斜（弓、马、号、鸟、弗 一类），其余为垂（与、亏、写、考 一类）。
        form = Math.abs(leadingSlant(line)) >= slantHookLimit ? "倾竖折弯钩" : "垂竖折弯钩";
      }
      else if (n === "横折提") form = "常规横折提";
      // 平撇只有宽展型算常规平撇，其余（均衡、纵长）合并为类似撇。
      else if (n === "平撇") form = base === "宽展型" ? "常规平撇" : "类似撇";
      else if (n === "横撇弯钩") form = "常规横撇弯钩";
      else if (n === "竖折撇") form = "常规竖折撇";
      else if (n === "横折折") form = "常规横折折";
      else if (n === "点") form = "常规点";
      else if (n === "弯钩") form = "常规弯钩";
      else if (n === "横钩") form = "常规横钩";
      else if (n === "斜钩") form = "常规斜钩";
      else if (n === "横斜钩") form = "常规横斜钩";
      else if (n === "撇点") form = "常规撇点";
      else if (n === "横折折撇") form = "常规横折折撇";
      else if (n === "撇折") form = "常规撇折";
      else if (n === "竖提") {
        // 竖提分垂竖提与倾竖提：竖段偏离竖直 2.5° 以上的是斜（瓦一类）。
        form = verticalFold(line).slant >= slantVerticalLimit ? "倾竖提" : "垂竖提";
      }
      else if (n === "平点") {
        // 平点默认都是类似点；写成捺形的只靠人工标记（求6、绿11）。
        form = "类似点";
      } else if (n === "竖弯钩") form = "常规竖弯钩";
      else if (n === "提" && base === "竖身提") form = "点水提"; // geometry 里的结构类名沿用，图谱改名
      else if (n === "提" && base === "横向提") form = "齐提";
      else if (n === "竖弯") form = youLeft.has(k) && i === 4 ? "左酉竖弯" : "常规竖弯";
      else form = base;
      // 匚 一类竖折的顿头很小（加宽 1.15 倍左右），门槛单独放低。
      const headSerif = !["点", "平点", "捺", "平捺"].includes(n) &&
        (n === "竖折"
          ? head.ratio > 1.1 && head.extra > 5
          : head.ratio > 1.16 && head.extra > 7);
      const tailSerif =
        n === "横" || n === "竖折"
          ? form !== "类似提" && tail.flared
          : !/[钩撇提点]$/.test(n) &&
            form !== "类似提" &&
            tail.ratio > 1.3 &&
            tail.extra > 10;
      const dims = [
        form,
        // 笔名以竖开头的，头部衬线分长、短、无（按端部相对笔身的加宽程度）；其他笔画只分有、无。
        headSerif ? (n.startsWith("竖") ? (head.ratio >= 1.38 ? "长" : "短") : "有") : "无",
        yn(tailSerif),
        yn(head.covered),
        yn(tail.covered),
      ];
      // 笔名以「钩」结尾的，钩本身就是尾部衬线，一律记有。
      if (n.endsWith("钩")) dims[2] = "有";
      // 短撇只留有头部顿笔、尾巴搭在邻笔上的（火、立、页一类）；没有顿笔的和收笔悬空的都是长撇。
      if (n === "撇" && dims[0] !== "左酉撇") {
        // 头部搭在横下的撇没有露出的顿头；尾巴搭在邻笔上的是短撇，收笔悬空的是长撇。
        if (dims[3] === "有") dims[1] = "无";
        dims[0] = dims[4] === "有" ? "短撇" : "长撇";
      }
      // 与、号、考 一类的竖折折弯钩头部是露出的，几何接触会把贴着的邻笔误当成覆盖，一律记未覆盖（鸯 另有人工标记）。
      if (n === "竖折折钩") dims[3] = "无";
      marked(key, dims);
      // 类似横折提（虎一类简写的横折弯钩）没有钩尖，尾部衬线仍记无。
      if (dims[0] === "类似横折提") dims[2] = "无";
      // 常规捺的捺脚就是尾部衬线，一律记有；类似点收成尖，仍记无。
      if (n === "捺") dims[2] = dims[0] === "常规捺" ? "有" : "无";
      // 月、册一类右侧的横折钩：头部搭在横下、无衬线，折后是直的，不是倾横折。
      if (n === "横折钩" && dims[0] === "倾横折" && dims[1] === "无" && dims[3] === "有") dims[0] = "齐横直折";
      // 虫部底提（齐提）的尖端一律搭在右侧的撇或捺上，几何探测常因尖端太细而漏掉。
      if (n === "提" && dims[0] === "齐提") dims[4] = "有";
      // 点水提底部是圆头顿笔，头部衬线一律记有（自动判定会因左伸小臂而漏掉）。
      if (n === "提" && dims[0] === "点水提") dims[1] = "有";
      return dims;
    });
  };
}
