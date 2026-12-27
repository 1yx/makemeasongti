// All coordinates are in the font plane (positive y points up). Intersect
// individual filled intervals so a folded stroke cannot span a blank gap.
export function intervals(rings, axis, level) {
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
    // At 92% the probe can still hit the head serif of a tall stem.
    // Stay above the first elbow and below the shoulder.
    leading ? 0.85 : down ? Math.max(0.44, Math.min(0.74, 1 - 90 / h)) : 0.79,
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

// The lower run is the outgoing arm. For 横折折 it only starts at the
// second turn, so sample the right side instead of the entire first bar.
export function outgoingBar(name, rings, size) {
  const [left, , width] = size;
  const double = name === "横折折";
  const bar = arm(
    rings,
    size,
    0,
    true,
    double ? 0.69 : 0.43,
    double ? 0.84 : 0.64,
  );
  if (bar.length < 2) return null;
  const [x, y] = bar[0],
    [u, v] = bar.at(-1);
  if (u <= x) return null;
  const endX = left + width;
  const slope = (v - y) / (u - x);
  return {
    line: [
      [endX, y + (endX - x) * slope],
      [x, y],
    ],
    rise: degrees(v - y, u - x),
  };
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

// Infer the direction from the cut, independent of a transferred median.
export function isLeftDot(rings, size) {
  const center = (t) => {
    const spans = intervals(rings, 1, size[1] + t * size[3]);
    return spans.length === 1 ? mean(spans[0]) : NaN;
  };
  return center(0.8) - center(0.2) > 0.15 * size[2];
}

export function strokeEnds(name, rings, size, stem = size[3] > size[2] * 1.35) {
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
  if (name === "提" && !stem) return [horizontal(), right()];
  if (name === "竖") return [vertical(), bottom()];
  if (name === "撇" || name === "平撇") return simple(-w, -h);
  if (name === "点" && isLeftDot(rings, size)) return simple(-w, -h);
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

// A diagonal seam narrows the same way as a round foot. A true foot
// turns progressively upward along the right side of the lower edge.
// Use shaft-relative stations so subdivision of a straight cut has no effect.
function roundStemFoot(rings, width) {
  const xs = [0.28, 0.37, 0.44, 0.49].map((f) => f * width);
  const ys = xs.map((x) => intervals(rings, 0, x)[0]?.[0]);
  const angles = xs
    .slice(1)
    .map((x, i) => degrees(ys[i + 1] - ys[i], x - xs[i]));
  return angles[1] > angles[0] + 1 && angles[2] > angles[1] + 1;
}

// Require a continuous horizontal face on one ring. Tiny extra rings from
// boolean cuts can extend slightly below the actual face (鳢).
export function horizontalFace(rings, level, minWidth) {
  return rings.some((ring) => {
    const near = ([, y]) => Math.abs(y - level) <= 0.6;
    const start = ring.findIndex((p) => !near(p));
    if (start < 0) return false;
    let lo = Infinity,
      hi = -Infinity;
    for (let j = 1; j < ring.length; j++) {
      const p = ring[(start + j) % ring.length];
      if (!near(p)) {
        lo = Infinity;
        hi = -Infinity;
        continue;
      }
      lo = Math.min(lo, p[0]);
      hi = Math.max(hi, p[0]);
      if (hi - lo >= minWidth) return true;
    }
    return false;
  });
}

// Inspect the bottom of the descending arm, away from the shoulder.
// A straight seam (including a slanted one) has zero sag relative to its
// chord. A rounded foot bends progressively up towards the right.
export function roundedVerticalTail(rings, [, y, , h]) {
  if (horizontalFace(rings, y, 30)) return false;
  const band = intervals(rings, 1, y + Math.min(30, h * 0.35)).at(-1);
  if (!band) return false;
  const [left, right] = band;
  const w = right - left;
  if (w < 20 || w > 110) return false;
  const ys = [0.09, 0.29, 0.49, 0.69, 0.89].map(
    (f) => intervals(rings, 0, left + f * w)[0]?.[0],
  );
  if (!ys.every((v) => Number.isFinite(v) && v - y < 32)) return false;
  const rise = ys[4] - ys[0];
  // A partial cut may leave only a small arc at the right corner (萎).
  const centered = rings.map((r) => r.map(([x, v]) => [x - mean(band), v]));
  return (
    roundStemFoot(centered, w) ||
    (rise > 1 &&
      (ys[0] + ys[4]) / 2 - ys[2] > w * 0.025 &&
      ys[4] - ys[3] > ys[1] - ys[0] + 1)
  );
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

// A seam must put the two interiors on opposite sides throughout the cut.
// Probe both normals so winding, reflection and collinear subdivisions agree.
function sharedFace(a, b, rings, neighbors, inside) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    len = Math.hypot(dx, dy);
  if (len < 1) return false;
  const offset = Math.min(0.35, len / 20);
  return neighbors.some((n) =>
    [-1, 1].some((sign) =>
      [0.15, 0.35, 0.5, 0.65, 0.85].every((t) => {
        const x = a[0] + dx * t,
          y = a[1] + dy * t;
        const u = (sign * offset * dy) / len,
          v = (sign * offset * dx) / len;
        const p = [x + u, y - v],
          q = [x - u, y + v];
        return (
          inside(p, rings) &&
          !inside(p, n.rings) &&
          inside(q, n.rings) &&
          !inside(q, rings)
        );
      }),
    ),
  );
}

function faces(ring, index, sign) {
  const at = (j) => ring[(index + sign * j + ring.length * 2) % ring.length];
  const [x, y] = at(0);
  let j = 1;
  while (j < ring.length && Math.hypot(at(j)[0] - x, at(j)[1] - y) < 0.01) j++;
  const u = at(j)[0] - x,
    v = at(j)[1] - y;
  while (j + 1 < ring.length) {
    const dx = at(j + 1)[0] - x,
      dy = at(j + 1)[1] - y;
    if (
      Math.abs(dx * v - dy * u) > 0.01 * Math.hypot(u, v) ||
      dx * u + dy * v <= 0
    )
      break;
    j++;
  }
  return [at(-1), at(0), at(j), at(j + 1)];
}

const oblique = (a, b) =>
  Math.abs(a[0] - b[0]) > 0.01 && Math.abs(a[1] - b[1]) > 0.01;

// A steep taper can hide the flare in the head/shaft width ratio. From
// the bottom of the oblique entry, follow the rounded return until its
// tangent turns back onto the long lower rail. Use the cap as local scale.
export function risingBarHeadSerif(rings) {
  if (rings.length !== 1) return false;
  const ring = rings[0].filter(
    ([x, y], i, r) => x !== r.at(i - 1)[0] || y !== r.at(i - 1)[1],
  );
  if (ring.length < 6) return false;
  const left = Math.min(...ring.map((p) => p[0]));
  const low = Math.min(...ring.map((p) => p[1]));
  const i = ring.findIndex((p) => p[1] === low);
  for (const sign of [-1, 1]) {
    const [, [x, y], [u, v]] = faces(ring, i, sign);
    if (u !== left || u >= x || v <= y) continue;
    const cap = Math.hypot(x - u, y - v);
    const at = (j) => ring[(i - sign * j + ring.length) % ring.length];
    const slope = (j) =>
      Math.atan2(at(j)[1] - at(j - 1)[1], at(j)[0] - at(j - 1)[0]);
    for (let j = 1; j < ring.length - 1; j++) {
      const [a, b] = at(j);
      const span = Math.hypot(a - x, b - y);
      if (span > cap / 2 || a < at(j - 1)[0] || b < at(j - 1)[1]) break;
      const turn = slope(j + 1) - slope(j);
      if (turn > Math.PI / 12) break; // a corner, not a rounded return
      if (turn < -Math.PI / 12) {
        if (
          j >= 3 &&
          span > cap / 10 &&
          slope(j) - slope(1) > Math.PI / 12 &&
          slope(j + 1) >= 0 &&
          slope(j + 1) < Math.PI / 2
        )
          return true;
        break;
      }
    }
  }
  return false;
}

// Short shared cuts can miss the cross-sections used by the end probes.
// Follow the actual outline, without counting an ordinary flat butt joint.
export function horizontalEndCuts(rings, neighbors, inside, hasTailSerif) {
  const cuts = { head: false, tail: false };
  if (rings.length !== 1 || !neighbors.length) return cuts;
  const ring = rings[0].filter(
    ([x, y], i, r) => x !== r.at(i - 1)[0] || y !== r.at(i - 1)[1],
  );
  if (ring.length < 3) return cuts;
  const xs = ring.map((p) => p[0]);
  const left = Math.min(...xs),
    right = Math.max(...xs);
  for (const [i, x] of xs.entries()) {
    if (x !== left && !(hasTailSerif && x === right)) continue;
    for (const sign of [-1, 1]) {
      const [before, a, b, after] = faces(ring, i, sign);
      if (x === left) {
        // Only part of the head is clipped. Leave full-height cuts
        // (including near-vertical stems) to the normal end probes.
        if (
          before[0] > x &&
          (before[1] - a[1]) * (b[1] - a[1]) < 0 &&
          b[0] > x &&
          oblique(a, b) &&
          after[0] > b[0] &&
          Math.abs(after[1] - b[1]) < 0.01 &&
          sharedFace(a, b, rings, neighbors, inside)
        )
          cuts.head = true;
      } else {
        // A clipped tip still has both the descending flank and the
        // return below it. A vertical end spanning the body lacks these.
        if (
          b[0] === right &&
          before[0] < x &&
          after[0] < x &&
          before[1] > a[1] &&
          a[1] > b[1] &&
          b[1] > after[1] &&
          sharedFace(a, b, rings, neighbors, inside)
        )
          cuts.tail = true;
      }
    }
  }
  return cuts;
}

export function fallingTailCoverage(rings, neighbors, inside) {
  if (rings.length !== 1) return null;
  const ring = rings[0].filter(
    ([x, y], i, r) => x !== r.at(i - 1)[0] || y !== r.at(i - 1)[1],
  );
  if (!ring.length) return null;
  const low = Math.min(...ring.map((p) => p[1]));
  const index = ring.findIndex((p) => p[1] === low);
  for (const sign of [-1, 1]) {
    const [before, a, b, after] = faces(ring, index, sign);
    if (after[0] <= b[0] || before[0] <= a[0]) continue;
    if (sharedFace(a, b, rings, neighbors, inside)) return oblique(a, b);
  }
  return null;
}

// The outgoing limb runs rightward. Both rails must return to the left
// from the end face. This excludes contacts on either long side.
export function foldedTailCoverage(rings, neighbors, inside) {
  if (rings.length !== 1) return false;
  const ring = rings[0].filter(
    ([x, y], i, r) => x !== r.at(i - 1)[0] || y !== r.at(i - 1)[1],
  );
  const low = Math.min(...ring.map((p) => p[1]));
  const high = Math.max(...ring.map((p) => p[1]));
  return ring.some((_, i) => {
    return [-1, 1].some((sign) => {
      const [before, a, b, after] = faces(ring, i, sign);
      return (
        before[0] < a[0] &&
        after[0] < b[0] &&
        oblique(a, b) &&
        (a[1] + b[1]) / 2 < low + (high - low) * 0.6 &&
        sharedFace(a, b, rings, neighbors, inside)
      );
    });
  });
}

export function horizontalRectangle(rings, [x, y, w, h]) {
  if (rings.length !== 1 || h <= 0 || w < 3 * h) return false;
  const eps = 0.01,
    ring = rings[0];
  let area = 0,
    perimeter = 0;
  for (const [i, [a, b]] of ring.entries()) {
    const [c, d] = ring.at(i - 1);
    const rail =
      Math.abs(b - d) < eps &&
      Math.min(Math.abs(b - y), Math.abs(b - y - h)) < eps;
    const end =
      Math.abs(a - c) < eps &&
      Math.min(Math.abs(a - x), Math.abs(a - x - w)) < eps;
    if (!rail && !end) return false;
    area += a * d - b * c;
    perimeter += Math.hypot(c - a, d - b);
  }
  return (
    Math.abs(Math.abs(area) / 2 - w * h) <= eps * (w + h) &&
    Math.abs(perimeter - 2 * (w + h)) < 4 * eps
  );
}

// Probe the actual sloping entry between the two horizontal rails.
// A single touching corner, vertical face or isolated bevel is insufficient.
export function hookedBarContact(rings, neighbors, [x, y, w, h], inside) {
  return rings.some((ring) =>
    ring.some(([a, b], i) => {
      const [u, v] = ring.at(i - 1);
      const dx = u - a,
        dy = v - b;
      if (
        Math.max(a, u) > x + 0.45 * w ||
        Math.min(b, v) < y + 0.55 * h ||
        Math.abs(dy) < 16 ||
        Math.abs(dy) > 48 ||
        Math.abs(dx) < 0.05 ||
        Math.abs(dx) >= Math.abs(dy)
      )
        return false;
      return neighbors.some((n) =>
        [0.15, 0.5, 0.85].every((t) => {
          const px = a + dx * t,
            py = b + dy * t;
          return (
            inside([px + 1, py], rings) &&
            !inside([px - 1, py], rings) &&
            inside([px - 1, py], n.rings) &&
            !inside([px + 1, py], n.rings)
          );
        }),
      );
    }),
  );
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

// A 撇 has no fixed shaft direction. Follow the underside of the cap
// from its rightmost point up to the inward turn onto the shaft.
export function pieHeadKind(rings, [, bottom, , height]) {
  const top = bottom + height;
  const ring = rings.find((r) => r.some(([, y]) => y >= top - 0.01));
  if (!ring) return "直";
  const points = ring.filter(
    ([x, y], i) => x !== ring.at(i - 1)[0] || y !== ring.at(i - 1)[1],
  );
  const tip = points.reduce(
    (best, [x, y], i) =>
      y >= top - 0.55 * height && (best < 0 || x > points[best][0]) ? i : best,
    -1,
  );
  if (tip < 0) return "直";
  const [x, y] = points[tip];
  const at = (j) => points[(j + points.length) % points.length];
  const step = at(tip + 1)[1] < at(tip - 1)[1] ? 1 : -1;
  const edge = [];
  for (let j = 1; j < points.length; j++) {
    const [u, v] = at(tip + step * j);
    const dx = x - u,
      dy = y - v;
    if (dx < 0 || dy < -1 || dy > 0.4 * height) break;
    const span = Math.hypot(dx, dy);
    // Signed deviation from the chord. A straight bevel stays straight
    // regardless of length, tilt or subdivisions along the return.
    if (edge.some(([a, b]) => b * dx - a * dy > span * 0.6)) return "弧";
    const [a, b] = edge.at(-1) ?? [0, 0];
    const [w, z] = at(tip + step * (j + 1));
    if ((dx - a) * (v - z) - (dy - b) * (u - w) > 1e-6) break;
    edge.push([dx, dy]);
  }
  return "直";
}

// Measure the right-hand projection relative to the first descending edge.
// The hook, return stroke, and any following folds must stay out of the fit.
export function verticalHead(rings, [, bottom, , h], shaft) {
  const top = bottom + h;
  const simple = !!shaft;
  if (!shaft || Math.abs(shaft.slope) > 0.02) {
    // The leftmost interval follows the initial downstroke even when
    // a second vertical or a hook spans the same height.
    const samples = [];
    for (let depth = 42; depth <= Math.min(h * 0.78, 145); depth += 4) {
      const band = intervals(rings, 1, top - depth)[0];
      if (!band || band[1] - band[0] < 25 || band[1] - band[0] > 100) continue;
      samples.push([band[1], top - depth]);
    }
    const slopes = [];
    for (let j = 1; j < samples.length; j++) {
      const [x, v] = samples[j],
        [u, t] = samples[j - 1];
      const slope = (x - u) / (v - t);
      if (Math.abs(slope) < 0.6 && t - v <= 5) slopes.push(slope);
    }
    if (slopes.length < 3 && !shaft) return null;
    const median = (values) =>
      values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
    const slope = median(slopes);
    const x = median(samples.map(([u, v]) => u + (top - v) * slope));
    if (slopes.length >= 3) shaft = { x, level: top, slope };
  }
  const { x, level, slope } = shaft;
  const depth = simple ? h * 0.35 : Math.min(90, h * 0.35);
  let over = 0;
  for (const ring of rings)
    for (const [u, v] of ring) {
      if (v <= top - depth) continue;
      const offset = u - x - (v - level) * slope;
      // Exclude the distant tip of a return stroke, e.g. 竖弯钩.
      if (simple || offset <= 65) over = Math.max(over, offset);
    }
  // Remove the shaft tilt before sampling the underside of the projection.
  // A long straight return and a small curved one must stay distinct.
  const head = {
    over,
    serif: "无",
    right: x + (top - level) * slope,
    top,
    slope,
  };
  if (over <= 2) return head;
  const local = rings.map((ring) =>
    ring.map(([u, v]) => [u - x - (v - level) * slope, v - top]),
  );
  const lower = [0.1, 0.5, 0.9].map(
    (t) => intervals(local, 0, over * t).at(-1)?.[0],
  );
  if (!lower.every(Number.isFinite)) return null;
  const sag = (lower[0] + lower[2]) / 2 - lower[1];
  return { ...head, sag, serif: sag > 0.6 ? "弧" : "直" };
}

// Project collinear spans onto the candidate bridge, including curves
// flattened to several collinear samples and longer unsplit boundaries.
function sharesSegment(rings, [x, y], [u, v]) {
  const len = Math.hypot(u - x, v - y),
    dx = (u - x) / len,
    dy = (v - y) / len;
  const along = ([a, b]) => (a - x) * dx + (b - y) * dy;
  const onLine = ([a, b]) => Math.abs((a - x) * dy - (b - y) * dx) < 0.001;
  return rings.some((ring) => {
    const ranges = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length];
      if (!onLine(a) || !onLine(b)) continue;
      const l = along(a),
        r = along(b);
      ranges.push([Math.min(l, r), Math.max(l, r)]);
    }
    let end = 0;
    for (const [lo, hi] of ranges.sort((a, b) => a[0] - b[0])) {
      if (lo > end + 0.001) break;
      end = Math.max(end, hi);
    }
    return end >= len - 0.001;
  });
}

// A short oblique cut on the left shoulder may miss all central cap probes.
// Check that one neighbor occupies the outside of the whole cut. A flat
// seat, the descending cap and the right-hand return are not such cuts.
export function verticalHeadSeam(rings, head, neighbors, inside) {
  if (!head) return false;
  const { right, top, slope } = head;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      let a = ring[i],
        b = ring[(i + 1) % ring.length];
      if (a[0] > b[0]) [a, b] = [b, a];
      const dx = b[0] - a[0],
        dy = b[1] - a[1];
      if (
        dx < 0.01 ||
        dy < 0.01 ||
        a[1] < top - 100 ||
        b[1] < top - 30 ||
        b[0] > right + (b[1] - top) * slope + 1
      )
        continue;
      const len = Math.hypot(dx, dy);
      const point = (t, d) => [
        a[0] + t * dx - (d * dy) / len,
        a[1] + t * dy + (d * dx) / len,
      ];
      // For a sub-probe cut, require the same straight segment on the
      // neighboring contour. Proximity alone also matches serif samples.
      if (dx < 5 || dy < 2) {
        const d = Math.min(1, len / 10);
        if (
          neighbors.some(
            (n) =>
              sharesSegment(n.rings, a, b) &&
              [0.2, 0.5, 0.8].every(
                (t) =>
                  inside(point(t, d), n.rings) &&
                  !inside(point(t, d), rings) &&
                  inside(point(t, -d), rings) &&
                  !inside(point(t, -d), n.rings),
              ),
          )
        )
          return true;
        continue;
      }
      if (inside(point(0.5, 1), rings) || !inside(point(0.5, -1), rings))
        continue;
      if (
        neighbors.some((n) =>
          [0.2, 0.5, 0.8].every((t) => inside(point(t, 1), n.rings)),
        )
      )
        return true;
    }
  }
  return false;
}

