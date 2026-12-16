import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { tiMedian, tiStrategies, taperKind } from "../geometry/ti-median.mjs";
import { contours, tool } from "../geometry/svg.mjs";
import { bounds, distance, resample } from "../geometry/shared.mjs";
const stroke = (k, n) =>
  JSON.parse(fs.readFileSync("data/reviewed/" + k + ".json")).strokes[n - 1];
test("距 7 与横名的逊 3 共用上缘策略，笔名仍可区分", () => {
  assert.equal(tiStrategies.常规提, tiStrategies.类似提);
  for (const [k, i, n, kind] of [
    ["距", 7, "提", "常规提"],
    ["逊", 3, "横", "类似提"],
    ["打", 3, "提", "常规提"],
  ]) {
    const path = stroke(k, i),
      r = tiMedian(path, n);
    assert.equal(r.kind, kind);
    assert.equal(r.side, "上缘");
    const [l, b, right, t] = bounds(
      tool.svg.getPolygonApproximation(contours(path)[0], 1),
    );
    assert.equal(r.edge[0][0], l);
    assert.equal(r.edge.at(-1)[1], t);
    assert.ok(
      r.line[0][0] < l + 0.2 * (right - l) &&
        r.line.at(-1)[0] > right - 0.1 * (right - l),
    );
    assert.ok(r.line[0][1] < r.line.at(-1)[1]);
  }
});
test("冲 2、次 2、汉 3 从圆头向右上，不折返到小臂", () => {
  for (const [k, i] of [
    ["冲", 2],
    ["次", 2],
    ["汉", 3],
  ]) {
    const path = stroke(k, i),
      r = tiMedian(path, "提");
    const ring = tool.svg.getPolygonApproximation(contours(path)[0], 1);
    const [l, b, right, t] = bounds(ring);
    assert.equal(r.kind, "竖身提");
    assert.equal(r.side, "右缘");
    assert.ok(r.edge[0][1] > t - 25 && r.edge.at(-1)[1] > b);
    assert.ok(r.line[0][1] < b + 12 && r.line.at(-1)[1] > t - 12);
    assert.ok(
      r.line.every(
        ([x, y], j) =>
          x > l + 0.17 * (right - l) &&
          (!j || y >= r.line[j - 1][1] - 1) &&
          tool.svg.polygonContainsPoint(ring, [x, y]),
      ),
    );
  }
});
test("次 2 自动右缘贴近 11 点手稿（只用于测试）", () => {
  const hand = [
    [153.8, -41.4],
    [159.6, 16.8],
    [166, 55],
    [161.9, 77.9],
    [159.5, 111.7],
    [154, 168],
    [150.4, 198.5],
    [143.8, 243],
    [153.5, 294.4],
    [177.9, 343.2],
    [349.6, 675.9],
  ];
  const { line } = tiMedian(stroke("次", 2), "提");
  const goal = resample(hand);
  assert.ok(
    resample(line).reduce((s, p, i) => s + distance(p, goal[i]), 0) /
      goal.length <
      5,
  );
});
test("普通横、非提笔名、断笔、等宽竖干不走提画策略", () => {
  for (const [k, i] of [
    ["一", 1],
    ["十", 1],
    ["土", 1],
  ])
    assert.equal(tiMedian(stroke(k, i), "横"), null);
  for (const name of ["竖提", "横折提", "撇", "平撇", "点"])
    assert.equal(tiMedian(stroke("冲", 2), name), null);
  assert.equal(tiMedian("M 0 0 L 85 0 L 290 750 L 205 750 Z", "提"), null);
  assert.equal(
    tiMedian(stroke("距", 7) + " M 600 0 L 700 0 L 650 100 Z", "提"),
    null,
  );
  assert.equal(taperKind("M 10 30 L 400 30 L 400 0 L 10 0 Z"), null);
});
test("像素修边不能改变策略或参考缘", () => {
  const p = stroke("冲", 2);
  assert.deepEqual(
    tiMedian(p, "提"),
    tiMedian(p + " M 10 10 L 11 10 L 11 11 L 10 11 Z", "提"),
  );
});
