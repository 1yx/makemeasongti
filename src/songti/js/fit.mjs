// Fit directed pen paths in font coordinates. All output remains a draft.
import { makeRestorer } from "./restore.mjs";
import { shouldReverse } from "./direction.mjs";
import { outlineMedian, outlineMedianForStroke } from "./outline-median.mjs";
import { tiMedian } from "./ti-median.mjs";
import { pullOutsideMedianPoints } from "./median-outside.mjs";

export function fitMedians({ ink, names, draft }) {
  if (
    names.length !== draft.strokes.length ||
    names.length !== draft.medians.length
  ) {
    throw new Error("Stroke and guide counts differ");
  }
  const strokes = draft.strokes.map(makeRestorer(ink));
  const fallback = [];
  const reversed = [];
  const medians = strokes.map((path, index) => {
    const guide = draft.medians[index];
    const name = names[index];
    if (!path || !guide?.length)
      throw new Error(`Empty stroke or guide at ${index + 1}`);

    // A rising stroke has a directional, edge-based fit of its own.
    const rise = tiMedian(path, name);
    if (rise) return rise.line;
    let profile;
    try {
      profile = outlineMedianForStroke(path, name, guide);
    } catch (error) {
      if (
        error instanceof TypeError ||
        error instanceof SyntaxError ||
        error instanceof ReferenceError
      )
        throw error;
      profile = { reason: error.message };
    }
    let line = profile?.line;
    if (!line) {
      fallback.push({
        slot: index + 1,
        reason: profile?.reason ?? "profile unavailable",
      });
      line = outlineMedian(path, name).points ?? guide;
    }
    if (!shouldReverse(line, guide, name)) return line;
    reversed.push(index + 1);
    return line.slice().reverse();
  });
  const pulled = pullOutsideMedianPoints(strokes, medians);
  const glyph = {
    char: draft.char,
    strokes,
    medians: pulled.medians ?? medians,
  };
  return { glyph, fallback, reversed };
}
