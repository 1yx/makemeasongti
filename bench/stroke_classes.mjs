import { execFileSync } from "node:child_process";
import { restore } from "../engine/restore.mjs";
import { vertical } from "./vertical_atlas.mjs";
import fs from "node:fs";
import {
  axes,
  describe,
  makeAnalyzer,
  revisedAxes,
} from "./stroke_dimensions.mjs";
import { turnSerifs } from "../geometry/turn-serifs.mjs";
import { pathToRings } from "../geometry/outline-median.mjs";
import { outlineBounds } from "../geometry/stroke-classes.mjs";
// Display examples only. These labels never enter the classifier.
const lifting = {
  常规提: ["距7", "打3"],
  齐提: ["蟹18", "蜇12", "蚕9"],
  点水提: ["冲2", "次2", "汉3", "江3", "冯2"],
};
const bends = {
  横折倾弯钩: ["乙1", "吃6"],
  横折垂弯钩: ["丸2", "仇4", "轨6"],
};
const folds = { 齐横直折: ["巾2"], 齐横弧折: ["勺2"], 倾横折: ["也1"] };
const { glyphs, paths } = JSON.parse(fs.readFileSync(0, "utf8")),
  out = process.argv[2];
const dims = [],
  groups = [],
  byKey = new Map();
const stats = {};
const analyze = makeAnalyzer(glyphs, paths, dims);
// Preserve original path IDs for fingerprints and historical comparisons.
const jobs = {};
for (const [k, g] of Object.entries(glyphs)) {
  if (!g.seq.some(([n]) => n === "竖")) continue;
  for (const id of g.paths) dims[id] ??= outlineBounds(paths[id]);
  const slots = analyze(k, {...g}, "paths").flatMap((vec,i) =>
    vec?.[0] === "变宽垂竖" ? [i] : []);
  if (slots.length) jobs[k] = [g.seq.map(([n]) => n), g.paths.map(id => paths[id]), slots];
}
const normalized = JSON.parse(execFileSync(process.argv[3], ["-m", "bench.atlas_stems"], {
  input: JSON.stringify(jobs), maxBuffer: 16*1024*1024,
}));
for (const [k, edits] of Object.entries(normalized)) {
  if (!Object.keys(edits).length) continue;
  const g = glyphs[k];
  g.sourcePaths = g.paths.slice();
  for (const [i, path] of Object.entries(edits)) {
    g.paths[i] = paths.push(restore(jobs[k][1].join(" "), path)) - 1;
  }
}
for (const [k, g] of Object.entries(glyphs)) {
  // 历史稿（old）只保留路径下标供走势标记用，不再分类——页面不展示旧稿分组。
  for (const field of ["paths"]) {
    if (!g[field]) continue;
    for (const id of g[field]) dims[id] ??= outlineBounds(paths[id]);
    const lines = g[field + "Lines"];
    const features = analyze(k, g, field);
    for (const [i, confirmed] of Object.entries(g.confirmedLabels ?? {})) {
      if (String(confirmed) !== String(features[i])) (g.inferred ??= {})[i] = features[i];
      features[i] = revisedAxes(g.seq[i][0], confirmed, features[i]);
    }
    delete g.confirmedLabels;
    g[field + "Ends"] = lines.map((line) =>
      [line[0], line.at(-1)].map((p) => p.map(Math.round)),
    );
    delete g[field + "Lines"];
    g[field + "Groups"] = g[field].map((id, i) => {
      if (!features[i]) throw new Error(`${k} 第 ${i+1} 笔轮廓分类证据不足，无法发布图谱`);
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
for (const g of Object.values(glyphs)) {
  if (!g.sourcePaths) continue;
  g.normalizedPaths = g.paths;
  g.paths = g.sourcePaths;
  delete g.sourcePaths;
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
