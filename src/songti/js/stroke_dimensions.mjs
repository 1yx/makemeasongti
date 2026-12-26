import { pathToRings } from "./outline-median.mjs";
import { classify } from "./stroke-classes.mjs";
import {
  arm,
  intervals,
  foldGeometry,
  strokeEnds,
  isLeftDot,
  hasFoot,
  capContact,
  roundedVerticalTail,
  verticalHead,
  pieHeadKind,
  verticalHeadSeam,
  outgoingBar,
  horizontalFace,
  flatSeat,
  flushHorizontalHead,
  flushBodyEnd,
  variableStem,
  terminalSeam,
  hookedBarContact,
  horizontalEndCuts,
  risingBarHeadSerif,
  fallingTailCoverage,
  foldedTailCoverage,
  horizontalRectangle,
} from "./stroke-landmarks.mjs";

const flatLimit = 8;
const obliqueLimit = 8;

const slantVerticalLimit = 2.5,
  riseLimit = 10,
  obliqueVerticalLimit = 40;
// 外框高度除以右半段笔身厚度：走之底捺起笔处有一个高耸的 ∧ 头，比值集中在 2.5–3.5。
function peakRatio(rings, [left, , w, h]) {
  const th = [];
  for (const f of [0.55, 0.65, 0.75, 0.85, 0.92]) {
    const xs = [],
      x = left + f * w;
    for (const ring of rings) {
      let p = ring.at(-1);
      for (const q of ring) {
        if (p[0] > x !== q[0] > x)
          xs.push(p[1] + ((q[1] - p[1]) * (x - p[0])) / (q[0] - p[0]));
        p = q;
      }
    }
    xs.sort((u, v) => u - v);
    let best = 0;
    for (let i = 1; i < xs.length; i += 2)
      best = Math.max(best, xs[i] - xs[i - 1]);
    th.push(best);
  }
  const body = th.sort((u, v) => u - v)[2];
  return body > 0 ? h / body : 0;
}
const yn = (b) => (b ? "有" : "无");
// 本字体短撇的确认样本跨度为 166–261，距末端 15% 处仍有 35–42 的宽度。
// 同一轮廓放在不同邻笔之间，基本形态应当一致。
function pieForm(rings, [, , w, h]) {
  const span = Math.hypot(w, h);
  if (!span || rings.length !== 1) return "长撇";
  const p = rings[0].map(([x, y]) => [
    (x * w + y * h) / span,
    (y * w - x * h) / span,
  ]);
  const u = p.map((q) => q[0]),
    start = Math.min(...u),
    length = Math.max(...u) - start;
  if (length > 300) return "长撇";
  const widths = [0.13, 0.15, 0.17].map((f) => {
    const at = start + length * f,
      hits = [];
    let a = p.at(-1);
    for (const b of p) {
      if (a[0] > at !== b[0] > at)
        hits.push(a[1] + ((at - a[0]) * (b[1] - a[1])) / (b[0] - a[0]));
      a = b;
    }
    return hits.length === 2 ? Math.abs(hits[1] - hits[0]) : 0;
  });
  return widths.sort((a, b) => a - b)[1] >= 32 ? "短撇" : "长撇";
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
    xs = ring.map((p) => p[0]),
    ys = ring.map((p) => p[1]),
    x = Math.min(...xs),
    y = Math.min(...ys),
    w = Math.max(...xs) - x,
    h = Math.max(...ys) - y;
  if (w <= 0 || h <= w) return false;
  let area = 0,
    prev = ring.at(-1);
  for (const point of ring) {
    area += prev[0] * point[1] - point[0] * prev[1];
    prev = point;
  }
  if (Math.abs(Math.abs(area) / 2 - w * h) > 0.01) return false;
  return [
    [y, -1],
    [y + h, 1],
  ].every(([edge, outward]) => {
    const probes = [0.03, 0.25, 0.5, 0.75, 0.97].map((t) => x + w * t);
    const touches = (n, u, d) => inside([u, edge + outward * d], n.rings);
    return (
      neighbors.some(
        (n) => n.name === "横" && probes.every((u) => touches(n, u, 0.1)),
      ) && !neighbors.some((n) => probes.some((u) => touches(n, u, -0.1)))
    );
  });
}

