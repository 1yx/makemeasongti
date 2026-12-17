// All coordinates are in the font plane (positive y points up). Intersect
// individual filled intervals so a folded stroke cannot span a blank gap.
function intervals(rings, axis, level) {
  const cuts = [],
    other = 1 - axis;
  for (const ring of rings) {
    let a = ring.at(-1);
    for (const b of ring) {
      if (a[axis] > level !== b[axis] > level)
        cuts.push(
          a[other] +
            ((b[other] - a[other]) * (level - a[axis])) / (b[axis] - a[axis]),
        );
      a = b;
    }
  }
  cuts.sort((a, b) => a - b);
  const result = [];
  for (let i = 1; i < cuts.length; i += 2)
    if (cuts[i] - cuts[i - 1] > 0.01) result.push([cuts[i - 1], cuts[i]]);
  return result;
}
const mean = ([a, b]) => (a + b) / 2;
const degrees = (x, y) => (Math.atan2(x, y) * 180) / Math.PI;
const range = (lo, hi, n) =>
  Array.from({ length: n }, (_, i) => lo + ((hi - lo) * i) / (n - 1));

export function arm(rings, [x, y, w, h], axis, first, lo, hi) {
  const points = [];
  for (const f of range(lo, hi, 11)) {
    const level = axis ? y + h * f : x + w * f;
    const band = intervals(rings, axis, level).at(first ? 0 : -1);
    if (band) points.push(axis ? [mean(band), level] : [level, mean(band)]);
  }
  return points;
}

export function foldGeometry(rings, size, name) {
  const down = name === "横折" || name === "横撇";
  const leading = name === "竖折折钩";
  const [, , , h] = size;
  // Skip shoulder, baseline and serif. For double turns use just the first leg.
  const points = arm(
    rings,
    size,
    1,
    !down,
    leading ? 0.92 : down ? Math.max(0.44, Math.min(0.74, 1 - 90 / h)) : 0.79,
    leading ? 0.76 : down ? 0.17 : 0.38,
  );
  if (points.length < 4) return null;
  const [x, y] = points[0],
    [u, v] = points.at(-1);
  if (y - v < 5) return null;
  const chord = Math.hypot(u - x, v - y);
  const sag =
    Math.max(
      ...points.map(([a, b]) =>
        Math.abs((a - x) * (v - y) - (b - y) * (u - x)),
      ),
    ) /
    (chord * chord);
  const bar = arm(rings, size, 0, true, 0.42, 0.69);
  const angles = [];
  for (let i = 0; i < points.length; i++)
    for (let j = i + 3; j < points.length; j++) {
      const [a, b] = points[i],
        [c, d] = points[j];
      angles.push(degrees(a - c, b - d));
    }
  angles.sort((a, b) => a - b);
  const rise =
    bar.length < 2
      ? 0
      : degrees(bar.at(-1)[1] - bar[0][1], bar.at(-1)[0] - bar[0][0]);
  return { slant: angles[Math.floor(angles.length / 2)], sag, rise };
}

// End faces for a single arm. Working in the arm's own coordinates lets us
// locate the terminal face even when the outermost vertex is a serif.
function face(rings, ux, uy, first, lowSide) {
  const scale = Math.hypot(ux, uy);
  const dx = ux / scale,
    dy = uy / scale;
  const local = rings.map((r) =>
    r.map(([x, y]) => [x * dx + y * dy, y * dx - x * dy]),
  );
  const us = local.flat().map((p) => p[0]),
    lo = Math.min(...us),
    hi = Math.max(...us);
  const sign = first ? 1 : -1,
    edge = first ? lo : hi;
  const point = (s, t) => [dx * s - dy * t, dy * s + dx * t];
  const depth = Math.min(hi - lo, 200);
  const samples = [];
  for (const f of [0.07, 0.14, 0.25, 0.36, 0.46]) {
    const s = edge + sign * depth * f;
    const band = intervals(local, 0, s).at(lowSide ? 0 : -1);
    if (band) samples.push([s, mean(band)]);
  }
  if (samples.length < 2) {
    const nearest = local
      .flat()
      .reduce((a, b) =>
        Math.abs(a[0] - edge) < Math.abs(b[0] - edge) ? a : b,
      );
    return [point(...nearest), point(edge + sign, nearest[1])];
  }
  const [a, b] = samples.at(-3) ?? samples[0],
    [c, d] = samples.at(-1);
  const t = b + ((edge - a) * (d - b)) / (c - a);
  // Project the shaft back to the nearest cap rather than measuring
  // the end from the highest vertex of a decoration.
  const slope = (d - b) / (c - a);
  const projected = local.map((r) =>
    r.map(([u, v]) => [u, v - slope * (u - edge)]),
  );
  const section = intervals(projected, 1, t).find(([u, v]) => u <= c && c <= v);
  const start = section ? section[first ? 0 : 1] : edge;
  return [point(start, t + slope * (start - edge)), point(c, d)];
}