// A complete horizontal cut has one continuous neighbour above it.
// A cropped serif may have a short flat tip too, but projects beyond it.
export function flushHorizontalHead(rings, neighbors, inside) {
  const points = rings.flat();
  const y = Math.max(...points.map((p) => p[1]));
  const xs = points.filter((p) => y - p[1] < 0.2).map((p) => p[0]);
  const left = Math.min(...xs),
    right = Math.max(...xs);
  if (right - left < 16 || right - left > 110) return false;
  if (points.some(([x, v]) => y - v < 12 && (x < left - 3 || x > right + 3)))
    return false;
  const probes = range(left + 1, right - 1, Math.ceil((right - left) / 3));
  return (
    probes.every((x) => inside([x, y - 0.5], rings)) &&
    neighbors.some((n) =>
      probes.every(
        (x) => inside([x, y + 0.5], n.rings) && !inside([x, y - 0.5], n.rings),
      ),
    )
  );
}

// A shared tip alone does not prove that the entire serif is gone (桐、卡).
// Follow one connected band inward, never the bounding box of a folded stroke.
export function flushBodyEnd(rings, neighbors, axis, sign, anchor) {
  if (rings.length !== 1 || !neighbors.length) return false;
  const other = 1 - axis;
  const level = sign * Math.max(...rings[0].map((p) => sign * p[axis]));
  if (Math.abs(anchor[axis] - level) > 12) return false;
  const edge = rings[0].filter((p) => Math.abs(p[axis] - level) < 0.05);
  const lo = Math.min(...edge.map((p) => p[other]));
  const hi = Math.max(...edge.map((p) => p[other]));
  const width = hi - lo;
  if (
    width < 16 ||
    width > 110 ||
    anchor[other] < lo - 2 ||
    anchor[other] > hi + 2
  )
    return false;
  const covers = ([l, r]) => l <= lo + 0.3 && r >= hi - 0.3;
  // Include near-face vertices to catch short returns between sampling stations.
  const depths = new Set([0.2, 8, 20, 40, 60]);
  for (const p of rings[0]) {
    const d = sign * (level - p[axis]);
    if (d > 0.2 && d < 60) depths.add(d);
  }
  for (const d of depths) {
    const tolerance = d < 1 ? 0.3 : width * 0.08;
    if (
      !intervals(rings, axis, level - sign * d).some(
        ([l, r]) =>
          Math.abs(l - lo) <= tolerance && Math.abs(r - hi) <= tolerance,
      )
    )
      return false;
  }
  return neighbors.some(
    (n) =>
      [0.2, 1].every((d) =>
        intervals(n.rings, axis, level + sign * d).some(covers),
      ) &&
      !intervals(n.rings, axis, level - sign * 0.2).some(
        ([l, r]) => Math.min(hi, r) - Math.max(lo, l) > 0.3,
      ),
  );
}

