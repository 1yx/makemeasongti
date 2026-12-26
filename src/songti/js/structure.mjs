import fs from "node:fs";
import { skeleton } from "./skeleton.mjs";
import path from "node:path";

const dir = process.argv[2];
const { models, characters } = JSON.parse(
  fs.readFileSync(path.join(dir, "catalog.json")),
);
const directory = path.join(dir, "structures");
fs.mkdirSync(directory);
for (const k of Object.keys(
  JSON.parse(fs.readFileSync(path.join(dir, "input.json"))),
)) {
  const atoms = skeleton(k, models);
  if (atoms.length !== characters[k].count)
    throw Error("catalog mismatch " + k);
  if (atoms.some(({ feature }, i) => feature !== characters[k].sequence[i][0]))
    throw Error("structural stroke labels disagree with the catalog for " + k);
  const strokes = atoms.map(({ feature, path, points }) => ({
    feature,
    path,
    points: points.map(([x, y]) => [x, 100 - y]),
  }));
  fs.writeFileSync(
    path.join(directory, k.codePointAt(0).toString(16) + ".json"),
    JSON.stringify({ char: k, strokes }),
    { flag: "wx" },
  );
}
