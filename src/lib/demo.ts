import { hex, type Glyph } from './glyph';
import { strokeColorHex } from './rainbow';

export const transform = 'translate(0 900) scale(1 -1)';

export function colorsFor(glyph: Glyph) {
  return glyph.strokes.map((_, i) => strokeColorHex(i, glyph.strokes.length));
}

/** The live sample and the walkthrough use the same imports and colors. */
export function playerSetup(glyph: Glyph) {
  const colors = colorsFor(glyph).map(value => `'${value}'`);
  const lines: string[] = [];
  for (let i = 0; i < colors.length; i += 4) {
    lines.push('  ' + colors.slice(i, i + 4).join(', '));
  }
  return [
    "import { createStrokePlayer } from 'makemeasongti/animation'",
    `import glyph from 'makemeasongti/glyphs/${hex(glyph.char)}.json'`,
    '',
    "const svg = document.querySelector('#songti')",
    'const colors = [',
    lines.join(',\n'),
    ']',
    'const player = createStrokePlayer(svg, glyph, {',
    '  color: i => colors[i]',
    '})',
  ].join('\n');
}

/** The copyable sample reproduces both the selected index and its original color. */
export function exampleCode(glyph: Glyph, index: number | null) {
  return [
    playerSetup(glyph),
    index === null ? '// The whole character loops automatically.' : `player.select(${index}) // Loop stroke ${index + 1}`,
  ].join('\n');
}
