import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { turnSerifs } from "../geometry/turn-serifs.mjs";
import { pathToRings } from "../geometry/outline-median.mjs";

const { glyphs, paths } = JSON.parse(
  fs
    .readFileSync("data/candidates/stroke_atlas/atlas.js", "utf8")
    .slice(12, -1),
);
for (const [key, slot, sides] of [
  ["山", 2, ["左下"]],
  ["口", 2, ["右上"]],
  ["车", 2, ["左下"]],
  ["凹", 2, ["右上", "左下"]],
  ["写", 4, ["左下", "右上"]],
  ["乃", 1, ["右上", "左下", "右上"]],
  ["及", 2, ["右上", "左下", "右上"]],
])
  test(key + " 第" + slot + "笔按书写顺序提取折角", () => {
    const g = glyphs[key],
      i = slot - 1,
      name = g.seq[i][0];
    const rings = pathToRings(paths[g.paths[i]]);
    const result = turnSerifs(name, rings);
    assert.deepEqual(
      result.map((t) => t.side),
      sides,
    );
    assert.deepEqual(result, g.turns[i]);
    assert.deepEqual(
      turnSerifs(
        name,
        rings.map((r) => r.slice().reverse()),
      ),
      result,
    );
    assert.deepEqual(
      turnSerifs(
        name,
        rings.map((r) => [...r.slice(3), ...r.slice(0, 3)]),
      ),
      result,
    );
    for (const t of result) {
      assert.ok(t.height > 10 && t.reach > 10 && t.length > 60);
      assert.ok(t.points.length >= 4);
    }
  });
test("平直转角不伪造衬线，缺失的折点不挪用相邻折角", () => {
  const plain = [
    [
      [0, 100],
      [200, 100],
      [200, 0],
      [170, 0],
      [170, 70],
      [0, 70],
    ],
  ];
  assert.deepEqual(turnSerifs("横折", plain), [null]);
  const ring = pathToRings(paths[glyphs.口.paths[1]]);
  assert.deepEqual(turnSerifs("横折折折钩", ring), [null, null, null]);
  assert.deepEqual(turnSerifs("横", ring), []);
});
