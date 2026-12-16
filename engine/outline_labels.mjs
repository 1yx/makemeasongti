import fs from "node:fs";
import {
  classify,
  structuralClass,
  outlineBounds,
} from "../geometry/stroke-classes.mjs";
import { makeAnalyzer } from "../bench/stroke_dimensions.mjs";
import { profile } from "../bench/vertical_atlas.mjs";
const catalog = JSON.parse(fs.readFileSync("data/catalog.json")).characters;
const { files, targets, judges } = JSON.parse(fs.readFileSync(0, "utf8"));
const labels = {},
  roles = {},
  vectors = {},
  verticals = [];
const { glyphs, paths, groups } = JSON.parse(
  fs
    .readFileSync("data/candidates/stroke_atlas/atlas.js", "utf8")
    .slice("const ATLAS=".length, -1),
);
const approved = new Set(judges);
const dims = [],
  analyze = makeAnalyzer(glyphs, paths, dims);
for (const k of targets) {
  const seq = catalog[k].sequence;
  roles[k] = seq.map((_, i) => structuralClass(k, { seq }, i));
}
for (const [k, file] of Object.entries(files)) {
  const { strokes, medians } = JSON.parse(fs.readFileSync(file)),
    seq = catalog[k].sequence;
  labels[k] = strokes.map((path, i) => classify(k, { seq }, i, path)[0]);
  const g = glyphs[k];
  if (
    g &&
    g.paths.length === strokes.length &&
    strokes.every((s, i) => paths[g.paths[i]] === s)
  ) {
    vectors[k] = g.pathsGroups.map((id) => groups[id][3]);
  } else {
    const ids = strokes.map((p) => {
      const id = paths.push(p) - 1;
      dims[id] = outlineBounds(p);
      return id;
    });
    vectors[k] = analyze(k, { seq, paths: ids }, "paths", medians);
  }
  if (approved.has(k))
    seq.forEach(([n], i) => {
      if (n !== "竖" || vectors[k][i][0] !== "垂竖") return;
      const p = profile(strokes[i]);
      if (p) verticals.push([k, vectors[k][i], p]);
    });
}
process.stdout.write(JSON.stringify({ labels, roles, vectors, verticals }));
