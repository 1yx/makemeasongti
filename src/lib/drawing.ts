import type { Glyph, Point } from './glyph';
import { strokeMotion } from 'makemeasongti/animation';
import { strokeColorHex } from './rainbow';

/** Resolved site colors used by the Canvas renderer. */
type Palette = { ink: string; paper: string; faint: string; start: string; end: string };

/** Read CSS theme tokens once when the player mounts. */
export function colorsFor(container: HTMLElement): Palette {
  const styles = getComputedStyle(container);
  const color = (token: string) => styles.getPropertyValue(`--${token}`).trim();
  return {
    ink: color('c-text'), paper: color('c-panel'), faint: color('faint-ink'),
    start: color('pen-start'), end: color('pen-end'),
  };
}

/** The visible prefix of a directed centerline. */
type Track = { line: Path2D; start: Point; end: Point };

/** Use a circle and square so endpoints remain distinct without color. */
function drawTrack(ctx: CanvasRenderingContext2D, track: Track,
  palette: Palette) {
  const width = 6;
  ctx.lineWidth = width * 2;
  ctx.strokeStyle = palette.paper;
  ctx.stroke(track.line);
  ctx.lineWidth = width;
  ctx.strokeStyle = palette.end;
  ctx.stroke(track.line);

  const r = 12;
  // Distinct marker shapes also identify the two ends without color.
  ctx.lineWidth = 5;
  ctx.strokeStyle = palette.paper;
  ctx.fillStyle = palette.start;
  ctx.beginPath();
  ctx.arc(...track.start, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fill();
  ctx.fillStyle = palette.end;
  const [x, y] = track.end;
  ctx.strokeRect(x - r, y - r, 2 * r, 2 * r);
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
}

/** The stroke and time to render on one canvas. */
export type View = {
  selected: number;
  sequence?: boolean;
  progress?: number;
  rainbow: boolean;
  centerlines: boolean;
};

/** Clear in pixel coordinates before restoring the font’s upward y-axis. */
function prepare(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) { throw new Error('Canvas unavailable'); }
  const scale = canvas.width / 1024;
  ctx.resetTransform();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, -scale, 0, 900 * scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  return ctx;
}

/** A selected stroke hides its neighbors unless a sequence is playing. */
function previousCount(view: View, length: number) {
  if (view.selected < 0) { return length; }
  return view.sequence ? view.selected : 0;
}

/** Compile SVG paths and trajectories once for this character. */
export function drawingFor(glyph: Glyph, palette: Palette) {
  const strokes = glyph.strokes.map((d, i) => {
    const shape = new Path2D(d);
    return {
      shape,
      motion: strokeMotion(shape, glyph.centerline[i]),
      color: strokeColorHex(i, glyph.strokes.length),
    };
  });

  /** The active stroke and its optional guide share the same writing distance. */
  function paintActive(ctx: CanvasRenderingContext2D, view: View) {
    const { selected, progress = 1, rainbow, centerlines } = view;
    const active = strokes[selected];
    const frame = progress < 1 ? active.motion.frame(progress) : undefined;
    ctx.save();
    if (frame) { ctx.clip(new Path2D(frame.clip)); }
    ctx.fillStyle = rainbow ? active.color : palette.ink;
    ctx.fill(active.shape, 'evenodd');
    ctx.restore();
    if (centerlines) { drawTrack(ctx, active.motion.trace(frame?.distance), palette); }
  }

  /** Draw the faint guide, followed by completed strokes and any active ink. */
  function paint(canvas: HTMLCanvasElement, view: View) {
    const { selected, rainbow } = view;
    const ctx = prepare(canvas);

    // Draw pale outlines first so overlaps never obscure the selected stroke.
    const full = selected < 0;
    if (!full) {
      ctx.fillStyle = palette.faint;
      for (const stroke of strokes) { ctx.fill(stroke.shape, 'evenodd'); }
    }
    const previous = previousCount(view, strokes.length);
    for (let i = 0; i < previous; i++) {
      ctx.fillStyle = rainbow ? strokes[i].color : palette.ink;
      ctx.fill(strokes[i].shape, 'evenodd');
    }
    if (!full) { paintActive(ctx, view); }
  }

  return { paint, lengths: strokes.map(stroke => stroke.motion.length) };
}
