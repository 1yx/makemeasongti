import fs from "node:fs";
import { skeleton } from "../geometry/skeleton.mjs";
const { models, characters } = JSON.parse(fs.readFileSync("data/catalog.json"));
const output = {};
for (const k of process.argv[2]) {
  const atoms = skeleton(k, models);
  if (atoms.length !== characters[k].count)
    throw Error("catalog mismatch " + k);
  output[k] = atoms.map(({ feature, path, points }) => ({
    feature,
    path,
    points: points.map(([x, y]) => [x, 100 - y]),
  }));
}
process.stdout.write(JSON.stringify(output));
