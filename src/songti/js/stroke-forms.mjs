// 候选侧的笔形分类。只读取本笔边界、笔名和相邻笔画的实际几何。
import {
  intervals,
  foldGeometry,
  isLeftDot,
  hasFoot,
  roundedVerticalTail,
  horizontalRectangle,
} from "./stroke-landmarks.mjs";

const flatLimit = 8;
const obliqueLimit = 8;
const slantVerticalLimit = 2.5,
  obliqueVerticalLimit = 40;
export const riseLimit = 10;

// 右侧笔身的峰值厚度与整体高度之比。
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
  const prof = [];
  for (let f = 0; f <= 1.0001; f += 0.02) {
    const v = edge(0, x + f * w);
    if (Number.isFinite(v) && v >= y + 0.85 * h) prof.push(v);
  }
  const peak = prof.indexOf(Math.max(...prof));
  const rise = prof.slice(1, peak + 1).map((v, i) => v - prof[i]);
  if (rise.length >= 3) {
    rise.sort((u, v) => u - v);
    if (rise[Math.floor(rise.length / 2)] > 0.008 * h) return "倾横折";
  }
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
  const base = section(rings, size, 0.06);
  return base.width > 0 && base.right < size[2] * 0.45;
}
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

// Height, baseline and gap describe a horizontal row. Stroke order need
// not be contiguous, and a repeated name alone is never sufficient.
function adjacentSweeps(a, b) {
  const [x, y, w, h] = a.size;
  const [u, v, r, s] = b.size;
  const dx = Math.abs(x + w / 2 - u - r / 2);
  return (
    Math.min(w, r) >= 0.5 * Math.max(w, r) &&
    Math.min(h, s) >= (2 * Math.max(h, s)) / 3 &&
    Math.abs(y + h / 2 - v - s / 2) <= 0.2 * Math.max(h, s) &&
    dx >= 0.5 * Math.min(w, r) &&
    dx <= (w + r) / 2 + Math.max(w, r)
  );
}

function pieDianForm(shapes, i) {
  const selected = shapes[i];
  const sweeps = shapes.filter((part) => part.name === "撇点");
  const center = ({ size: [x, , width] }) => x + width / 2;
  for (const middle of sweeps) {
    if (middle !== selected && !adjacentSweeps(selected, middle)) continue;
    const peers = sweeps.filter((other) => adjacentSweeps(middle, other));
    if (
      peers.some((p) => center(p) < center(middle)) &&
      peers.some((p) => center(p) > center(middle))
    )
      return "连三撇点";
  }
  return "常规撇点";
}

// Compare the entry with the left corner of the return, away from the tail.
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

export function describeForm(shapes, i, base) {
  const { name: n, rings, size } = shapes[i];
  let fold;
  if (["竖折", "横折", "横撇", "竖提", "竖折折钩"].includes(n)) {
    fold = foldGeometry(rings, size, n);
    if (!fold) return null;
  }
  const width = size[2];
  const isNa = n === "捺" || n === "平捺" || n === "平点";
  const entry = n === "捺" && fallingEntry(rings, size);
  const foot = isNa && hasFoot(rings, size);
  let form;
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
    form = section(rings, size, 0.5).left < width * 0.1 ? "类似竖" : "常规竖钩";
  else if (n === "提" && base === "常规提") {
    const angle = longAxisAngle(rings);

    form = Math.abs(angle) < flatLimit ? "齐提" : "常规提";
  } else if (n === "横") {
    const angle = longAxisAngle(rings);

    form =
      base === "类似提" ? "类似提" : angle >= obliqueLimit ? "倾横" : "齐横";
  } else if (n === "撇") {
    form = narrowPair(shapes[i], shapes[i + 1])
      ? "左酉撇"
      : pieForm(rings, size);
  } else if (n === "捺") {
    form = !foot ? "类似点" : entry === "bent" ? "入捺" : "常规捺";
  } else if (n === "平捺") {
    const r = peakRatio(rings, size);
    form = r >= 2 && r <= 3.55 ? "走之平捺" : "常规平捺";
  } else if (n === "横折") {
    form = fold.sag < 0.06 && Math.abs(fold.slant) >= 2.5 ? "横倾折" : "横垂折";
  } else if (n === "横撇") {
    form = similarFold(rings, size, fold)
      ? "类似横折"
      : fold.sag >= 0.025
        ? "横弧撇"
        : "横直撇";
  } else if (n === "横折折折钩") {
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
      Math.abs(fold.slant) >= slantVerticalLimit ? "倾竖折弯钩" : "垂竖折弯钩";
  else if (n === "横折提") form = "常规横折提";
  else if (n === "平撇") form = base === "宽展型" ? "常规平撇" : "类似撇";
  else if (n === "横撇弯钩") form = "常规横撇弯钩";
  else if (n === "竖折撇") form = "常规竖折撇";
  else if (n === "横折折") form = "常规横折折";
  else if (n === "点") form = isLeftDot(rings, size) ? "左点" : "常规点";
  else if (n === "弯钩") form = "常规弯钩";
  else if (n === "横钩") form = "常规横钩";
  else if (n === "斜钩") form = "常规斜钩";
  else if (n === "横斜钩") form = "常规横斜钩";
  else if (n === "撇点") form = pieDianForm(shapes, i);
  else if (n === "横折折撇") {
    form = doubleFoldPieForm(rings, size);
    if (!form) return null;
  } else if (n === "撇折") form = "常规撇折";
  else if (n === "竖提") {
    form = fold.slant >= slantVerticalLimit ? "倾竖提" : "垂竖提";
  } else if (n === "平点") {
    form = horizontalRectangle(rings, size)
      ? "类似横"
      : foot
        ? "类似捺"
        : "类似点";
  } else if (n === "竖弯钩")
    form = raisedExit(rings, size) ? "类似竖提" : "常规竖弯钩";
  else if (n === "提" && base === "竖身提") form = "点水提";
  else if (n === "提" && base === "横向提") form = "齐提";
  else if (n === "竖弯")
    form = narrowPair(shapes[i - 1], shapes[i]) ? "左酉竖弯" : "常规竖弯";
  else form = base;
  return { form, entry, isNa, foot };
}
