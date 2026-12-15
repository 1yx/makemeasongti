import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { shoulderChecks } from "../engine/validate.mjs";
import { skeleton } from "../geometry/skeleton.mjs";
const read = (file) => JSON.parse(fs.readFileSync(file));
const fixtures = (group) =>
  fs.readFileSync("fixtures/" + group + ".txt", "utf8").trim();
const cat = read("data/catalog.json");
test("water and blind sets are disjoint, confirmed and structurally consistent", () => {
  const water = fixtures("water"),
    blind = fixtures("blind");
  assert.equal(new Set(water).size, 52);
  assert.equal(new Set(blind).size, 500);
  assert.equal(new Set(water + blind).size, 552);
  for (const k of water + blind) {
    const a = skeleton(k, cat.models);
    assert.deepEqual(
      a.map((t) => t.feature),
      cat.characters[k].sequence.map((s) => s[0]),
    );
    if (blind.includes(k)) {
      const r = read("data/reviews/" + k.codePointAt(0).toString(16) + ".json");
      assert.ok(r.confirmed && r.decision === "reviewed_pass");
    }
  }
});
test("known shoulder slots must retain an actual shared edge", () => {
  const a = [
    { feature: "撇", path: ["亻"] },
    { feature: "竖", path: ["亻"] },
  ];
  const checks = shoulderChecks([], [], a);
  assert.equal(checks[0].status, "insufficient");
  const missing = shoulderChecks(
    ["M 0 0 L 0 1 L 1 1 Z", "M 0 0 L 2 0 L 2 1 Z"],
    [
      {
        kind: "shoulder",
        strokes: [1, 2],
        seam: [
          [0, 0],
          [1, 1],
        ],
      },
    ],
    a,
  );
  assert.equal(missing[0].status, "insufficient");
});
test("frozen report includes failures in its denominator", () => {
  const rows = fs
    .readFileSync("reports/per-stroke.jsonl", "utf8")
    .trim()
    .split("\n")
    .map(JSON.parse);
  const total = read("reports/comparison.json").total;
  assert.equal(rows.map((r) => r.char).join(""), fixtures("blind"));
  for (const e of ["new", "old"]) {
    const cases = rows.map((r) => r[e]);
    const iou = cases.flatMap((c) => c.iou);
    assert.equal(iou.length, total[e].strokes);
    assert.equal(
      cases.filter(
        (c) =>
          c.complete &&
          c.iou.every((x) => x >= 0.9) &&
          c.direction.every(Boolean),
      ).length,
      total[e].strict,
    );
    assert.ok(
      cases
        .filter((c) => !c.complete)
        .every((c) => c.iou.every((x) => x === 0)),
    );
  }
});

import { shouldReverse } from "../engine/direction.mjs";
test("a visible upper right turn overrides a reversed guide only for 横折", () => {
  const line = [[130, 630], [745, 630], [735, 380]];
  const backward = line.slice().reverse();
  assert.equal(shouldReverse(line, backward, "横折"), false);
  assert.equal(shouldReverse(backward, backward, "横折"), true);
  assert.equal(shouldReverse(line, backward, "横折钩"), true);
  assert.equal(shouldReverse([line[0], line[2]], backward, "横折"), true);
});
