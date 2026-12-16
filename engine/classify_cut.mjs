import { createInterface } from "node:readline";
import { outlineBounds } from "../geometry/stroke-classes.mjs";
import { makeAnalyzer } from "../bench/stroke_dimensions.mjs";
import { profile, distance, vertical } from "../bench/vertical_atlas.mjs";

// Use cohort profiles for the vertical classifier as well. A particular
// example (including the current character) cannot define a reference shape.
const median = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
function profiles(samples, target) {
  const groups = new Map();
  for (const [k, [, head, tail, covered], p] of samples) {
    if (k === target) continue;
    const v = vertical.find(
      (g) =>
        g.family.endsWith(tail + "尾部衬线") &&
        (head === "无"
          ? !g.detail.includes("衬线")
          : g.detail.startsWith(head)) &&
        g.detail.includes("头部被覆盖") === (covered === "有"),
    );
    if (!v) continue;
    if (!groups.has(v.label)) groups.set(v.label, []);
    groups.get(v.label).push(p);
  }
  return Array.from(groups)
    .filter(([, items]) => items.length >= 2)
    .map(([label, items]) => {
      const edge = (side) =>
        items[0][side].map((_, j) => median(items.map((s) => s[side][j])));
      return [
        label,
        {
          head: edge("head"),
          tail: edge("tail"),
          overhang: median(items.map((s) => s.overhang)),
        },
      ];
    });
}
let samples, prev, refs;
for await (const line of createInterface({ input: process.stdin })) {
  const { k, seq, paths, lines, verticals } = JSON.parse(line);
  if (verticals) {
    samples = verticals;
    continue;
  }
  if (k !== prev) {
    refs = seq.some(([n]) => n === "竖") ? profiles(samples, k) : [];
    prev = k;
  }
  const verticalMatch = (_, i, id) => {
    const p = profile(paths[id]);
    if (!p || !refs.length) throw Error("竖画证据不足");
    return refs.reduce((a, b) =>
      distance(p, a[1]) <= distance(p, b[1]) ? a : b,
    );
  };
  try {
    const analyze = makeAnalyzer(
      null,
      paths,
      paths.map((p) => outlineBounds(p)),
      verticalMatch,
    );
    console.log(
      JSON.stringify(
        analyze(k, { seq, paths: paths.map((_, i) => i) }, "paths", lines),
      ),
    );
  } catch (e) {
    if (e.message !== "竖画证据不足") throw e;
    console.log(JSON.stringify(seq.map(() => null)));
  }
}
