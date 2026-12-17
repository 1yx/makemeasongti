// Font coordinates, y up. Each sign selects the outside of one turn in
// writing order. Rotate a lower-left turn 180° for the same measurement.
import { simplify } from "./outline-median.mjs";

const turns = {
  横折: [1],
  横折钩: [1],
  横折弯钩: [1],
  横撇: [1],
  横钩: [1],
  横斜钩: [1],
  横撇弯钩: [1],
  竖折: [-1],
  撇折: [-1],
  竖提: [-1],
  横折折: [1, -1],
  横折提: [1, -1],
  竖折折钩: [-1, 1],
  竖折撇: [-1, 1],
  横折折撇: [1, -1, 1],
  横折折折钩: [1, -1, 1],
};

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function area(p) {
  return (
    p.reduce((s, [x, y], i) => {
      const [a, b] = p[(i + 1) % p.length];
      return s + x * b - y * a;
    }, 0) / 2
  );
}
function candidates(ring, sign) {
  // Explicit SVG closure can become an interior duplicate after rotation.
  const original = ring
    .filter((p, i) => !i || distance(p, ring[i - 1]) >= 0.01)
    .map(([x, y]) => [sign * x, sign * y]);
  if (original.length < 5) return [];
  if (area(original) > 0) original.reverse();
  if (distance(original[0], original.at(-1)) < 0.01) original.pop();
  if (original.length < 5) return [];
  // Use a stable seam so SVG path rotation cannot add an artificial corner.
  const start = original.reduce(
    (j, [x, y], i) => (x + y > original[j][0] + original[j][1] ? i : j),
    0,
  );
  const raw = [...original.slice(start), ...original.slice(0, start)];
  const p = simplify([...raw, raw[0]], 1.5, Infinity).slice(0, -1);
  const at = (i) => p[(i + p.length) % p.length];
  function angle(i) {
    const [x, y] = at(i),
      [a, b] = at(i - 1),
      [c, d] = at(i + 1);
    return (
      (Math.atan2(
        (x - a) * (d - y) - (y - b) * (c - x),
        (x - a) * (c - x) + (y - b) * (d - y),
      ) *
        180) /
      Math.PI
    );
  }
  const result = [];
  for (let i = 0; i < p.length; i++) {
    if (angle(i) > -28) continue;
    // Two convex corners bound the diagonal running from peak to lip.
    let j = i + 1;
    while (j < i + p.length && Math.abs(angle(j)) < 25) j++;
    if (j >= i + p.length || angle(j) > -25) continue;
    const a = at(i),
      b = at(j),
      dx = b[0] - a[0],
      dy = a[1] - b[1];
    if (dx < 8 || dy < 16 || dx > 135 || dy > 138 || dy < 0.28 * dx) continue;
    let l = i - 1,
      r = j + 1;
    while (l > i - p.length + 1 && angle(l) < 9 && distance(at(l - 1), a) < 82)
      l--;
    while (r < j + p.length - 1 && angle(r) < 9 && distance(at(r + 1), b) < 82)
      r++;
    const left = at(l),
      right = at(r);
    if (
      angle(l) < 9 ||
      angle(r) < 9 ||
      r - l >= p.length ||
      distance(left, a) > 105 ||
      distance(right, b) > 105 ||
      a[1] - left[1] < 3 ||
      b[0] - right[0] < 3
    )
      continue;
    const from = raw.indexOf(left),
      to = raw.indexOf(right);
    const arc =
      from < to
        ? raw.slice(from, to + 1)
        : [...raw.slice(from), ...raw.slice(0, to + 1)];
    result.push({
      side: sign > 0 ? "右上" : "左下",
      points: arc.map(([x, y]) =>
        [x, y].map((v) => Math.round(v * sign * 100) / 100),
      ),
      height: Math.round((a[1] - left[1]) * 10) / 10,
      reach: Math.round((b[0] - right[0]) * 10) / 10,
      length: Math.round(distance(a, b) * 10) / 10,
      y: a[1] * sign,
    });
  }
  return result.sort((a, b) => b.y - a.y);
}

export function turnSerifs(name, rings) {
  const order = turns[name];
  if (!order || !rings.length) return [];
  const ring = rings.reduce((a, b) =>
    Math.abs(area(a)) >= Math.abs(area(b)) ? a : b,
  );
  const found = new Map();
  for (const sign of new Set(order)) {
    const list = candidates(ring, sign);
    if (list.length === order.filter((s) => s === sign).length)
      found.set(sign, list);
  }
  // Never shift an unlocated turn onto the next slot.
  return order.map((sign) => {
    const hit = found.get(sign)?.shift();
    if (!hit) return null;
    const { y, ...shape } = hit;
    return shape;
  });
}
