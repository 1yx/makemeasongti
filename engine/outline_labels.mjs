import fs from "node:fs";
import { classify, structuralClass } from "../geometry/stroke-classes.mjs";
import { pathToRings } from "../geometry/outline-median.mjs";
const catalog = JSON.parse(fs.readFileSync("data/catalog.json")).characters;
const { files, targets } = JSON.parse(fs.readFileSync(0, "utf8"));
const labels = {},
  roles = {};
for (const k of targets) {
  const seq = catalog[k].sequence;
  roles[k] = seq.map((_, i) => structuralClass(k, { seq }, i));
}
for (const [k, file] of Object.entries(files)) {
  const { strokes } = JSON.parse(fs.readFileSync(file)),
    seq = catalog[k].sequence;
  labels[k] = strokes.map((path, i) => [
    classify(k, { seq }, i, path)[0],
    pathToRings(path),
  ]);
}
process.stdout.write(JSON.stringify({ labels, roles }));
