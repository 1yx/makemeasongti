import assert from "node:assert/strict";
import { test } from "node:test";
import { measureStrokes } from "../src/songti/js/stroke_dimensions.mjs";

function sweep(x, y = 0) {
  return `M ${x + 80} ${y + 260} L ${x + 40} ${y + 260} L ${x} ${y + 95} L ${x + 70} ${y} L ${x + 95} ${y + 24} L ${x + 36} ${y + 110} Z`;
}

function forms(paths, names = paths.map(() => "撇点")) {
  return measureStrokes({ paths, names }).vectors.map((v) => v?.[0]);
}

test("aligned sweeps depend on relative outlines and tolerate intervening strokes", () => {
  const row = [sweep(50), sweep(160), sweep(270)];
  const expected = row.map(() => "连三撇点");
  assert.deepEqual(forms(row), expected);
  assert.deepEqual(forms(row.slice().reverse()), expected);
  const separate = "M 600 420 L 870 420 L 870 390 L 600 390 Z";
  const names = ["撇点", "横", "撇点", "撇点"];
  const mixed = forms([row[0], separate, ...row.slice(1)], names);
  assert.deepEqual([mixed[0], mixed[2], mixed[3]], expected);
});
test("a stack or remote pen does not turn three names into a horizontal row", () => {
  for (const paths of [
    [sweep(50), sweep(50, 300), sweep(50, 600)],
    [sweep(50), sweep(160), sweep(780)],
    [sweep(50), sweep(50), sweep(160)],
  ]) {
    assert.deepEqual(
      forms(paths),
      paths.map(() => "常规撇点"),
    );
  }
});
test("paths, names and boxes stay aligned", () => {
  assert.throws(
    () => measureStrokes({ paths: [sweep(50)], names: [] }),
    RangeError,
  );
  assert.throws(
    () => measureStrokes({ paths: [sweep(50)], names: ["撇点"], bounds: [] }),
    RangeError,
  );
});
