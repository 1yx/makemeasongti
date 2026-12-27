import assert from "node:assert/strict";
import test from "node:test";
import { outlineMedianForStroke } from "../src/songti/js/outline-median.mjs";

// A hand-drawn rectangular stem. Both guides have the same length and opposite
// starts, including when submitted in the same long-lived Node worker.
const outline = "M 80 525 L 875 525 L 875 465 L 80 465 Z";
const forward = [
  [80, 495],
  [875, 495],
];
const backward = forward.slice().reverse();

test("an unnamed stroke follows this guide, independent of requests before it", () => {
  const fit = (guide) => {
    const result = outlineMedianForStroke(outline, null, guide);
    assert.equal(result.reason, null);
    return result.line;
  };
  const first = fit(forward);
  assert.ok(first[0][0] < first.at(-1)[0]);
  assert.deepEqual(fit(backward), first.slice().reverse());
  assert.deepEqual(fit(forward), first);
});

test("a named stroke keeps its intrinsic direction", () => {
  const { line } = outlineMedianForStroke(outline, "横", backward);
  assert.ok(line[0][0] < line.at(-1)[0]);
});
