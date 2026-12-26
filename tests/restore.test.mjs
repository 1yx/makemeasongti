import test from "node:test";
import assert from "node:assert/strict";
import { makeRestorer, restore } from "../src/songti/js/restore.mjs";

// B(i/24) = (i,i²), so a subarc from i to j has control ((i+j)/2, i*j).
const raw = "M 0 0 Q 12 0 24 576 L 0 600 Z";
const vertex = (i) => [i, i * i].join(" ");
const chain = (i, j) =>
  Array.from({ length: Math.abs(i - j) + 1 }, (_, k) =>
    vertex(i + Math.sign(j - i) * k),
  ).join(" L ");

test("all forward and reverse subarcs preserve cut endpoints and bridges", () => {
  const fix = makeRestorer(raw);
  for (let i = 0; i <= 24; i++)
    for (let j = 0; j <= 24; j++) {
      if (Math.abs(i - j) < 2) continue;
      const seam = " L 27.123456 133.45678 L 0 600 Z";
      const path = "M " + chain(i, j) + seam;
      const result = fix(path);
      const [x, y] = result.split(" Q ")[1].split(" ").map(Number);
      assert.ok(
        Math.abs(x - (i + j) / 2) < 1e-10 && Math.abs(y - i * j) < 1e-10,
      );
      assert.ok(result.startsWith("M " + vertex(i) + " Q "));
      assert.ok(
        result.endsWith(
          " " + vertex(j) + seam.slice(0, -2) + " L " + vertex(i) + " Z",
        ),
      );
      assert.equal(fix(result), result);
    }
});

test("the explicit closing vertex is never removed twice", () => {
  for (const end of [" Z", " L 0 0 Z", " L 0 0 L 0 0 Z"]) {
    const path = "M 0 0 L 100 0 L 100 35 L 0 35" + end;
    assert.equal(restore(raw, path), path);
  }
});

test("retain existing curve controls and pixel patches in mixed paths", () => {
  const head = "M -8 9 Q -4.110 1 0 0 L 4 16";
  const patch = " M 51 50 L 51.25 50 L 51.25 49.75 L 51 49.75 L 51 50 Z";
  const path = head + " L " + chain(5, 13) + " L -8 9" + patch;
  const result = restore(raw, path);
  assert.ok(result.startsWith(head + " Q "));
  assert.ok(result.endsWith(" L -8 9" + patch));
  assert.equal(restore(raw, result), result);
});

test("a retained arc may straddle M or include auxiliary collinear points", () => {
  const circle = "M " + chain(12, 24) + " L -2 600 L " + chain(0, 11) + " Z";
  const split = "M 0 0 L 0.5 0.5 L " + chain(1, 24) + " L -2 600 Z";
  for (const s of [circle, split]) {
    const out = restore(raw, s);
    assert.equal(out, "M 0 0 Q 12 0 24 576 L -2 600 L 0 0 Z");
    assert.equal(restore(raw, out), out);
  }
});

test("no extrapolation across a single chord, an off-grid cut or a missing sample", () => {
  for (const s of [
    "M 1 1 L 2 4 L 5 25 L 0 20 Z",
    "M 0 0 L 1 1 L 1.5 2.51 L 2 4 L 0 20 Z",
  ])
    assert.equal(restore(raw, s), s);
  const path = "M 1.5 2.5 L " + chain(2, 6) + " L 6.5 42.5 L 30 80 Z";
  const out = restore(raw, path);
  assert.ok(out.startsWith("M 1.5 2.5 L 2 4 Q "));
  assert.ok(out.endsWith(" 6 36 L 6.5 42.5 L 30 80 L 1.5 2.5 Z"));
});

test("each source and each subpath is handled independently, including collisions", () => {
  const another = " M 0 0 Q 12 0.001 24 570 L 0 600 Z";
  const source = raw + another;
  const result = restore(
    source,
    "M " + chain(0, 24) + " L -1 600 Z M " + chain(18, 8) + " L 0 400 Z",
  );
  assert.ok(result.startsWith("M 0 0 Q 12 0 24 576 "));
  assert.equal(result.match(/Q/g).length, 2);
  assert.equal(restore(source, result), result);
});
