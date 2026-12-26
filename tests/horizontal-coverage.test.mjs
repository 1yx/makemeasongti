import assert from "node:assert/strict";
import { test } from "node:test";
import { makeAnalyzer } from "../src/songti/js/stroke_dimensions.mjs";
import { outlineBounds } from "../src/songti/js/stroke-classes.mjs";

function bar(path, neighbor) {
  const paths = neighbor ? [path, neighbor] : [path];
  const g = {
    seq: paths.map((_, i) => [i ? "竖" : "横", "", 0]),
    paths: paths.map((_, i) => i),
  };
  return makeAnalyzer(
    null,
    paths,
    paths.map((p) => outlineBounds(p)),
  )(null, g, "paths")[0];
}

test("齐横起笔局部斜切须有邻笔贴合，轮廓反向或接缝分段不影响结果", () => {
  const path =
    "M 18 30 L 320 30 L 365 86 Q 405 55 440 17 Q 437 0 413 0 L 4 0 L 0 16 Z";
  const reverse =
    "M 0 16 L 4 0 L 413 0 Q 437 0 440 17 Q 405 55 365 86 L 320 30 L 18 30 L 9 23 Z";
  const contact = "M 0 16 L 18 30 L 18 220 L -40 220 L -40 16 Z";
  for (const p of [path, reverse]) {
    assert.deepEqual(bar(p), ["齐横", "无", "有", "无", "无"]);
    assert.deepEqual(bar(p, contact), ["齐横", "无", "有", "有", "无"]);
  }
});

test("尾部衬线被短竖缝截断算覆盖，完整平接和无邻笔不算", () => {
  const path =
    "M 8 0 L 0 30 L 320 30 L 365 86 Q 405 55 440 17 L 440 15 Q 437 0 413 0 Z";
  const contact = "M 440 -130 L 500 -130 L 500 180 L 440 180 Z";
  assert.deepEqual(bar(path), ["齐横", "无", "有", "无", "无"]);
  assert.deepEqual(bar(path, contact), ["齐横", "无", "有", "无", "有"]);
  assert.deepEqual(bar("M 8 0 L 0 30 L 440 30 L 440 0 Z", contact), [
    "齐横",
    "无",
    "无",
    "无",
    "无",
  ]);
});

test("类似提起笔陡斜，短弧回接下缘仍有衬线，削去短弧不再补标", () => {
  const path =
    "M 391.168 301.056 Q 345.088 266.24 276.48 216.064 Q 207.872 165.888 116.736 103.424 " +
    "Q 114.688 83.968 100.352 75.776 L 40.96 154.624 Q 61.44 162.816 95.232 178.176 " +
    "Q 129.024 193.536 169.984 214.016 L 235.52 240.64 Q 270.336 258.048 308.224 276.992 " +
    "Q 346.112 295.936 384 315.392 L 391.168 301.056 Z";
  assert.deepEqual(bar(path), ["类似提", "有", "无", "无", "无"]);
  assert.deepEqual(bar(path.replace("Q 114.688 83.968 100.352 75.776 ", "")), [
    "类似提",
    "无",
    "无",
    "无",
    "无",
  ]);
});
