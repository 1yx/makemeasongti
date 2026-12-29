// Geometry shared with the Make Me a Songti web player.
// Copyright (c) 2026 Make Me a Songti contributors. See licenses/makemeasongti-web-MIT.txt.

// Sample timing every four font units. Only the moving edge uses this grid.
// The stroke itself is always the original full-resolution outline.
const STEP = 4;
const SIDE = 1024 / STEP;
const RADII = [4, 3, 2, 1];
const MARGIN = RADII.reduce((sum, radius) => sum + radius, 0);
let surface;

/** Find which cells touch ink, including serifs beyond the centerline endpoints. */
function footprint(shape) {
  if (!surface) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIDE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) { throw new Error('Canvas unavailable'); }
    surface = ctx;
    surface.setTransform(1 / STEP, 0, 0, 1 / STEP, 0, 124 / STEP);
  }
  surface.clearRect(0, -124, 1024, 1024);
  surface.fill(shape, 'evenodd');
  const pixels = surface.getImageData(0, 0, SIDE, SIDE).data;
  const cells = [];
  let left = SIDE, bottom = SIDE, right = 0, top = 0;
  for (let i = 0; i < SIDE * SIDE; i++) {
    if (!pixels[i * 4 + 3]) { continue; }
    const x = i % SIDE, y = Math.floor(i / SIDE);
    left = Math.min(left, x);
    bottom = Math.min(bottom, y);
    right = Math.max(right, x);
    top = Math.max(top, y);
    cells.push(i);
  }
  return { cells, left, bottom, right, top };
}

// Emit the original commands for tracing. Only the ink timing grid needs chords.
const TOLERANCE = 0.08; // font units

/** One open subpath, explicit absolute commands, in pen order. */
function parseCenterline(path) {
  if (typeof path !== 'string') { throw new TypeError('Expected a centerline SVG string'); }
  const tokens = path.match(/[MLQC]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[^\s,]/g);
  let index = 0;
  function coordinate() {
    const value = Number(tokens[index++]);
    if (!Number.isFinite(value)) { throw new TypeError('Invalid centerline coordinate'); }
    return value;
  }
  if (tokens?.[index++] !== 'M') { throw new TypeError('Expected a centerline starting with M'); }
  let start = [coordinate(), coordinate()];
  const curves = [];
  while (index < tokens.length) {
    const op = tokens[index++];
    const degree = op === 'L' ? 1 : op === 'Q' ? 2 : op === 'C' ? 3 : 0;
    if (!degree) { throw new TypeError('Expected an absolute L, Q or C in centerline'); }
    const points = [start];
    for (let k = 0; k < degree; k++) { points.push([coordinate(), coordinate()]); }
    curves.push(points);
    start = points[degree];
  }
  if (!curves.length) { throw new TypeError('Expected a centerline with at least one segment'); }
  return curves;
}

function mix(a, b, t) {
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
}

/** de Casteljau subdivision keeps both the exact curve and its local parameter. */
function split([a, b, c, d], t) {
  const ab = mix(a, b, t);
  if (!c) { return [[a, ab], [ab, b]]; }
  const bc = mix(b, c, t);
  const abc = mix(ab, bc, t);
  if (!d) { return [[a, ab, abc], [abc, bc, c]]; }
  const cd = mix(c, d, t);
  const bcd = mix(bc, cd, t);
  const mid = mix(abc, bcd, t);
  return [[a, ab, abc, mid], [mid, bcd, cd, d]];
}

/** The convex hull of the differences between corresponding Bézier controls
 * bounds the error along the entire chord, even for unevenly spaced controls. */
function flat(points) {
  const n = points.length - 1;
  for (let i = 1; i < n; i++) {
    const [x, y] = mix(points[0], points[n], i / n);
    if (Math.hypot(points[i][0] - x, points[i][1] - y) > TOLERANCE) { return false; }
  }
  return true;
}

function draw(line, [, b, c, d]) {
  if (d) { line.bezierCurveTo(...b, ...c, ...d); }
  else if (c) { line.quadraticCurveTo(...b, ...c); }
  else { line.lineTo(...b); }
}

function measure(centerline) {
  const curves = parseCenterline(centerline);
  const segments = [];
  let length = 0;

  function add(points, curve, t0, t1, depth) {
    if (!flat(points)) {
      if (depth >= 16) { throw new RangeError('Centerline outside font coordinate range'); }
      const [left, right] = split(points, 0.5);
      const middle = (t0 + t1) / 2;
      add(left, curve, t0, middle, depth + 1);
      add(right, curve, middle, t1, depth + 1);
      return;
    }
    const [a, b] = points[0], [x, y] = points.at(-1);
    const size = Math.hypot(x - a, y - b);
    if (!size) { return; }
    segments.push({ a, b, size, offset: length, dx: (x - a) / size, dy: (y - b) / size, curve, t0, t1 });
    length += size;
  }
  for (const curve of curves) { add(curve, curve, 0, 1, 0); }
  if (!length || !Number.isFinite(length)) { throw new RangeError('Invalid centerline length'); }

  /** Find the nearest segment first. Only the two tips allow signed overrun. */
  function arrival(x, y) {
    let nearest = Infinity, distance = 0;
    for (let i = 0; i < segments.length; i++) {
      const { a, b, size, offset, dx, dy } = segments[i];
      const along = (x - a) * dx + (y - b) * dy;
      const local = Math.max(0, Math.min(size, along));
      const squared = (x - a - local * dx) ** 2 + (y - b - local * dy) ** 2;
      if (squared >= nearest) { continue; }
      nearest = squared;
      const tip = (i === 0 && along < 0) || (i === segments.length - 1 && along > size);
      distance = offset + (tip ? along : local);
    }
    return distance;
  }

  /** Keep the exact L/Q/C outline of the trace, truncating only its last command. */
  function trace(distance = length) {
    const line = new Path2D();
    const start = [...curves[0][0]];
    let end = start;
    line.moveTo(...start);
    for (const { curve, offset, size, t0, t1 } of segments) {
      if (distance <= offset && t0 === 0) { break; }
      if (distance < offset + size) {
        const t = t0 + (t1 - t0) * ((distance - offset) / size);
        const [prefix] = split(curve, t);
        draw(line, prefix);
        end = prefix.at(-1);
        break;
      }
      if (t1 === 1) {
        draw(line, curve);
        end = [...curve.at(-1)];
      }
    }
    return { line, start, end };
  }
  return { length, arrival, trace };
}

