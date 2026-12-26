import { makeAnalyzer } from "../src/songti/js/stroke_dimensions.mjs";
import { outlineBounds } from "../src/songti/js/stroke-classes.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { verticalHeadSeam } from "../src/songti/js/stroke-landmarks.mjs";

const cap = { top: 103, right: 60, slope: 0 };
const stem = [
  [0, 0],
  [0, 100],
  [3, 103],
  [60, 77],
  [60, 0],
];
const neighbor = [
  [0, 100],
  [1, 101],
  [3, 103],
  [-30, 145],
  [-60, 80],
];
function covered(stroke, other) {
  return verticalHeadSeam(
    [stroke],
    cap,
    [{ rings: [other] }],
    ([x, y], rings) => (rings[0] === stroke ? y < 100 + x : y > 100 + x),
  );
}

test("short diagonal head cut requires a complete shared segment", () => {
  assert.equal(covered(stem, neighbor), true);
  assert.equal(covered(stem.toReversed(), neighbor.toReversed()), true);
  assert.equal(
    covered(
      stem,
      neighbor.map(([x, y]) => [x, y + 0.2]),
    ),
    false,
  );
  assert.equal(
    covered(stem, [neighbor[0], neighbor[1], ...neighbor.slice(3)]),
    false,
  );
  assert.equal(
    covered(
      [
        [0, 0],
        [0, 103],
        [3, 103],
        [60, 77],
        [60, 0],
      ],
      neighbor,
    ),
    false,
  );
  assert.equal(
    covered(
      [
        [0, 0],
        [0, 100],
        [0, 103],
        [60, 77],
        [60, 0],
      ],
      neighbor,
    ),
    false,
  );
});

test("侗的短斜桥只在撇与竖实际相接时改变头部覆盖", () => {
  const p =
    "M 353.28 812.032 L 356.352 815.104 L 421.888 783.36 " +
    "L 416.768 753.664 L 416.768 -52.224 Q 416.768 -59.392 401.92 -68.608 " +
    "Q 387.072 -77.824 365.568 -77.824 L 353.28 -77.824 Z";
  const neighbor =
    "M 258.048 857.088 L 362.496 822.272 Q 360.448 817.152 356.352 815.104 " +
    "L 353.28 812.032 Q 344.064 801.792 322.56 802.816 L 220 540 Z";
  for (const paths of [[p], [p, neighbor]]) {
    const seq = paths.map((_, i) => [i ? "撇" : "竖"]);
    const g = { seq, paths: paths.map((_, i) => i) };
    const analyze = makeAnalyzer(
      null,
      paths,
      paths.map((s) => outlineBounds(s)),
    );
    assert.deepEqual(analyze(null, g, "paths")[0], [
      "垂竖",
      "直",
      "有",
      paths.length === 1 ? "无" : "有",
      "无",
    ]);
  }
});
