/** Coordinates in a 1024-unit square, with positive y pointing up. */
export type Point = [x: number, y: number]

export interface Glyph {
  char: string
  /** SVG path data in writing order. */
  strokes: string[]
  /** One directed polyline per stroke, from pen down to pen up. */
  medians: Point[][]
}

/**
 * Read one Unicode character without normalization. Missing characters return undefined.
 * The optional HTTP(S) directory points directly to the individual glyph files.
 */
export function getCharacter(character: string, glyphsURL?: string): Promise<Glyph | undefined>

export interface CatalogueEntry {
  /** Five-category stroke order, one digit per stroke. */
  seq: string
  reference: string
  trajectory: string
  status: 'passed'
}

export type Catalogue = Partial<Record<string, CatalogueEntry>>

export interface Summary {
  glyphs: number
  strokes: number
  passed: number
  graphics: string
  /** Source stroke count and count used in this drawing, where they differ. */
  conflicts: Partial<Record<string, { csv: number; used: number }>>
  references: string
  inspector: string
  audit: string
  sources: Partial<Record<string, number>>
}
