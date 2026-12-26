// Derive role hints from structural data alone. Only seeds have visible pen paths.
import fs from "node:fs";
import path from "node:path";
import {
  classify,
  structuralClass,
  outlineBounds,
} from "./js/stroke-classes.mjs";
import { measureStrokes } from "./js/stroke_dimensions.mjs";

const root = process.argv[2];
const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file)));
const { characters } = read("catalog.json");
const roles = {},
  classes = {},
  vectors = {};
for (const [k, { sequence: seq }] of Object.entries(characters)) {
  roles[k] = seq.map((_, i) => structuralClass(seq, i));
}
for (const char of Object.keys(read("templates/index.json"))) {
  const { strokes } = read(
    "templates/glyphs/" + char.codePointAt(0).toString(16) + ".json",
  );
  const seq = characters[char].sequence;
  const bounds = strokes.map((s) => outlineBounds(s));
  classes[char] = strokes.map((s, i) => classify(seq, i, s, bounds[i])[0]);
  vectors[char] = measureStrokes({
    paths: strokes,
    names: seq.map(([n]) => n),
    bounds,
  }).vectors;
}
process.stdout.write(JSON.stringify({ roles, classes, vectors }));
