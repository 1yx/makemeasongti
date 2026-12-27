// Keep this grid in sync with engine/outlines.py. outline_path writes 10
// significant digits. Tolerance is for serialization, not geometric fitting.
const STEPS = 24;
const EPS = 1e-6;
const close = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= EPS;
const key = ([x, y]) => Math.round(x * 1000) + "," + Math.round(y * 1000);

// The splitter emits absolute M/L rings. Already finalized paths can contain
// Q, multiple subpaths, and an explicit line back to M followed by Z.
function edges(path) {
  const result = [];
  let start, p;
  for (const [cmd, op, args] of path.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    if (op === "Z") break;
    const v = args
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (
      v.length !== { M: 2, L: 2, Q: 4, C: 6 }[op] ||
      !v.every(Number.isFinite)
    )
      return [];
    const q = v.slice(-2);
    if (op === "M") start = q;
    else if (op !== "L" || p[0] !== q[0] || p[1] !== q[1])
      result.push({
        p,
        q,
        op,
        cmd: cmd.trim(),
        c: op === "Q" ? v.slice(0, 2) : null,
      });
    p = q;
  }
  if (start && (p[0] !== start[0] || p[1] !== start[1]))
    result.push({ p, q: start, op: "L", cmd: "L " + start.join(" ") });
  return result;
}

function sample({ p, c, q }, t) {
  const u = 1 - t;
  return p.map((x, i) => u * u * x + 2 * u * t * c[i] + t * t * q[i]);
}

// A quadratic restricted to [a,b] has control point B(a)+(b-a)B'(a)/2.
// This also works for reversed subarcs. Keep the actual cut endpoints.
function control({ p, c, q }, a, b) {
  if (Math.abs(b - a) === 1) return c;
  return p.map(
    (x, i) =>
      (1 - a) * (1 - b) * x + (a * (1 - b) + b * (1 - a)) * c[i] + a * b * q[i],
  );
}

function indexCurves(raw) {
  const index = new Map();
  for (const path of raw.match(/M[^M]*/g) ?? []) {
    for (const curve of edges(path)) {
      if (curve.op !== "Q") continue;
      const grid = Array.from({ length: STEPS + 1 }, (_, i) =>
        sample(curve, i / STEPS),
      );
      for (let i = 0; i <= STEPS; ++i) {
        // Index every start, including rounding boundaries and collisions.
        const keys = new Set();
        for (const dx of [-EPS, EPS])
          for (const dy of [-EPS, EPS])
            keys.add(key([grid[i][0] + dx, grid[i][1] + dy]));
        for (const k of keys) {
          if (!index.has(k)) index.set(k, []);
          index.get(k).push({ curve, grid, i });
        }
      }
    }
  }
  return index;
}

// A cut can insert extra vertices inside a sample chord. Only consume them
// when they lie on that chord in order and the next grid point is reached.
function chord(ring, start, p, q) {
  const dx = q[0] - p[0],
    dy = q[1] - p[1],
    length = Math.hypot(dx, dy);
  if (length <= EPS) return 0;
  let last = 0;
  for (let n = 0; n < ring.length; ++n) {
    const edge = ring[(start + n) % ring.length];
    if (edge.op !== "L") break;
    if (close(edge.q, q)) return n + 1;
    const x = edge.q[0] - p[0],
      y = edge.q[1] - p[1];
    const along = (x * dx + y * dy) / length;
    if (
      along <= last ||
      along >= length ||
      Math.abs(x * dy - y * dx) > EPS * length
    )
      break;
    last = along;
  }
  return 0;
}

function match(ring, start, index) {
  const { p, op } = ring[start];
  if (op !== "L") return null;
  let found = null;
  for (const { curve, grid, i } of index.get(key(p)) ?? []) {
    if (!close(p, grid[i])) continue;
    for (const step of [-1, 1]) {
      let j = i,
        count = 0;
      while (grid[j + step] && count < ring.length) {
        const n = chord(ring, start + count, grid[j], grid[j + step]);
        if (!n || count + n > ring.length) break;
        count += n;
        j += step;
      }
      // A single straight edge could be a bridge. Never fit or extrapolate it.
      if (Math.abs(j - i) < 2) continue;
      const c = control(curve, i / STEPS, j / STEPS);
      if (found && (found.count !== count || !close(c, found.c))) return null;
      found = { count, c };
    }
  }
  return found;
}

function restoreRing(path, index) {
  const ring = edges(path),
    n = ring.length;
  if (n < 2) return path;
  // M can be in the middle of a retained arc. Rotate only when necessary.
  let start = 0;
  for (let i = 1; i < n; ++i) {
    const run = match(ring, i, index);
    if (run && i + run.count > n) {
      start = i;
      break;
    }
  }
  let changed = false;
  const commands = ["M " + ring[start].p.join(" ")];
  for (let offset = 0; offset < n;) {
    const i = (start + offset) % n;
    const run = match(ring, i, index);
    if (!run || offset + run.count > n) {
      commands.push(ring[i].cmd);
      ++offset;
      continue;
    }
    const end = ring[(i + run.count - 1) % n].q;
    commands.push("Q " + run.c.join(" ") + " " + end.join(" "));
    changed = true;
    offset += run.count;
  }
  if (!changed) return path;
  return (
    commands.join(" ") +
    (path.includes("Z") ? " Z" : "") +
    path.match(/\s*$/)[0]
  );
}

export function makeRestorer(raw) {
  const index = indexCurves(raw);
  return (stroke) =>
    stroke.replace(/M[^M]*/g, (path) => restoreRing(path, index));
}

export function restore(raw, stroke) {
  return makeRestorer(raw)(stroke);
}