// The clipped corner of a 撇折 serif can be narrower than the generic
// shaft probes. Verify that the same neighbour owns the whole outer side.
function clippedFoldHead(rings, neighbors, top) {
  return rings.some((ring) =>
    ring.some(([x, y], i) => {
      const [u, v] = ring[(i + 1) % ring.length];
      if (Math.abs(Math.max(y, v) - top) > 0.5) return false;
      const span = Math.abs(u - x);
      if (span < 5 || span > 45 || Math.abs(v - y) > 0.45 * span) return false;
      const [a, b] = u > x ? ring[(i + 2) % ring.length] : ring.at(i - 1);
      const dx = a - Math.max(x, u);
      const dy = b - (u > x ? v : y);
      if (dx < 35 || dy > -0.2 * dx || dy < -0.7 * dx) return false;
      return neighbors.some((n) =>
        [0.15, 0.5, 0.85].every((t) => {
          const px = x + (u - x) * t,
            py = y + (v - y) * t;
          return (
            inside([px, py + 0.25], n.rings) &&
            !inside([px, py - 0.25], n.rings)
          );
        }),
      );
    }),
  );
}

// The arm supplies an endpoint and an inward direction. Measure the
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
  const hits = (p) => possible.some((n) => inside(p, n.rings));
  if (possible.length) {
    for (const t of [-16, -8, 0, 8, 16]) {
      for (let s = -36; s <= 20; s += 4) {
        const p = point(s, t);
        if (!inside(p, rings)) continue;
        const beyond = hits(point(s + 3, t));
        if (beyond && inside(point(s + 3, t), rings)) {
          overlap++;
        } else if (s > 6) {
          const back = hits(point(s - 5, t));
          if (back) {
            oblique++;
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
        if (!probes.every((p) => !inside(p, rings) && hits(p))) return false;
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
  };
}

// A rounded foot must end inside the same two vertical rails. A short
// return can have a rounded underside too, so inspect the entire lower arm.
function unhookedFold(rings, size) {
  const [, y, , h] = size;
  const stem = section(rings, size, 0.5);
  if (stem.width <= 0 || !roundedVerticalTail(rings, size)) return false;
  const tolerance = 0.02 * stem.width;
  const left = size[0] + stem.left;
  const foot = rings.flat().filter(([, v]) => v <= y + 0.5 * h);
  return (
    foot.length > 0 &&
    foot.every(
      ([u]) => u >= left - tolerance && u <= left + stem.width + tolerance,
    ) &&
    foot.some(([u, v]) => v <= y + tolerance && Math.abs(u - left) <= tolerance)
  );
}

// Follow the upper and right outer edges away from the corner and the hook.
function foldForm(rings, [x, y, w, h]) {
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
  // 取右缘中段，避开钩尖。用笔身宽度归一化弧度。
  const xs = Array.from({ length: 9 }, (_, j) =>
    edge(1, y + h * (0.7 - 0.044 * j)),
  );
  if (!xs.every(Number.isFinite)) return "齐横直折";
  const sag = xs
    .map((v, i) => v - xs[0] - ((xs.at(-1) - xs[0]) * i) / 8)
    .sort((u, v) => u - v);
  const band = intervals(rings, 1, y + h * 0.5).at(-1);
  const tolerance = band ? 0.01 * (band[1] - band[0]) : 1.2;
  if (Math.max(Math.abs(sag[1]), Math.abs(sag[7])) > tolerance)
    return "齐横弧折";
  return unhookedFold(rings, [x, y, w, h]) ? "类似横折" : "齐横直折";
}

// Fit the middle of the shaft, away from both serifs and component seams.
function shaftAngle(rings, [, bottom, , height], start = 0.2, span = 0.6) {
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

// Integrate the covariance over segments so resampling a straight edge
// cannot rotate a horizontal stroke into another class.
function longAxisAngle(rings) {
  let total = 0,
    mx = 0,
    my = 0,
    xx = 0,
    yy = 0,
    xy = 0;
  const [ox, oy] = rings[0][0];
  for (const r of rings) {
    let prev = r.at(-1);
    for (const p of r) {
      const dx = p[0] - prev[0],
        dy = p[1] - prev[1],
        w = Math.hypot(dx, dy);
      const x = prev[0] - ox + dx / 2,
        y = prev[1] - oy + dy / 2;
      total += w;
      mx += w * x;
      my += w * y;
      xx += w * (x * x + (dx * dx) / 12);
      yy += w * (y * y + (dy * dy) / 12);
      xy += w * (x * y + (dx * dy) / 12);
      prev = p;
    }
  }
  return (
    (Math.atan2(
      2 * (xy * total - mx * my),
      (xx - yy) * total - mx * mx + my * my,
    ) *
      90) /
    Math.PI
  );
}

const slantLimit = 2;
// 人工标记：按「字＋笔号」覆盖自动分类，值为 { 维度名: 值 }。
// Measure the two end faces against the central shaft, independently of
// neighbouring strokes and of the reference pool. A rising straight cut
// and a rounded return have distinct lower edges.
// The outer sloped cap and the shared return are separate edges.
// Follow either winding. Ink must be on opposite sides of the seam.
function insetCap(rings, size, neighbors) {
  const top = size[1] + size[3];
  return rings.some((r) =>
    r.some(([x, y], i) => {
      if (top - y > 0.1) return false;
      return [-1, 1].some((d) => {
        const next = (j) => r[(i + j * d + r.length * 3) % r.length];
        const [u, v] = next(1),
          [a, b] = next(2),
          [c, h] = next(3);
        const w = a - x;
        if (!(
          w > 0 &&
          u - x > 0.6 * w &&
          a - u > 0.04 * w &&
          y - v > 0.18 * w &&
          y - v < 0.65 * w &&
          v - b > 0.18 * w &&
          v - b < w &&
          b - h > 0.2 * w &&
          Math.abs(c - a) < 0.05 * w
        ))
          return false;
        return neighbors.some((n) =>
          [0.1, 0.5, 0.9].every((t) => {
            const p = u + (a - u) * t,
              q = v + (b - v) * t;
            return (
              inside([p + 0.3, q], n.rings) &&
              !inside([p - 0.3, q], n.rings) &&
              !inside([x + (u - x) * t, y + (v - y) * t + 0.3], n.rings)
            );
          }),
        );
      });
    }),
  );
}

function stemTraits(rings, size, angle, headNeighbors, head, tail, banks) {
  const [, y, , h] = size,
    axis = arm(rings, size, 1, true, 0.35, 0.65);
  const mid = axis[Math.floor(axis.length / 2)];
  if (!mid) return [null, "无", yn(head.covered)];
  const slope = Math.tan((angle * Math.PI) / 180);
  // Straight shafts often have no intermediate vertices.
  const central = rings.map((r) =>
    r.map(([x, v]) => [x - mid[0] - (v - mid[1]) * slope, v]),
  );
  const widthAt = (t) => {
    const hits = [];
    for (const r of central) {
      let a = r.at(-1);
      for (const b of r) {
        if (a[1] > t !== b[1] > t)
          hits.push(a[0] + ((t - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
        a = b;
      }
    }
    return Math.max(...hits) - Math.min(...hits);
  };
  const w = widthAt(mid[1]);
  // A changing shaft needs the rail nearest the cap, not the central width.
  const first = banks.sort((a, b) => b.hi - a.hi)[0];
  const headSerif = verticalHead(
    rings,
    size,
    first
      ? {
          x: first.upper[1],
          level: first.hi,
          slope: 0,
        }
      : {
          x: mid[0] + w / 2,
          level: mid[1],
          slope,
        },
  );
  // Independent stems also have a full shaft for comparing end widths.
  // At a covered seam, narrowing alone cannot distinguish a diagonal cut.
  const checkFoot = Math.abs(angle) < slantLimit && tail.covered;
  const rounded =
    widthAt(y + 2) < w * 0.83 &&
    widthAt(y + Math.min(27, h * 0.22)) > w * 0.9 &&
    widthAt(y + 8) < w * 0.96 &&
    (!checkFoot || roundedVerticalTail(central, size));
  // A falling stroke can hide the projection completely. Look for a
  // straight inset seam returning to the right edge inside the diagonal.
  const inset =
    headSerif?.serif === "无" &&
    headNeighbors.some(
      (n) =>
        n.name === "撇" &&
        rings.some((ring) =>
          ring.some((a, i) => {
            let b = ring[(i + 1) % ring.length];
            if (b[1] > a[1]) [a, b] = [b, a];
            const offset = ([u, v]) =>
              u - headSerif.right - (v - headSerif.top) * headSerif.slope;
            const drop = a[1] - b[1],
              depth = headSerif.top - a[1];
            return (
              depth > 8 &&
              depth < 50 &&
              drop > 15 &&
              drop < 90 &&
              offset(a) < -2 &&
              offset(a) > -w * 0.4 &&
              Math.abs(offset(b)) < 1 &&
              [0.25, 0.5, 0.75].every((t) =>
                [-1, 1].every((d) =>
                  inside(
                    [a[0] + (b[0] - a[0]) * t + d, a[1] - drop * t],
                    n.rings,
                  ),
                ),
              )
            );
          }),
        ),
    );
  if (inset) headSerif.serif = "直";
  const covered =
    inset ||
    head.covered ||
    verticalHeadSeam(rings, headSerif, headNeighbors, inside) ||
    capContact(
      rings,
      headNeighbors,
      mid[0] + (y + h - mid[1]) * slope,
      w,
      inside,
    );
  return [headSerif, yn(rounded), yn(covered)];
}

// Classify only the terminal arm. Contact still uses the original end
// and neighbors, so identifying a serif cannot change either coverage flag.
function tailHasSerif(name, form, rings, size, tail) {
  if (name === "横折" || (name === "横折钩" && form === "类似横折"))
    return roundedVerticalTail(rings, size);
  let kind = name;
  if (["竖折", "撇折", "横折折"].includes(name)) {
    const bar = outgoingBar(name, rings, size);
    if (!bar) return false;
    kind = bar.rise >= riseLimit ? "提" : "横";
    if (kind === "横") tail = end(bar.line, rings, []);
  }
  if (kind === "横") return form !== "类似提" && tail.flared;
  if (kind === "提") return false;
  return !/[钩撇提点]$/.test(name) && tail.ratio > 1.3 && tail.extra > 10;
}

// Horizontal sections are taken on the descending leg, away from the turn.
function section(rings, [x, y, , h], f) {
  const [l, r] = intervals(rings, 1, y + h * f)[0] ?? [x, x];
  return { left: l - x, right: r - x, width: r - l };
}

function similarFold(rings, size, fold) {
  if (!fold || fold.sag > 0.02) return false;
  const stem = section(rings, size, 0.45);
  const end = section(rings, size, 0.16);
  return stem.width > 0 && Math.abs(end.width / stem.width - 1) < 0.1;
}

function fallingEntry(rings, size) {
  const shoulder = section(rings, size, 0.95);
  const stem = section(rings, size, 0.85);
  if (stem.width && shoulder.width > 2 * stem.width) {
    if (stem.left > shoulder.right && stem.left > size[2] * 0.2) return "bent";
    if (shoulder.left < stem.left && shoulder.right > stem.right)
      return "serif";
  }
}

function raisedExit(rings, size) {
  // A rising terminal departs from a pointed lower corner, while the
  // rounded bend still spans the base at the lowest section.
  const base = section(rings, size, 0.06);
  return base.width > 0 && base.right < size[2] * 0.45;
}

// Two parallel entries with a shared top and a compressed bend.
function narrowPair(pie, bend) {
  if (pie?.name !== "撇" || bend?.name !== "竖弯") return false;
  const [x, y, w, h] = pie.size,
    [u, v, width, height] = bend.size;
  return (
    width < height / 3 &&
    w < h * 0.3 &&
    width < 2.6 * section(bend.rings, bend.size, 0.85).width &&
    Math.abs(y + h - v - height) < height * 0.03 &&
    x + w <= u &&
    u - x - w < width
  );
}

// Each of the three positions can be the current stroke. Stay within the
// contiguous run, so an unrelated 撇点 elsewhere keeps its own form.
function pieDianForm(seq, i) {
  const same = (j) => seq[j]?.[0] === "撇点";
  const triple =
    (same(i - 2) && same(i - 1)) ||
    (same(i - 1) && same(i + 1)) ||
    (same(i + 1) && same(i + 2));
  return triple ? "连三撇点" : "常规撇点";
}

// Compare the left edge of the entry with the left corner of the return.
// Keep the descending tail out of both measurements. In the round 7 sample
// the two offset ranges were [-.096, .119] and [.429, .566].
function doubleFoldPieForm(rings, [, bottom, width, height]) {
  if (!(width > 0 && height > 0)) return null;
  let start = Infinity,
    corner = Infinity;
  for (const ring of rings)
    for (const [x, y] of ring) {
      const depth = (bottom + height - y) / height;
      if (depth < 0.21) start = Math.min(start, x);
      else if (depth < 0.59) corner = Math.min(corner, x);
    }
  if (!Number.isFinite(start + corner)) return null;
  return (corner - start) / width < 0.27 ? "廴型横折折撇" : "及型横折折撇";
}

export function makeAnalyzer(_glyphs, paths, dims) {
  return function analyze(_k, g, field) {
    const shapes = g[field].map((id, i) => ({
      rings: pathToRings(paths[id]),
      size: dims[id],
      name: g.seq[i][0],
    }));
    return shapes.map(({ rings, size }, i) => {
      const n = g.seq[i][0],
        id = g[field][i],
        path = paths[id];
      const neighbors = shapes.filter((_, j) => i !== j);
      const [base] = classify("", { seq: [[n, "", 0]] }, 0, path, size);
      const stem = base === "竖身提";
      // An unresolved stroke keeps its slot, but supplies no class or donor.
      if (g.flatEnds) g.flatEnds[i] = [false, false];
      if (n === "提" && !base) return null;
      const [a, b] = strokeEnds(n, rings, size, stem);
      // The left stem of a frame and its following turn share an exposed
      // corner. Only a third stroke can obscure the head at that joint.
      const turn = shapes[i + 1];
      const paired =
        n === "竖" &&
        turn?.name.startsWith("横折") &&
        Math.abs(turn.size[0] - size[0] - size[2]) < size[2] * 0.6 &&
        Math.abs(turn.size[1] + turn.size[3] - size[1] - size[3]) < size[2];
      const headNeighbors = paired
        ? neighbors.filter((o) => o !== shapes[i + 1])
        : neighbors;
      const head = end(a, rings, headNeighbors),
        tail = end(b, rings, neighbors);
      let flushHead =
        (n.startsWith("竖") ||
          ["撇", "平撇", "撇折", "撇点", "弯钩"].includes(n)) &&
        flushHorizontalHead(rings, headNeighbors, inside);
      const flatLeft =
        n.startsWith("横") && flushBodyEnd(rings, headNeighbors, 0, -1, a[0]);
      const flatEnd = ["竖", "横折", "撇", "平撇", "横撇", "点"].includes(n)
        ? flushBodyEnd(rings, neighbors, 1, -1, b[0])
        : ["横", "竖折", "撇折", "横折折"].includes(n) &&
          flushBodyEnd(rings, neighbors, 0, 1, b[0]);
      // Only the serif is constrained. Coverage remains independently measurable.
      const finish = (dims) => {
        const flatStart = flatLeft || flushHead;
        if (flatStart) dims[1] = "无";
        if (flatEnd) dims[2] = "无";
        if (g.flatEnds) g.flatEnds[i] = [!!flatStart, !!flatEnd];
        return dims;
      };
      const recordHead = (measurement) => {
        // A horizontal contact can leave the curved underside of a cap
        // entirely exposed (卡). The small straight bevel of 腺 is a seam.
        if (measurement?.serif === "弧") flushHead = false;
        if (flushHead) measurement = { over: 0, serif: "无" };
        (g[field + "HeadKind"] ??= {})[i] = measurement?.serif ?? null;
        (g[field + "HeadOver"] ??= {})[i] = measurement
          ? Number(measurement.over.toFixed(3))
          : null;
        return measurement?.serif ?? "无";
      };
      if (n === "竖") {
        if (flushStem(rings, neighbors)) {
          (g[field + "Angles"] ??= {})[i] = 0;
          recordHead({ over: 0, serif: "无" });
          return finish(["垂竖", "无", "无", "无", "无"]);
        }
        const angle = shaftAngle(rings, size);
        if (Math.abs(angle) >= slantLimit) {
          head.covered =
            flatSeat(rings, neighbors, true, inside) ?? head.covered;
          tail.covered =
            flatSeat(rings, neighbors, false, inside) ?? tail.covered;
        }
        (g[field + "Angles"] ??= {})[i] = Number(angle.toFixed(2));
        const banks = [];
        const variable = variableStem(rings, neighbors, banks);
        let [cap, foot, covered] = stemTraits(
          rings,
          size,
          angle,
          headNeighbors,
          head,
          tail,
          banks,
        );
        if (
          !flushHead &&
          cap?.serif === "无" &&
          insetCap(rings, size, neighbors)
        ) {
          cap.serif = "直";
          covered = "有";
        }
        return finish([
          Math.abs(angle) >= slantLimit
            ? "倾竖"
            : variable
              ? "变宽垂竖"
              : "垂竖",
          recordHead(cap),
          foot,
          flushHead ? "无" : covered,
          yn(tail.covered),
        ]);
      }
      let fold;
      if (["竖折", "横折", "横撇", "竖提", "竖折折钩"].includes(n)) {
        fold = foldGeometry(rings, size, n);
        if (!fold) return null;
      }
      const [, bottom, width, height] = size;
      // A Song-style foot terminates in a long shelf to the right of
      // the low point. A rounded dot has no such extension.
      const isNa = n === "捺" || n === "平捺" || n === "平点";
      const entry = n === "捺" && fallingEntry(rings, size);
      const foot = isNa && hasFoot(rings, size);
      let form;
      // 横折弯钩分横折倾弯钩（下行段倾斜 18° 以上）与横折垂弯钩。
      if (n === "横折弯钩") {
        const stem = section(rings, size, 0.6);
        const knee = section(rings, size, 0.3);
        const base = section(rings, size, 0.06);
        if (shaftAngle(rings, size, 0.4, 0.36) >= 18) form = "横折倾弯钩";
        else if (
          stem.width &&
          knee.width &&
          knee.left - stem.left > stem.width * 0.2
        )
          form = "类似横斜钩";
        else if (base.width && base.right < stem.right) form = "类似横折提";
        else form = "横折垂弯钩";
      } else if (n === "横折钩") form = foldForm(rings, size);
      else if (n === "竖钩")
        form =
          section(rings, size, 0.5).left < width * 0.1 ? "类似竖" : "常规竖钩";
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
        form = narrowPair(shapes[i], shapes[i + 1])
          ? "左酉撇"
          : pieForm(rings, size);
      } else if (n === "捺") {
        form = !foot ? "类似点" : entry === "bent" ? "入捺" : "常规捺";
      } else if (n === "平捺") {
        // 平捺分走之平捺与常规平捺：辶、之一类带 ∧ 头的，外框高约为笔身厚的 2–3.5 倍。
        const r = peakRatio(rings, size);
        form = r >= 2 && r <= 3.55 ? "走之平捺" : "常规平捺";
      } else if (n === "横折") {
        form =
          fold.sag < 0.06 && Math.abs(fold.slant) >= 2.5 ? "横倾折" : "横垂折";
      } else if (n === "横撇") {
        form = similarFold(rings, size, fold)
          ? "类似横折"
          : fold.sag >= 0.025
            ? "横弧撇"
            : "横直撇";
      } else if (n === "横折折折钩") {
        // The first descending leg sweeps back to the left edge in 杨折.
        form = section(rings, size, 0.73).left < width * 0.4 ? "杨折" : "乃折";
      } else if (n === "竖折") {
        form =
          fold.rise >= riseLimit
            ? "类似竖提"
            : fold.slant >= slantVerticalLimit ||
                fold.slant <= -obliqueVerticalLimit
              ? "倾竖折"
              : "垂竖折";
      } else if (n === "竖折折钩")
        form =
          Math.abs(fold.slant) >= slantVerticalLimit
            ? "倾竖折弯钩"
            : "垂竖折弯钩";
      else if (n === "横折提") form = "常规横折提";
      // 平撇只有宽展型算常规平撇，其余（均衡、纵长）合并为类似撇。
      else if (n === "平撇") form = base === "宽展型" ? "常规平撇" : "类似撇";
      else if (n === "横撇弯钩") form = "常规横撇弯钩";
      else if (n === "竖折撇") form = "常规竖折撇";
      else if (n === "横折折") form = "常规横折折";
      else if (n === "点") form = isLeftDot(rings, size) ? "左点" : "常规点";
      else if (n === "弯钩") form = "常规弯钩";
      else if (n === "横钩") form = "常规横钩";
      else if (n === "斜钩") form = "常规斜钩";
      else if (n === "横斜钩") form = "常规横斜钩";
      else if (n === "撇点") form = pieDianForm(g.seq, i);
      else if (n === "横折折撇") {
        form = doubleFoldPieForm(rings, size);
        if (!form) return null;
      } else if (n === "撇折") form = "常规撇折";
      else if (n === "竖提") {
        // 竖提分垂竖提与倾竖提：竖段偏离竖直 2.5° 以上的是斜（瓦一类）。
        form = fold.slant >= slantVerticalLimit ? "倾竖提" : "垂竖提";
      } else if (n === "平点") {
        form = horizontalRectangle(rings, size)
          ? "类似横"
          : foot
            ? "类似捺"
            : "类似点";
      } else if (n === "竖弯钩")
        form = raisedExit(rings, size) ? "类似竖提" : "常规竖弯钩";
      else if (n === "提" && base === "竖身提")
        form = "点水提"; // geometry 里的结构类名沿用，图谱改名
      else if (n === "提" && base === "横向提") form = "齐提";
      else if (n === "竖弯")
        form = narrowPair(shapes[i - 1], shapes[i]) ? "左酉竖弯" : "常规竖弯";
      else form = base;
      const cap = n.startsWith("竖") ? verticalHead(rings, size) : null;
      if (cap) {
        const flat = flatSeat(rings, headNeighbors, true, inside);
        head.covered =
          flat ??
          (head.covered || verticalHeadSeam(rings, cap, headNeighbors, inside));
      }
      // A short horizontal arm can end before the width probe reaches
      // the shaft. Its straight vertical entry is not the fold peak.
      const plainFold =
        n === "横折" &&
        rings.some((ring) =>
          ring.some(([x, y], j) => {
            const [u, v] = ring[(j + 1) % ring.length];
            return (
              Math.max(x, u) <= size[0] + 0.5 &&
              Math.abs(y - v) >= 16 &&
              Math.abs(y - v) <= 45 &&
              Math.min(y, v) > bottom + height * 0.5
            );
          }),
        );
      const headSerif =
        entry === "serif"
          ? "有"
          : n.startsWith("竖")
            ? recordHead(cap)
            : yn(
                !plainFold &&
                  !["点", "平点", "捺", "平捺"].includes(n) &&
                  head.ratio > 1.16 &&
                  head.extra > 7,
              );
      const tailSerif = tailHasSerif(n, form, rings, size, tail);
      if (n === "提" && !stem && terminalSeam(rings, neighbors, inside))
        tail.covered = true;
      if (n === "横折" && flatSeat(rings, neighbors, false, inside) !== null)
        tail.covered = true;
      if (n === "撇" || n === "横撇")
        tail.covered =
          fallingTailCoverage(rings, neighbors, inside) ?? tail.covered;
      if (n === "撇折")
        tail.covered = foldedTailCoverage(rings, neighbors, inside);
      if (n === "横" && form === "齐横") {
        const cuts = horizontalEndCuts(
          rings,
          neighbors,
          inside,
          tailSerif && !flatEnd,
        );
        head.covered ||= cuts.head;
        tail.covered ||= cuts.tail;
      }
      const dims = [
        form,
        headSerif,
        yn(tailSerif),
        yn(head.covered),
        yn(tail.covered),
      ];
      if (
        n === "横" &&
        form === "类似提" &&
        dims[1] === "无" &&
        risingBarHeadSerif(rings)
      )
        dims[1] = "有";
      // Hook is a tail decoration by definition. Final acceptance still
      // checks the hook contour.
      // 页、首的短撇两端平接，鸟的短撇仅尾部平接。水平截面不随撇身倾角旋转。
      if (n === "撇") {
        const top = horizontalFace(rings, bottom + height, 16);
        const baseFlat = horizontalFace(rings, bottom, 16);
        if (!top && form === "长撇" && insetCap(rings, size, neighbors))
          dims[1] = dims[3] = "有";
        if (top) dims[1] = "无";
        if (top && baseFlat) {
          dims[1] = dims[3] = "无";
        }
        // 水平收笔同样适用于长撇。斜切和竖切仍需检查邻笔。
        if (baseFlat) dims[4] = "无";
        // 舟、鸟的右上角有一小段近水平的回收边，即使整笔很短也保留顿头。
        if (
          !top &&
          form === "短撇" &&
          rings.some((ring) =>
            ring.some(([x, y], j) => {
              const [u, v] = ring[(j + 1) % ring.length];
              return (
                Math.min(y, v) >= bottom + height * 0.6 &&
                Math.min(x, u) > size[0] + width * 0.48 &&
                Math.abs(u - x) >= 2 &&
                Math.abs(v - y) < Math.abs(u - x) * 0.25
              );
            }),
          )
        )
          dims[1] = "有";
      }
      // A cut across the very top of 撇折 can leave its returning serif
      // visible below the cut. Require a sloped face and a curved return.
      if (
        n === "撇折" &&
        dims[1] === "无" &&
        rings.some((ring) =>
          ring.some(([x, y], j) => {
            const [u, v] = ring[(j + 1) % ring.length];
            if (
              Math.abs(u - x) < 55 ||
              Math.min(y, v) < bottom + 0.74 * height ||
              (v - y) / (u - x) > -0.2 ||
              (v - y) / (u - x) < -0.7
            )
              return false;
            const tip = Math.max(x, u),
              level = Math.min(y, v);
            const length = Math.abs(u - x);
            const edge = ring.filter(
              ([a, b]) =>
                a < tip &&
                a > tip - 0.6 * length &&
                b < level &&
                b > level - 0.3 * length,
            );
            // Require a return with measurable sag, independent of point density.
            const end = edge.reduce(
              (e, p) => (!e || p[0] < e[0] ? p : e),
              null,
            );
            if (!end || tip - end[0] < 0.25 * length) return false;
            return edge.some(
              ([a, b]) =>
                level + ((end[1] - level) * (tip - a)) / (tip - end[0]) - b >
                0.025 * length,
            );
          }),
        )
      )
        dims[1] = "有";
      if (
        n === "撇折" &&
        dims[1] === "有" &&
        clippedFoldHead(rings, headNeighbors, bottom + height)
      )
        dims[3] = "有";
      if (n.endsWith("钩") && form !== "类似横折")
        dims[2] = yn(form !== "类似横折提");
      // 平捺下缘向右上回收的捺脚也是衬线，即使收笔不比笔身宽。
      if (isNa) dims[2] = yn(foot);
      if (n === "横折钩" && hookedBarContact(rings, neighbors, size, inside))
        dims[3] = "有";
      if (
        n === "竖弯钩" &&
        form === "常规竖弯钩" &&
        rings.some((ring) =>
          ring.some(([x, y], j) => {
            const [u, v] = ring.at(j - 1);
            return (
              Math.min(x, u) >= size[0] + width - 0.05 &&
              Math.abs(y - v) > 20 &&
              Math.max(y, v) < bottom + 0.25 * height
            );
          }),
        )
      )
        dims[2] = "无";
      if (n === "提" && stem) {
        const base = rings.flat().filter(([, y]) => y < bottom + 0.23 * height);
        dims[1] = yn(
          Math.max(...base.map((p) => p[0])) -
            Math.min(...base.map((p) => p[0])) >
            42,
        );
      }
      // A falling stroke can still be clipped laterally by a second stroke.
      if (flushHead) {
        dims[1] = "无";
        if (n.startsWith("竖")) dims[3] = "无";
      }
      if (n === "撇" && dims[1] === "有") dims[1] = pieHeadKind(rings, size);
      return finish(dims);
    });
  };
}