export function strokeEnds(name, rings, size) {
  const [x, y, w, h] = size;
  const horizontal = () => {
    if (["横撇", "横折折撇", "横撇弯钩"].includes(name) && h > 150) {
      const pts = rings
        .flat()
        .filter((p) => p[1] > y + h - Math.min(110, h * 0.4));
      const left = Math.min(...pts.map((p) => p[0]));
      const bar = arm(rings, [left, y, x + w - left, h], 0, false, 0.13, 0.29);
      if (bar.length > 1) {
        const [a, b] = bar[0],
          [c, d] = bar.at(-1);
        return [
          [left, b + ((d - b) * (left - a)) / (c - a)],
          [c, d],
        ];
      }
    }
    return face(rings, 1, 0, true, false);
  };
  const vertical = () => face(rings, 0, -1, true, true);
  const bottom = () => face(rings, 0, -1, false, false);
  const right = () => face(rings, 1, 0, false, true);
  const simple = (u, v) => [
    face(rings, u, v, true, false),
    face(rings, u, v, false, false),
  ];
  if (name === "横") {
    const bar = arm(rings, size, 0, true, 0.19, 0.53);
    if (bar.length >= 2) {
      const [a, b] = bar[0],
        [c, d] = bar.at(-1);
      const cap = (u) => [u, b + ((d - b) * (u - a)) / (c - a)];
      return [
        [cap(x), [c, d]],
        [cap(x + w), [a, b]],
      ];
    }
  }
  if (name === "提" && h <= w * 1.35) return [horizontal(), right()];
  if (name === "竖") return [vertical(), bottom()];
  if (name === "撇" || name === "平撇") return simple(-w, -h);
  if (["点", "平点", "捺", "平捺", "斜钩"].includes(name)) return simple(w, -h);
  if (name === "提") {
    const top = face(rings, 0, 1, false, true);
    return [horizontal(), top];
  }
  const head = name.startsWith("横")
    ? horizontal()
    : name.startsWith("撇")
      ? face(rings, 0, -1, true, false)
      : vertical();
  if (
    name === "横折" ||
    name === "横撇" ||
    name === "横折折撇" ||
    name === "竖折撇"
  )
    return [head, bottom()];
  if (name.endsWith("钩")) {
    // A leftward hook starts at the lowest band. Its tip is the left
    // extreme of that band, not the far left of the top horizontal.
    const points = rings
      .flat()
      .filter((p) => p[1] < y + Math.min(115, 0.28 * h));
    if (points.length && !name.includes("弯钩") && name !== "斜钩") {
      const tip = points.reduce((a, b) => (a[0] < b[0] ? a : b));
      return [head, [tip, [tip[0] + 60, tip[1] - 6]]];
    }
  }
  return [head, right()];
}

// The lower edge of a 捺 turns back under its projecting foot. The
// corresponding edge of a dot is convex throughout the terminal bulb.
export function hasFoot(rings, [x, y, w, h]) {
  const tip = rings.flat().reduce((a, b) => (a[0] > b[0] ? a : b));
  const rise = tip[1] - y;
  if (rise < 20 || rise > h * 0.56) return false;
  const reach = (f) =>
    x + w - (intervals(rings, 1, y + rise * f).at(-1)?.[1] ?? x + w);
  return reach(0.35) > 24 && reach(0.55) > 16;
}

// A sloping upper cut can be made from many short Bézier chords. Probe
// outside the actual cap at several lateral positions, not a single chord.
export function capContact(rings, neighbors, center, width, inside) {
  const samples = [];
  for (const u of [-0.34, -0.16, 0, 0.16, 0.34]) {
    const x = center + width * u,
      y = intervals(rings, 0, x).at(-1)?.[1];
    if (Number.isFinite(y)) samples.push([x, y]);
  }
  if (
    samples.length < 3 ||
    Math.abs(samples.at(-1)[1] - samples[0][1]) < width * 0.38
  )
    return false;
  return neighbors.some(
    (n) => samples.filter(([x, y]) => inside([x, y + 2], n.rings)).length >= 3,
  );
}

// Distinguish an actual overlap from a flat seat even on a sloping shaft.
// Return null for curved/irregular faces so the regular probes still apply.
export function flatSeat(rings, neighbors, top, inside) {
  const p = rings.flat(),
    ys = p.map((q) => q[1]);
  const edge = top ? Math.max(...ys) : Math.min(...ys),
    sign = top ? 1 : -1;
  const cap = p.filter((q) => Math.abs(q[1] - edge) < 0.2).map((q) => q[0]);
  const left = Math.min(...cap),
    right = Math.max(...cap);
  if (right - left < 30 || right - left > 110) return null;
  const xs = range(left + 3, right - 3, 5);
  const touching = (u, d) =>
    neighbors.some((n) => inside([u, edge + d * sign], n.rings));
  if (xs.some((u) => touching(u, -0.5))) return true;
  return xs.every((u) => touching(u, 0.5)) ? false : null;
}

// A narrow rising stroke can end in a short oblique seam. Probe the
// adjoining contour just outside several positions along the actual edge.
export function terminalSeam(rings, neighbors, inside) {
  const p = rings.flat(),
    right = Math.max(...p.map((q) => q[0]));
  for (const ring of rings) {
    let a = ring.at(-1);
    for (const b of ring) {
      const dx = b[0] - a[0],
        dy = b[1] - a[1];
      if (
        Math.min(a[0], b[0]) > right - 36 &&
        Math.abs(dy) > 9 &&
        Math.abs(dx) < Math.abs(dy) * 1.5
      ) {
        const hit = neighbors.some((n) =>
          [0.25, 0.5, 0.75].every((t) =>
            inside([a[0] + dx * t + 2, a[1] + dy * t], n.rings),
          ),
        );
        if (hit) return true;
      }
      a = b;
    }
  }
  return false;
}
