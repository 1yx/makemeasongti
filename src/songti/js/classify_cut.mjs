import { createInterface } from "node:readline";
import { outlineBounds } from "./stroke-classes.mjs";
import { makeAnalyzer } from "./stroke_dimensions.mjs";

for await (const line of createInterface({ input: process.stdin })) {
  const { seq, paths, withEnds } = JSON.parse(line);
  let bounds;
  try {
    bounds = paths.map((p) => outlineBounds(p));
  } catch (error) {
    // A degenerate trial cut must not terminate the shared classifier.
    if (!withEnds || error.message !== "empty path") throw error;
    console.log(JSON.stringify({ error: error.message }));
    continue;
  }
  const analyze = makeAnalyzer(null, paths, bounds);
  const flatEnds = [];
  const vectors = analyze(
    null,
    { seq, paths: paths.map((_, i) => i), flatEnds },
    "paths",
  );
  console.log(JSON.stringify(withEnds ? { vectors, flatEnds } : vectors));
}
