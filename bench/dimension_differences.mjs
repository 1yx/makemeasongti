import fs from "node:fs";
import { axes, makeAnalyzer } from "./stroke_dimensions.mjs";
import { outlineBounds } from "../geometry/stroke-classes.mjs";

const { glyphs, paths } = JSON.parse(
  fs.readFileSync("data/candidates/stroke_atlas/atlas.js", "utf8").slice(12, -1),
);
const expected = JSON.parse(fs.readFileSync("tests/stroke-expectations.json"));
const rows = [];
for (const [id, labels] of Object.entries(expected)) {
  const k = id[0], i = Number(id.slice(1)) - 1;
  const g = glyphs[k];
  const strokes = g ? g.paths.map(j => paths[j]) :
    JSON.parse(fs.readFileSync(`data/candidates/gsc1_quad3500/glyphs/${k}.json`)).strokes;
  const seq = g?.seq ?? JSON.parse(fs.readFileSync("data/catalog.json")).characters[k].sequence;
  const sizes = strokes.map(p => outlineBounds(p));
  const analyze = makeAnalyzer(null, strokes, sizes);
  const actual = analyze(null, { seq: seq.map(([n]) => [n]), paths: strokes.map((_, j) => j) }, "paths")[i] ?? axes.map(() => null);
  const manual = axes.map(a => labels[a] ?? null);
  const diff = axes.filter((_, j) => manual[j] !== null && manual[j] !== actual[j]);
  if (diff.length) rows.push({ id, k, i, name: seq[i][0], strokes, size: sizes[i], actual, manual, diff });
}
rows.sort((a, b) => axes.indexOf(a.diff[0]) - axes.indexOf(b.diff[0]));
const data = { rows, axes, total: Object.keys(expected).length };
const html = fs.readFileSync(new URL("dimension_differences.html", import.meta.url), "utf8");
fs.mkdirSync("build/order_validation", { recursive: true });
fs.writeFileSync("build/order_validation/dimensions.html",
  html.replace("/*DATA*/", () => JSON.stringify(data).replaceAll("<", "\\u003c")));
console.log(rows.map(r => r.id).join(" "), rows.length, rows.flatMap(r => r.diff).length);
