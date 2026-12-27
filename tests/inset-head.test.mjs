import test from "node:test";
import assert from "node:assert/strict";
import { measureStrokes } from "../src/songti/js/stroke_dimensions.mjs";

test("内收直斜桥与外露斜顶、点接触及穿越分开判定", () => {
  const stem = "M 0 320 L 50 295 L 64 260 L 64 15 Q 45 0 0 0 Z";
  function cap(other) {
    const paths = [stem, other];
    return measureStrokes({ paths, names: ["竖", "横折"] }).vectors[0];
  }
  const expected = ["垂竖", "直", "有", "有", "无"];
  assert.deepEqual(
    cap("M 50 295 L 350 295 L 350 0 L 305 0 L 305 260 L 64 260 Z"),
    expected,
  );
  for (const x of [50, 90])
    assert.notDeepEqual(
      cap(`M ${x} 295 L 350 295 L 350 0 L 305 0 L 305 260 L 90 260 Z`),
      expected,
    );
  assert.notDeepEqual(
    cap("M -50 290 L 350 290 L 350 0 L 305 0 L 305 260 L -50 260 Z"),
    expected,
  );
});
