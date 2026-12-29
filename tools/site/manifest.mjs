// Point (schema 1) and SVG (schema 2) exports. Only finalized, already ordered drawings enter here.
import { createHash } from "node:crypto";
import { Ownership } from "./ids.mjs";
import { assignments, RadicalForms, numberOfKey } from "./radicals.mjs";
import { compareRadicals, groupForms } from "./groups.mjs";
import { sample } from "./samples.mjs";

const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex");
const byCodePoint = (a, b) => a.char.codePointAt(0) - b.char.codePointAt(0);

// JS number formatting and Unicode scalar order are part of the website protocol.
export function releaseFingerprint(drawings) {
  const lines = [...drawings]
    .sort(byCodePoint)
    .map(
      ({ char, strokes, medians, centerline }) =>
        char + " " + sha(JSON.stringify({ char, strokes, medians, centerline })),
    );
  return sha(lines.join("\n"));
}

export function buildManifest({
  release,
  catalog,
  unihan,
  preferred = [],
  generatedAt,
}) {
  const sorted = [...release].sort(byCodePoint);
  const byChar = new Map(sorted.map((g) => [g.char, g]));
  if (!byChar.size || byChar.size !== release.length)
    throw Error("Empty or duplicated release");
  const svg = "centerline" in sorted[0];
  const tables = assignments(unihan, new Set(byChar.keys()));
  const ownership = new Ownership(catalog);
  const forms = new RadicalForms(catalog, tables);
  const groups = new Map(),
    parts = {},
    members = new Map();
  for (const glyph of sorted) {
    const { char, tier, strokes, medians, centerline } = glyph;
    const paths = svg ? centerline : medians;
    const meta = catalog.characters[char];
    if (
      !meta ||
      meta.tier !== tier ||
      ![1, 2, 3].includes(tier) ||
      !strokes.length ||
      !Array.isArray(paths) ||
      (svg ? "medians" in glyph : "centerline" in glyph) ||
      strokes.length !== paths.length ||
      strokes.length !== meta.sequence.length
    ) {
      throw Error("Release and IDS disagree for " + char);
    }
    // Check leaf expansion first, including missing operands and reference cycles.
    ownership.leaf(char);
    const key = tables.keys.get(char);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(char);
  }
  const sources = {
    parts,
    ownership,
    byChar,
    preferred: new Set(preferred),
    catalog,
  };
  const components = [],
    missing = [],
    dropped = [];
  for (const key of [...groups.keys()].sort(compareRadicals)) {
    const chars = groups.get(key);
    const classified = forms.classify(chars, numberOfKey(key));
    for (const ch of chars)
      parts[ch] = ownership.parts(ch, classified.results.get(ch).paths);
    const grouped = groupForms(key, classified, parts);
    dropped.push(...grouped.dropped);
    for (const entry of grouped.entries) {
      const component = sample(entry, sources);
      if (component) components.push(component);
      else missing.push(entry.form);
    }
    for (const ch of chars)
      members.set(ch, {
        tier: byChar.get(ch).tier,
        radical: key,
        form: grouped.formOf.get(ch),
        pos: classified.results.get(ch).pos,
        parts: parts[ch],
      });
  }
  const characters = Object.fromEntries(
    sorted.map(({ char }) => [char, members.get(char)]),
  );
  return {
    manifest: {
      schema: svg ? 2 : 1,
      generated_at: generatedAt,
      release: {
        accepted: sorted.length,
        release_sha256: releaseFingerprint(sorted),
      },
      components,
      characters,
    },
    missing,
    dropped,
  };
}