/** Smooth the transition at bends without blending separate passes of a hook. */
function smooth(values, width) {
  const buffer = values.slice();
  for (const radius of RADII) {
    // Ignore jumps over six times the stencil radius. Nearby branches of
    // a folded stroke may be far apart in writing order.
    const limit = 6 * radius * STEP;
    for (const shift of [radius, radius * width]) {
      for (let i = shift; i < values.length - shift; i++) {
        if (shift === radius && (i % width < radius || i % width >= width - radius)) { continue; }
        const value = values[i];
        const a = values[i - shift] - value, b = values[i + shift] - value;
        buffer[i] = value + ((Math.abs(a) < limit ? a : 0) + (Math.abs(b) < limit ? b : 0)) / 4;
      }
      values.set(buffer);
    }
  }
}

/** Compute arrival distances once, lazily, within this stroke's bounds. */
function schedule(shape, timeline) {
  const { left, bottom, right, top, cells } = footprint(shape);
  if (!cells.length) { return () => ({ clip: '', distance: 0 }); }
  const width = right - left + 2 * MARGIN + 2;
  const height = top - bottom + 2 * MARGIN + 2;
  const x0 = (left - MARGIN) * STEP, y0 = (bottom - MARGIN) * STEP - 124;
  const times = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      times[y * width + x] = timeline.arrival(x0 + x * STEP, y0 + y * STEP);
    }
  }
  smooth(times, width);

  // Include all four corners of every occupied cell. No ink should be left
  // behind when the animation switches to the exact, unmasked stroke.
  let first = Infinity, last = -Infinity;
  for (const cell of cells) {
    const x = cell % SIDE - left + MARGIN, y = Math.floor(cell / SIDE) - bottom + MARGIN;
    const i = y * width + x;
    first = Math.min(first, times[i], times[i + 1], times[i + width], times[i + width + 1]);
    last = Math.max(last, times[i], times[i + 1], times[i + width], times[i + width + 1]);
  }

  // One extra cell lets the moving edge clear subpixel ink at the far tip.
  // The outline and the duration are unchanged.
  const span = last - first + STEP;
  return (progress) => {
    const distance = first + span * progress;
    let clip = '';
    // Merge fully painted cells into horizontal strips. Only cells touched
    // by the advancing edge need per-frame interpolation.
    for (let row = MARGIN - 1; row < height - MARGIN; row++) {
      const y = y0 + row * STEP;
      let start = -1;
      for (let col = MARGIN - 1; col <= width - MARGIN; col++) {
        const x = x0 + col * STEP, i = row * width + col;
        const a = times[i], b = times[i + 1], c = times[i + width + 1], d = times[i + width];
        if (col < width - MARGIN && Math.max(a, b, c, d) <= distance) {
          if (start === -1) { start = col; }
          continue;
        }
        if (start !== -1) {
          const left = x0 + start * STEP;
          clip += `M${left} ${y}H${x}v${STEP}H${left}Z`;
          start = -1;
        }
        if (col < width - MARGIN && Math.min(a, b, c, d) < distance) {
          clip += partialCell([x, y], [a, b, c, d], distance);
        }
      }
    }
    return { clip, distance };
  };
}

/** Interpolate the moving edge inside a cell, with clockwise winding throughout. */
function partialCell([x, y], times, distance) {
  const xs = [x, x + STEP, x + STEP, x], ys = [y, y, y + STEP, y + STEP];
  let path = 'M';
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const inside = times[i] <= distance;
    if (inside) { path += `${xs[i]} ${ys[i]} `; }
    if (inside === (times[j] <= distance)) { continue; }
    const fraction = (distance - times[i]) / (times[j] - times[i]);
    const u = xs[i] + (xs[j] - xs[i]) * fraction;
    const v = ys[i] + (ys[j] - ys[i]) * fraction;
    path += `${Math.round(u * 10) / 10} ${Math.round(v * 10) / 10} `;
  }
  return `${path}Z`;
}

/** Canvas and SVG use the same distance along the stroke for each frame. */
export function strokeMotion(shape, centerline) {
  const timeline = measure(centerline);
  let frame;
  return {
    length: timeline.length,
    trace: timeline.trace,
    /** Static thumbnails and completed strokes never allocate a timing grid. */
    frame(progress) {
      if (progress <= 0) { return { clip: '', distance: 0 }; }
      frame ??= schedule(shape, timeline);
      return frame(progress);
    },
  };
}
