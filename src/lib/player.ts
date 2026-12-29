import { colorsFor, drawingFor } from './drawing';
import { elements } from './dom';
import type { Glyph } from './glyph';
import { StrokeLoop } from './loop';

/** Each lookup replaces the drawing while keeping a single animation loop. */
export function createPlayer(root: HTMLElement, inspect: (glyph: Glyph, index: number | null) => void) {
  const el = elements(root);
  const stage = el<HTMLCanvasElement>('stage');
  const axis = el<HTMLInputElement>('axis');
  const rainbow = el<HTMLInputElement>('rainbow');
  let playhead = -2;
  let current: Glyph;
  let buttons: HTMLButtonElement[] = [];
  let drawing: ReturnType<typeof drawingFor>;

  const loop = new StrokeLoop(el<HTMLButtonElement>('animation'), (index, progress, pinned) => {
    if (index !== playhead) {
      playhead = index;
      el('step').textContent = index < 0
        ? `${buttons.length} ${buttons.length === 1 ? 'stroke' : 'strokes'}`
        : `Stroke ${index + 1} of ${buttons.length}`;
      markButtons(buttons, pinned, index);
    }
    drawing.paint(stage, { selected: index, progress, sequence: pinned === null, rainbow: rainbow.checked, centerlines: axis.checked });
  });

  axis.addEventListener('change', () => loop.repaint());
  rainbow.addEventListener('change', () => loop.repaint());

  /** Explicit selection differs from the moving playhead. */
  function select(index: number | null) {
    if (!current || (index !== null && !buttons[index])) { return; }
    playhead = -2;
    loop.select(index);
    inspect(current, index);
  }

  bindSelection(root, select);

  return (glyph: Glyph) => {
    drawing = drawingFor(glyph, colorsFor(root));
    current = glyph;
    playhead = -2;
    stage.setAttribute('aria-label', `${glyph.char} in Wenjin Mincho, ${glyph.strokes.length} strokes`);
    buttons = glyph.strokes.map((_, i) => {
      const { button, canvas } = strokeButton(i, () => select(loop.selected === i ? null : i));
      drawing.paint(canvas, { selected: i, rainbow: false, centerlines: false });
      return button;
    });
    el('strokes').replaceChildren(...buttons);
    el('poster').setAttribute('hidden', '');
    stage.hidden = false;
    axis.disabled = rainbow.disabled = false;
    loop.load(drawing.lengths);
    inspect(current, null);
  };
}

/** The code panel can also select a stroke or return to the full glyph. */
function bindSelection(root: HTMLElement, select: (index: number | null) => void) {
  root.addEventListener('songti:select', event => {
    const index: unknown = event instanceof CustomEvent ? event.detail : undefined;
    if (index === null || (typeof index === 'number' && Number.isInteger(index))) { select(index); }
  });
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

/** Highlight the playhead without treating it as a manual selection. */
function markButtons(buttons: HTMLButtonElement[], pinned: number | null, index: number) {
  buttons.forEach((button, i) => {
    button.setAttribute('aria-pressed', String(i === pinned));
    button.toggleAttribute('data-playing', i === index);
  });
}
