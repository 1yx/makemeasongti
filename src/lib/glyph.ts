/** Font-space point, measured in the 1,024-unit glyph square. */
export type Point = [x: number, y: number];
/** An ordered outline and median for every stroke. */
export type Glyph = { char: string; strokes: string[]; medians: Point[][] };
/** Stroke code and the independent references used in the catalogue. */
export type Entry = { seq: string; reference: string; trajectory: string };
/** Entries keyed by their exact Unicode character. */
export type Catalogue = Record<string, Entry>;

// The HTML includes the ordered character list. Source details are fetched
// alongside the drawing, in small pages shared by neighboring characters.
export const PAGE_SIZE = 128;
export const sourcePage = (index: number) => `sources/${Math.floor(index / PAGE_SIZE)}.json`;

export const hex = (char: string) => (char.codePointAt(0) ?? 0).toString(16);
export const format = (number: number) => number.toLocaleString('en-US');

/** Local fragments are fixed here. A dataset string never becomes an arbitrary URL. */
const labels = new Map<string, [string, string]>([
  ['GF0023', ['gf0023', 'GF 0023–2020']],
  ['order.tsv', ['wenjin', 'Wenjin stroke order']],
  ['Make Me a Hanzi', ['makemeahanzi', 'Make Me a Hanzi']],
  ['GlyphWiki', ['glyphwiki', 'GlyphWiki']],
  ['AnimCJK/Ja', ['animcjk', 'AnimCJK (Japanese)']],
  ['AnimCJK/ZhHans', ['animcjk', 'AnimCJK (Simplified Chinese)']],
  ['AnimCJK/ZhHant', ['animcjk', 'AnimCJK (Traditional Chinese)']],
  ['外部逐笔标注', ['annotations', 'Stroke annotations']],
  ['部件逐笔对照', ['components', 'Component comparison']],
  ['逐帧红墨', ['hanzipi', 'Frame-by-frame tracing']],
]);

/** A combined reference has one link per source. Keep raw keys in the title. */
export function sourceLinks(source: string) {
  return (source || 'Not listed').split(' + ').map(raw => {
    const match = labels.get(raw) ?? labels.get(raw.split('/')[0]);
    if (!match) { return { label: raw, href: '', title: raw }; }
    const [id, label] = match;
    return { label, href: `#source-${id}`, title: `About ${label} (${raw})` };
  });
}

/** Accept a literal character or hexadecimal notation without Unicode normalization. */
export function parseQuery(input: string): string {
  const value = input.trim();
  const match = /^(?:U\+|0x)([0-9a-f]{4,6})$/i.exec(value);
  if (!match) { return value; }
  const number = parseInt(match[1], 16);
  return number <= 0x10ffff ? String.fromCodePoint(number) : '';
}

/** Reject mismatched glyphs and malformed coordinates before rendering. */
export function isGlyph(value: Glyph, char: string, count: number) {
  return value?.char === char && Array.isArray(value.strokes) && Array.isArray(value.medians)
    && value.strokes.length === count && value.medians.length === count
    && value.strokes.every(path => typeof path === 'string' && path.startsWith('M'))
    && value.medians.every(line => Array.isArray(line) && line.length >= 2
      && line.every(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)));
}
