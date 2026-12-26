import test from "node:test";
import assert from "node:assert/strict";
import { measureStrokes } from "../src/songti/js/stroke_dimensions.mjs";

test("撇折头部切面下的弧形回收算衬线，直线加密采样不能产生衬线", () => {
  function head(edge) {
    const paths = [
      `M 175 232 L 232 250 L 387 457 L 402 459 L 479 422 ${edge}
       L 293 226 L 752 226 L 795 280 L 874 212 L 849 196 L 277 196 L 241 166 Z`,
    ];
    return measureStrokes({ paths, names: ["撇折"] }).vectors[0][1];
  }
  assert.equal(head("Q 471 402 435 410"), "有");
  assert.equal(head("L 435 410"), "无");
  assert.equal(head("L 468 419 L 457 416 L 446 413 L 435 410"), "无");
});

test("撇折短切面被同一邻笔覆盖，保留头部衬线，单点接触不算覆盖", () => {
  const fold =
    "M 175 232 L 232 250 L 387 457 L 402 459 L 479 422 Q 471 402 435 410 L 293 226 L 752 226 L 795 280 L 874 212 L 849 196 L 277 196 L 241 166 Z";
  function classify(neighbor) {
    const paths = [neighbor, fold];
    return measureStrokes({ paths, names: ["竖", "撇折"] }).vectors[1];
  }
  assert.deepEqual(
    classify("M 375 457 L 387 457 L 402 459 L 440 480 L 440 840 L 375 850 Z"),
    ["常规撇折", "有", "有", "有", "无"],
  );
  assert.equal(
    classify("M 375 457 L 387 457 L 440 490 L 440 840 L 375 850 Z")[3],
    "无",
  );
  assert.equal(classify("M 375 470 L 440 490 L 440 840 L 375 850 Z")[3], "无");
});
