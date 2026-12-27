import { colorsFor, drawingFor } from './drawing';
import { elements } from './dom';
import type { Glyph, Point } from './glyph';
import { StrokeLoop } from './loop';

/** Measure a median in font units, independent of point density. */
function lengthOf(line: Point[]) {
  return line.reduce((sum, [x, y], i) => i === 0 ? sum :
    sum + Math.hypot(x - line[i - 1][0], y - line[i - 1][1]), 0);
}

/** Each lookup replaces the drawing while keeping a single animation loop. */
export function createPlayer(root: HTMLElement) {
  const el = elements(root);
  const stage = el<HTMLCanvasElement>('stage');
  const axis = el<HTMLInputElement>('axis');
  const rainbow = el<HTMLInputElement>('rainbow');
  const palette = colorsFor(root);
  const step = el('step');
  let selected = -2;
  let buttons: HTMLButtonElement[] = [];
  let draw: ReturnType<typeof drawingFor>;

  const loop = new StrokeLoop(el<HTMLButtonElement>('animation'), (index, progress) => {
    if (index !== selected) {
      selected = index;
      step.textContent = index < 0
        ? `${buttons.length} ${buttons.length === 1 ? 'stroke' : 'strokes'}`
        : `Stroke ${index + 1} of ${buttons.length}`;
      buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    }
    draw(stage, { selected, progress, sequence: true, rainbow: rainbow.checked, centerlines: axis.checked });
  });

  axis.addEventListener('change', () => loop.repaint());
  rainbow.addEventListener('change', () => loop.repaint());

  return (glyph: Glyph) => {
    draw = drawingFor(glyph, palette);
    selected = -2;
    stage.setAttribute('aria-label', `${glyph.char} in Wenjin Mincho, ${glyph.strokes.length} strokes`);
    buttons = glyph.strokes.map((_, i) => {
      const { button, canvas } = strokeButton(i, () => loop.jump(i));
      draw(canvas, { selected: i, rainbow: false, centerlines: false });
      return button;
    });
    el('strokes').replaceChildren(...buttons);
    el('poster').setAttribute('hidden', '');
    stage.hidden = false;
    axis.disabled = rainbow.disabled = false;
    loop.load(glyph.medians.map(lengthOf));
  };
}

/** Build one numbered thumbnail with a keyboard-accessible selection target. */
function strokeButton(i: number, select: () => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'stroke';
  button.setAttribute('aria-label', `Stroke ${i + 1}`);
  const number = document.createElement('span');
  number.textContent = String(i + 1);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 200;
  canvas.setAttribute('aria-hidden', 'true');
  button.append(canvas, number);
  button.addEventListener('click', select);
  return { button, canvas };
}
