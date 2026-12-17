import { createInterface } from "node:readline";
import { outlineBounds } from "../geometry/stroke-classes.mjs";
import { makeAnalyzer } from "../bench/stroke_dimensions.mjs";

for await (const line of createInterface({ input: process.stdin })) {
  const { k, seq, paths } = JSON.parse(line);
  const analyze = makeAnalyzer(
    null,
    paths,
    paths.map((p) => outlineBounds(p)),
  );
  console.log(
    JSON.stringify(analyze(k, { seq, paths: paths.map((_, i) => i) }, "paths")),
  );
}
