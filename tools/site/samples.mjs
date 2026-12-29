export const TARGET = 896;
export const MAX_SCALE = 2;
const NUMBER = /-?\d*\.?\d+(?:e[+-]?\d+)?/gi;

const round = (v, d) => {
  const k = 10 ** d,
    r = Math.round(v * k) / k;
  return r === 0 ? 0 : r;
};

// [x0, y0, x1, y1] over path coordinates. Release paths use absolute M/L/Q/C/Z only, so numbers come in (x, y) pairs.
export function pathBBox(strokes) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const d of strokes) {
    const n = (d.match(NUMBER) || []).map(Number);
    for (let i = 0; i + 1 < n.length; i += 2) {
      box[0] = Math.min(box[0], n[i]);
      box[2] = Math.max(box[2], n[i]);
      box[1] = Math.min(box[1], n[i + 1]);
      box[3] = Math.max(box[3], n[i + 1]);
    }
  }
  return box;
}

// Recentre the component on `to` (the source glyph centre) and scale it uniformly into TARGET.
// Scaling an outline is rendering it at a larger size, so the shape stays the font's own.
export function normalize(strokes, tracks, to) {
  const box = pathBBox(strokes);
  const from = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const scale = Math.min(
    MAX_SCALE,
    TARGET / (box[2] - box[0]),
    TARGET / (box[3] - box[1]),
  );
  const fx = (x) => to[0] + scale * (x - from[0]);
  const fy = (y) => to[1] + scale * (y - from[1]);
  function transform(d) {
    let i = 0;
    return d.replace(NUMBER, (m) =>
      round(i++ % 2 === 0 ? fx(Number(m)) : fy(Number(m)), 3),
    );
  }
  const result = { scale, from, to, strokes: strokes.map(transform) };
  if (typeof tracks[0] === "string") {
    result.centerline = tracks.map(transform);
  } else {
    result.medians = tracks.map((m) =>
      m.map(([x, y]) => [round(fx(x), 1), round(fy(y), 1)]),
    );
  }
  return result;
}

// Source preference: human-reviewed, then fewest strokes, then lower tier and code point.
export function pickSource(candidates) {
  const ranked = [...candidates].sort(
    (a, b) =>
      b.reviewed - a.reviewed ||
      a.strokeCount - b.strokeCount ||
      a.tier - b.tier ||
      a.char.codePointAt(0) - b.char.codePointAt(0),
  );
  return ranked[0] ?? null;
}

// Reject a doubled component as a source illustration. Both occurrences
// should light up on the character, but the sample must show just one.
export function sample(
  entry,
  { parts, ownership, byChar, preferred, catalog },
) {
  const isSingle = ({ char, numbers, self }) => {
    if (self) return true;
    const id = parts[char][numbers[0]];
    return (
      numbers.length === ownership.leaf(id).length &&
      numbers.every((i) => parts[char][i] === id)
    );
  };
  const choices = entry.members.filter(isSingle).map((m) => ({
    ...m,
    tier: byChar.get(m.char).tier,
    strokeCount: parts[m.char].length,
    reviewed: Number(preferred.has(m.char)),
  }));
  const member =
    pickSource(choices.filter((m) => m.canonical)) ?? pickSource(choices);
  if (!member) return null;
  const { char, numbers } = member;
  const { strokes, medians, centerline } = byChar.get(char);
  const tracks = centerline ?? medians;
  const [left, bottom, right, top] = pathBBox(strokes);
  const n = normalize(
    numbers.map((i) => strokes[i]),
    numbers.map((i) => tracks[i]),
    [(left + right) / 2, (bottom + top) / 2],
  );
  return {
    id: entry.ids[0],
    radical: entry.radical,
    form: entry.form,
    ids: entry.ids,
    source: char,
    stroke_numbers: numbers.map((i) => i + 1),
    stroke_features: numbers.map(
      (i) => catalog.characters[char].sequence[i][0],
    ),
    strokes: n.strokes,
    ...(centerline ? { centerline: n.centerline } : { medians: n.medians }),
    normalization: {
      scale: round(n.scale, 4),
      from: n.from.map((v) => round(v, 1)),
      to: n.to.map((v) => round(v, 1)),
    },
  };
}
