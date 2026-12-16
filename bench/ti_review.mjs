import fs from "node:fs";
import assert from "node:assert/strict";
import { tiMedian } from "../geometry/ti-median.mjs";
import { bounds } from "../geometry/shared.mjs";
import { contours, tool } from "../geometry/svg.mjs";
const read = (p) => JSON.parse(fs.readFileSync(p));
const base = "build/ti_v2/",
  dest = "data/candidates/ti_v2/";
const pi = read(base + "ti-pi-checks.json");
const rows = [];
for (const k of read(base + "plan.json").chars) {
  const g = read(base + "glyphs/" + k + ".json"),
    d = read(base + "detail/" + k + ".json"),
    qa = read(base + "detail/" + k + "-qa.json");
  const prior = "build/gsc1_strict1000/glyphs/" + k + ".json",
    has = fs.existsSync(prior);
  const old = read(has ? prior : "data/reviewed/" + k + ".json");
  for (const t of d.ti_strategies) {
    const i = t.stroke - 1,
      path = g.strokes[i],
      name = d.names[i],
      r = tiMedian(path, name);
    assert.equal(r?.kind, t.kind, k);
    const line = g.medians[i],
      before = old.medians[i];
    const box = bounds([
      ...tool.svg.getPolygonApproximation(contours(path)[0], 1),
      ...before,
    ]);
    const state = qa.verdict.blocking.length
      ? "阻断"
      : qa.verdict.verdict === "machine_pass"
        ? "通过"
        : "存疑";
    const votes =
      pi.normal[k] &&
      Object.fromEntries(
        Object.entries(pi).map(([mode, v]) => [mode, v[k].verdicts[i]]),
      );
    rows.push({
      ...t,
      k,
      name,
      path,
      line,
      box,
      before,
      baseline: has ? "上轮 V2" : "历史审核稿",
      edge: r.edge,
      state,
      votes,
    });
  }
}
const json = JSON.stringify(rows, (k, v) =>
  typeof v === "number" ? +v.toFixed(2) : v,
);
fs.mkdirSync(dest, { recursive: true });
fs.writeFileSync(
  dest + "index.html",
  fs.readFileSync("bench/ti_review.html", "utf8").replace("ROWS_JSON", json),
);
console.log(
  rows.length,
  "strokes",
  new Set(rows.map((r) => r.k)).size,
  "characters",
);
