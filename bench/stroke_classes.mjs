import { vertical } from "./vertical_atlas.mjs";
import fs from "node:fs";
import {
  axes,
  bends,
  folds,
  lifting,
  describe,
  makeAnalyzer,
} from "./stroke_dimensions.mjs";
import { turnSerifs } from "../geometry/turn-serifs.mjs";
import { pathToRings } from "../geometry/outline-median.mjs";
import { outlineBounds } from "../geometry/stroke-classes.mjs";
const { glyphs, paths } = JSON.parse(fs.readFileSync(0, "utf8")),
  out = process.argv[2];
const dims = [],
  groups = [],
  byKey = new Map();
const stats = {};
const analyze = makeAnalyzer(glyphs, paths, dims);
for (const [k, g] of Object.entries(glyphs)) {
  // 历史稿（old）只保留路径下标供走势标记用，不再分类——页面不展示旧稿分组。
  for (const field of ["paths"]) {
    if (!g[field]) continue;
    for (const id of g[field]) dims[id] ??= outlineBounds(paths[id]);
    const lines = g[field + "Lines"];
    const features = analyze(k, g, field);
    for (const [i, confirmed] of Object.entries(g.confirmedLabels ?? {})) {
      if (String(confirmed) !== String(features[i])) (g.inferred ??= {})[i] = features[i];
      features[i] = confirmed;
    }
    delete g.confirmedLabels;
    g[field + "Ends"] = lines.map((line) =>
      [line[0], line.at(-1)].map((p) => p.map(Math.round)),
    );
    delete g[field + "Lines"];
    g[field + "Groups"] = g[field].map((id, i) => {
      const turns = turnSerifs(g.seq[i][0], pathToRings(paths[id]));
      if (turns.length) (g.turns ??= {})[i] = turns;
      const n = g.seq[i][0],
        vec = features[i],
        name = describe(vec);
      const key = n + "·" + name;
      if (!byKey.has(key)) {
        byKey.set(key, groups.length);
        groups.push([
          n,
          name,
          axes.map((a, j) => a + " " + vec[j]).join("　"),
          vec,
        ]);
      }
      if (field === "paths") stats[key] = (stats[key] ?? 0) + 1;
      return byKey.get(key);
    });
  }
}
console.log(
  Object.keys(glyphs).length,
  paths.length,
  groups.length,
  Object.values(stats).reduce((a, b) => a + b, 0),
);
fs.writeFileSync(
  out + "/atlas.js",
  "const ATLAS=" +
    JSON.stringify({
      glyphs,
      paths,
      dims,
      groups,
      vertical,
      axes,
      bends,
      folds,
      lifting,
    }) +
    ";",
);
fs.writeFileSync(out + "/counts.json", JSON.stringify(stats, null, 2));
