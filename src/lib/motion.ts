import type { Point } from './glyph';

// Sample timing every four font units. Only the moving edge uses this grid.
// The stroke itself is always the original full-resolution outline.
const STEP = 4;
const SIDE = 1024 / STEP;
const RADII = [4, 3, 2, 1];
const MARGIN = RADII.reduce((sum, radius) => sum + radius, 0);
let surface: CanvasRenderingContext2D | undefined;

/** Find which cells touch ink, including serifs beyond the median endpoints. */
function footprint(shape: Path2D) {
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
  const cells: number[] = [];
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

/** Parameterize the original polyline by distance, without changing any point. */
function measure(points: Point[]) {
  let length = 0;
  const segments = points.slice(1).map(([x, y], i) => {
    const [a, b] = points[i];
    const size = Math.hypot(x - a, y - b);
    const offset = length;
    length += size;
    return { a, b, size, offset, dx: (x - a) / (size || 1), dy: (y - b) / (size || 1) };
  }).filter(segment => segment.size > 0);

  /** Find the nearest segment first. Only the two tips allow signed overrun. */
  function arrival(x: number, y: number) {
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

  /** Trace the optional centerline overlay, clamped to the original endpoints. */
  function trace(distance = length) {
    const line = new Path2D();
    const start = points[0];
    let end = start;
    line.moveTo(...start);
    for (const { a, b, dx, dy, offset, size } of segments) {
      if (distance <= offset) { break; }
      const part = Math.min(size, distance - offset);
      end = [a + dx * part, b + dy * part];
      line.lineTo(...end);
    }
    return { line, start, end };
  }
  return { length, arrival, trace };
}

/** Directed distances and optional centerline overlay for a single stroke. */
type Timeline = ReturnType<typeof measure>;

/** Smooth the transition at bends without blending separate passes of a hook. */
function smooth(values: Float32Array, width: number) {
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
function schedule(shape: Path2D, timeline: Timeline) {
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
  return (progress: number) => {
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
function partialCell([x, y]: Point, times: number[], distance: number) {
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
export function strokeMotion(shape: Path2D, points: Point[]) {
  const timeline = measure(points);
  let frame: ReturnType<typeof schedule> | undefined;
  return {
    length: timeline.length,
    trace: timeline.trace,
    /** Static thumbnails and completed strokes never allocate a timing grid. */
    frame(progress: number) {
      if (progress <= 0) { return { clip: '', distance: 0 }; }
      frame ??= schedule(shape, timeline);
      return frame(progress);
    },
  };
}