// Two straight banks outside the same horizontal stroke, possibly with
// different left/right insets. The interior bridge is checked separately.
export function variableStem(rings, neighbors, banks = null) {
  if (rings.length !== 1) return false;
  const ys = rings[0].map((p) => p[1]);
  const y0 = Math.min(...ys),
    y1 = Math.max(...ys);
  const bank = (y, sign) => {
    const samples = [1, 12, 36].map((d) => intervals(rings, 1, y + sign * d));
    if (!samples.every((row) => row.length === 1)) return null;
    const [[l, r]] = samples[0];
    return r - l > 32 &&
      r - l < 90 &&
      samples.every(
        ([[a, b]]) => Math.abs(a - l) < 0.05 && Math.abs(b - r) < 0.05,
      )
      ? [l, r]
      : null;
  };
  for (const n of neighbors) {
    // A compound stroke can cross several times. Only the two exposed
    // wings beside this shaft identify the horizontal segment in question.
    if (n.rings.length !== 1) continue;
    const spans = new Map();
    let a = n.rings[0].at(-1);
    for (const b of n.rings[0]) {
      if (a[1] === b[1])
        spans.set(a[1], (spans.get(a[1]) || 0) + Math.abs(b[0] - a[0]));
      a = b;
    }
    const levels = [...spans.keys()].filter(
      (y) => spans.get(y) > 35 && y + 38 < y1 && y - 38 > y0,
    );
    for (const hi of levels)
      for (const lo of levels) {
        if (hi - lo <= 18 || hi - lo >= 48) continue;
        const upper = bank(hi, 1),
          lower = bank(lo, -1);
        if (!upper || !lower) continue;
        const [x, X] = upper,
          [u, U] = lower;
        const delta = Math.abs(X - x - (U - u));
        // Allow a small lateral shift in addition to the change of width.
        // A translated shaft of constant width is not a taper.
        const drift = Math.abs(x + X - (u + U)) / 2;
        if (
          delta <= 1 ||
          delta >= (X - x) * 0.22 ||
          drift > 0.75 * delta + 0.05
        )
          continue;
        const wing = (t) =>
          intervals(n.rings, 0, t).some(
            ([a, b]) => Math.abs(a - lo) < 0.01 && Math.abs(b - hi) < 0.01,
          );
        if (!wing(Math.min(x, u) - 6)) continue;
        // A rising serif can start exactly on the straight right rail.
        // Require the entire lower ledge and a shoulder rooted at that rail.
        const shoulder = () =>
          Math.abs(X - U) < 0.01 &&
          n.rings[0].some(
            ([a, b], i, pts) =>
              Math.abs(a - X) < 0.01 &&
              b >= hi &&
              b - hi < 0.05 * (hi - lo) &&
              [pts.at(i - 1), pts[(i + 1) % pts.length]].some(
                ([c, d]) => c > a + 6 && d > b + 3,
              ),
          ) &&
          intervals(n.rings, 0, X + 6).some(
            ([a, b]) => Math.abs(a - lo) < 0.01 && b > hi,
          );
        if (wing(Math.max(X, U) + 6) || shoulder()) {
          if (!banks) return true;
          banks.push({ hi, lo, upper, lower });
        }
      }
  }
  return !!banks?.length;
}
