// WenJin uses absolute M/L/Q contours. Keep controls for tangent checks.
export function contours(path) {
  return (path.match(/M[^M]*/g) || []).map((ring) => {
    let start, first;
    const result = [];
    for (const token of ring.match(/[MLQ][^MLQZ]*/g)) {
      const nums = token.slice(1).trim().split(/\s+/).map(Number),
        end = nums.slice(-2);
      if (token[0] === "M") first = end;
      else
        result.push({
          start,
          end,
          control: token[0] === "Q" ? nums.slice(0, 2) : null,
        });
      start = end;
    }
    if (String(start) !== String(first)) result.push({ start, end: first });
    return result;
  });
}
function flatten(edges, chord) {
  const points = [];
  for (const { start: a, end: b, control: c } of edges) {
    points.push(a);
    if (!c) continue;
    const n = Math.ceil(
      (2 *
        Math.max(
          Math.hypot(c[0] - a[0], c[1] - a[1]),
          Math.hypot(c[0] - b[0], c[1] - b[1]),
        )) /
        chord,
    );
    for (let j = 1; j < n; j++) {
      const t = j / n,
        u = 1 - t;
      points.push(
        [0, 1].map((i) => u * u * a[i] + 2 * t * u * c[i] + t * t * b[i]),
      );
    }
  }
  return points;
}
function contains(poly, [x, y]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [a, b] = poly[i],
      [c, d] = poly[j];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a)
      inside = !inside;
  }
  return inside;
}
export const tool = {
  svg: {
    convertSVGPathToPaths: contours,
    getPolygonApproximation: flatten,
    polygonContainsPoint: contains,
  },
};
