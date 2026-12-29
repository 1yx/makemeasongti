import { createStrokePlayer, type StrokePlayer } from 'makemeasongti/animation';
import { colorsFor, exampleCode, transform } from './demo';
import { explorer as explorerUrl } from './site';
import { bindCopy } from './copy';
import type { Glyph } from './glyph';

const svgNS = 'http://www.w3.org/2000/svg';

/** Thumbnails show the original shape, with no centerline or playback mask. */
function thumbnail(glyph: Glyph, index: number, color: string, toggle: () => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'action-button thumb';
  button.setAttribute('aria-label', 'Stroke ' + (index + 1));
  button.style.setProperty('--ink', color);
  const label = document.createElement('span');
  label.textContent = String(index + 1);
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 1024 1024');
  svg.setAttribute('aria-hidden', 'true');
  const group = document.createElementNS(svgNS, 'g');
  group.setAttribute('transform', transform);
  group.setAttribute('fill-rule', 'evenodd');
  for (const [i, d] of glyph.strokes.entries()) {
    if (i === index) continue;
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', '#e3e7eb');
    group.append(path);
  }
  const ink = document.createElementNS(svgNS, 'path');
  ink.setAttribute('d', glyph.strokes[index]);
  ink.classList.add('thumb-ink');
  group.append(ink);
  svg.append(group);
  button.append(label, svg);
  button.addEventListener('click', toggle);
  return button;
}

/** A copied example must match the glyph and stroke on screen. */
function setupCode(button: HTMLButtonElement, code: HTMLElement) {
  const reset = bindCopy(button, code);
  return (text: string) => {
    reset();
    const start = text.lastIndexOf('\nplayer.select(');
    if (start < 0) {
      code.textContent = text;
    } else {
      const selected = document.createElement('strong');
      selected.textContent = text.slice(start + 1);
      code.replaceChildren(text.slice(0, start + 1), selected);
    }
  };
}

/** Share the npm player's selection with the thumbnails and runnable example. */
export function mountDemo(root: HTMLElement) {
  const samples = JSON.parse(root.dataset.samples!) as Glyph[];
  const links = root.querySelectorAll<HTMLAnchorElement>('[data-sample]');
  const svg = root.querySelector<SVGSVGElement>('#songti')!;
  const toggle = root.querySelector<HTMLButtonElement>('#toggle-animation')!;
  const state = root.querySelector('#sample-state')!;
  const explorer = root.querySelector<HTMLAnchorElement>('#open-explorer')!;
  const list = root.querySelector('#thumbnails')!;
  const renderCode = setupCode(root.querySelector('#copy-example')!, root.querySelector('#example-code')!);
  let player: StrokePlayer;

  function updateToggle() {
    toggle.title = player.playing ? 'Pause stroke animation' : 'Resume stroke animation';
    toggle.setAttribute('aria-label', toggle.title);
  }

  function show(glyph: Glyph) {
    const colors = colorsFor(glyph);
    player = createStrokePlayer(svg, glyph, { color: i => colors[i] });
    svg.querySelector('#still')?.remove();
    for (const link of links) {
      if (link.dataset.sample === glyph.char) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    toggle.disabled = false;
    explorer.href = explorerUrl + '#' + glyph.char;
    root.querySelector('#sample-name')!.textContent = glyph.char;

    const buttons = colors.map((color, i) => thumbnail(glyph, i, color, () => {
      player.select(player.selected === i ? null : i);
      updateSelection();
    }));
    list.replaceChildren(...buttons);

    function updateSelection() {
      const index = player.selected;
      buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
      state.textContent = index === null ? `${colors.length} strokes` : `Stroke ${index + 1} of ${colors.length}`;
      renderCode(exampleCode(glyph, index));
      updateToggle();
    }
    updateSelection();
  }

  function fromHash() {
    const hash = location.hash.slice(1);
    const glyph = samples.find(item => encodeURIComponent(item.char) === hash);
    if (glyph) show(glyph);
    else if (!hash || !player) show(samples.find(item => item.char === '宋')!);
  }

  fromHash();
  window.addEventListener('hashchange', fromHash);
  toggle.addEventListener('click', () => {
    if (player.playing) player.pause();
    else player.play();
    updateToggle();
  });
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => queueMicrotask(updateToggle));
}
