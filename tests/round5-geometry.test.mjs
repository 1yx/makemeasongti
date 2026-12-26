import test from "node:test";
import assert from "node:assert/strict";
import {
  fallingTailCoverage,
  foldedTailCoverage,
  horizontalRectangle,
} from "../src/songti/js/stroke-landmarks.mjs";
import { makeAnalyzer } from "../src/songti/js/stroke_dimensions.mjs";
import { outlineBounds } from "../src/songti/js/stroke-classes.mjs";

function inside([x, y], rings) {
  return rings.some((r) =>
    r.reduce((odd, [u, v], i) => {
      const [a, b] = r.at(i - 1);
      return v > y !== b > y && x < u + ((a - u) * (y - v)) / (b - v)
        ? !odd
        : odd;
    }, false),
  );
}

test("双向斜桥看共边，直切、点触、穿越不能当作斜切", () => {
  for (const dx of [-1, 0, 1]) {
    const ring = [
      [0, 0],
      [dx / 2, 16],
      [dx, 32],
      [120, 250],
      [136, 221],
      [23, 11],
    ];
    const neighbor = {
      rings: [
        [
          [0, 0],
          [dx, 32],
          [-30, 50],
          [-30, -20],
        ],
      ],
    };
    for (const r of [ring, ring.slice().reverse()]) {
      assert.equal(fallingTailCoverage([r], [neighbor], inside), dx !== 0);
      for (const other of [
        [
          [-20, -5],
          [0, 0],
          [-10, 20],
        ],
        [
          [-20, -5],
          [40, -5],
          [40, 60],
          [-20, 60],
        ],
      ])
        assert.notEqual(
          fallingTailCoverage([r], [{ rings: [other] }], inside),
          true,
        );
    }
  }
});

test("撇折只有实际斜接收笔面判覆盖，邻笔顺序不影响", () => {
  for (const dx of [0, 5]) {
    const a = [140, 40],
      b = [140 + dx, 60];
    const ring = [[0, 0], a, b, [25, 30], [225, 270], [170, 290]];
    const end = { rings: [[a, [180, 15], [180, 90], b]] };
    const side = { rings: [[[0, 0], a, [120, 0]]] };
    assert.equal(foldedTailCoverage([ring], [side], inside), false);
    assert.equal(foldedTailCoverage([ring], [side, end], inside), dx > 0);
  }
});

test("平点需要四边证据，允许共线分段，拒绝倾斜、缺口和尖刺", () => {
  const path = "M 0 0 L 90 0 L 160 0 L 160 30 L 0 30 Z";
  const analyze = makeAnalyzer(null, [path], [outlineBounds(path)]);
  for (const key of ["甲", "乙"]) {
    assert.deepEqual(
      analyze(key, { seq: [["平点"]], paths: [0] }, "paths")[0],
      ["类似横", "无", "无", "无", "无"],
    );
  }
  for (const dy of [2, -2]) {
    assert.equal(
      horizontalRectangle(
        [
          [
            [0, 0],
            [80, 0],
            [81, dy],
            [82, 0],
            [160, 0],
            [160, 30],
            [0, 30],
          ],
        ],
        [0, 0, 160, 30],
      ),
      false,
    );
  }
  assert.equal(
    horizontalRectangle(
      [
        [
          [0, 0],
          [160, 0],
          [157, 30],
          [0, 30],
        ],
      ],
      [0, 0, 160, 30],
    ),
    false,
  );
});
