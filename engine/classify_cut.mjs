import { createInterface } from "node:readline";
import { classify } from "../geometry/stroke-classes.mjs";
for await (const line of createInterface({ input: process.stdin })) {
  const { k, seq, paths } = JSON.parse(line);
  console.log(
    JSON.stringify(
      paths.map((p, i) => (p ? classify(k, { seq }, i, p)[0] : null)),
    ),
  );
}
