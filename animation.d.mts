import type { Glyph } from './index.js'

export interface StrokePlayerOptions {
  /** Autoplay respects prefers-reduced-motion. Default true. */
  autoplay?: boolean
  /** Repeat the full character. Default true. */
  loop?: boolean
  /** Positive playback speed multiplier. Default 1. */
  speed?: number
  /** Stroke fill, or a function of the original zero-based index. Default currentColor. */
  color?: string | ((index: number) => string)
  /** Background drawing. Supply null to hide it. */
  guideColor?: string | null
}

export interface StrokePlayer {
  readonly playing: boolean
  /** Zero-based index of the current stroke. */
  readonly index: number
  /** Fraction drawn of the current stroke, from 0 to 1. */
  readonly progress: number
  readonly selected: number | null
  play(): void
  pause(): void
  /** Repeat one isolated stroke, or return to the full sequence with null. */
  select(index: number | null): void
  /** Pause on a particular frame. Seeking outside a selection clears it. */
  seek(index: number, fraction: number): void
  /** Release animation frames and listeners and remove the player's SVG layer. */
  destroy(): void
}

export function createStrokePlayer(
  svg: SVGSVGElement,
  glyph: Glyph,
  options?: StrokePlayerOptions,
): StrokePlayer

/** Time a single stroke for a custom SVG or Canvas renderer. Coordinates stay in font space. */
export function strokeMotion(shape: Path2D, centerline: string): {
  length: number
  /** Trace the original curves up to a distance in font units. Defaults to the complete path. */
  trace(distance?: number): { line: Path2D; start: [x: number, y: number]; end: [x: number, y: number] }
  frame(progress: number): { clip: string; distance: number }
}
