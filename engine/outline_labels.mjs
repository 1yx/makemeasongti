import fs from "node:fs";
import {
  classify,
  structuralClass,
  outlineBounds,
} from "../geometry/stroke-classes.mjs";
import { makeAnalyzer, revisedAxes } from "../bench/stroke_dimensions.mjs";
const catalog = JSON.parse(fs.readFileSync("data/catalog.json")).characters;
const { files, targets } = JSON.parse(fs.readFileSync(0, "utf8"));
const labels = {},
  roles = {},
  vectors = {};
const { glyphs, paths, groups } = JSON.parse(
  fs
    .readFileSync("data/candidates/stroke_atlas/atlas.js", "utf8")
    .slice("const ATLAS=".length, -1),
);

const dims = [],
  analyze = makeAnalyzer(glyphs, paths, dims);
for (const k of targets) {
  const seq = catalog[k].sequence;
  roles[k] = seq.map((_, i) => structuralClass(k, { seq }, i));
}
for (const [k, file] of Object.entries(files)) {
  const { strokes } = JSON.parse(fs.readFileSync(file)),
    seq = catalog[k].sequence;
  labels[k] = strokes.map((path, i) => classify(k, { seq }, i, path)[0]);
  const g = glyphs[k];
  if (
    g &&
    g.paths.length === strokes.length &&
    strokes.every((s, i) => paths[g.paths[i]] === s)
  ) {
    // Re-evaluate inset caps without discarding unrelated reviewed labels.
    for (const id of g.paths) dims[id] ??= outlineBounds(paths[id]);
    const fresh = analyze(k, {seq, paths: g.paths}, "paths");
    vectors[k] = g.pathsGroups.map((id, i) => {
      const original = groups[id][3], v = fresh[i];
      // Keep the four reviewed end labels when reclassifying the leading leg.
      if (seq[i][0] === "竖折折钩" && v)
        return [v[0], ...original.slice(1)];
      if (["竖","撇"].includes(seq[i][0]) && v?.[3] === "有" &&
          v[1] !== "无" && original[1] === "无" && original[3] === "无")
        return [original[0], v[1], original[2], v[3], seq[i][0] === "撇" ? v[4] : original[4]];
      return revisedAxes(seq[i][0], original, v);
    });
  } else {
    const ids = strokes.map((p) => {
      const id = paths.push(p) - 1;
      dims[id] = outlineBounds(p);
      return id;
    });
    vectors[k] = analyze(k, { seq, paths: ids }, "paths");
  }
}
process.stdout.write(JSON.stringify({ labels, roles, vectors }));
