import { createInterface } from "node:readline";
import { outlineBounds } from "../geometry/stroke-classes.mjs";
import { makeAnalyzer } from "../bench/stroke_dimensions.mjs";

for await (const line of createInterface({ input: process.stdin })) {
  const { k, seq, paths, withEnds } = JSON.parse(line);
  const analyze = makeAnalyzer(
    null,
    paths,
    paths.map((p) => outlineBounds(p)),
  );
  const flatEnds = [];
  const vectors = analyze(k, { seq, paths: paths.map((_, i) => i), flatEnds }, "paths");
  console.log(JSON.stringify(withEnds ? { vectors, flatEnds } : vectors));
}
