import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { vertical, verticalIndex } from "../bench/vertical_atlas.mjs";

test("竖画图谱的 26 个指定笔号与八类轮廓一致", () => {
  const { archive, paths, groups } = JSON.parse(
    fs
      .readFileSync("data/candidates/stroke_atlas/atlas.js", "utf8")
      .slice("const ATLAS=".length, -1),
  );
  assert.deepEqual(
    vertical.map((v) => v.refs.join(" ")),
    [
      "口1 扣4 吗1 只1 和6",
      "石3 岩6 硬3 码3 矾3",
      "中4 申5 冲6 伸7 卜1",
      "你2 他2 们2 休2 位2",
      "虫4 上1 山1",
      "斤4",
      "丐2",
      "壬3",
    ],
  );
  const lookup = verticalIndex(archive, paths);
  assert.equal(new Set(vertical.map((v) => v.family)).size, 4);
  const examples = [
    ["短", "有", "无"],
    ["短", "有", "有"],
    ["长", "有", "无"],
    ["长", "有", "有"],
    ["长", "无", "无"],
    ["无", "有", "无"],
    ["无", "无", "无"],
    ["无", "无", "有"],
  ];
  for (const { label, refs } of vertical) {
    for (const key of refs) {
      const g = archive[key[0]],
        i = Number(key.slice(1)) - 1;
      assert.deepEqual(
        groups[g.pathsGroups[i]][3],
        [
          "直竖",
          ...examples[vertical.findIndex((v) => v.label === label)],
          key === "虫4" ? "有" : "无",
        ],
        key,
      );
      // Check the outline alone without the curated character and slot.
      assert.equal(lookup("", 0, g.paths[i])[0], label, key);
    }
  }
});

test("五维索引覆盖每一笔，提、横折钩与横折弯钩按基本形态分组", () => {
  const { axes, archive, groups } = JSON.parse(
    fs
      .readFileSync("data/candidates/stroke_atlas/atlas.js", "utf8")
      .slice("const ATLAS=".length, -1),
  );
  assert.deepEqual(axes, [
    "基本形态",
    "头部衬线",
    "尾部衬线",
    "头部覆盖",
    "尾部覆盖",
  ]);
  for (const [name, label, rule, vec] of groups) {
    assert.equal(vec.length, 5);
    assert.ok(vec[0]);
    assert.ok(["短", "长", "无"].includes(vec[1]));
    assert.ok(vec.slice(2).every((v) => ["有", "无"].includes(v)));
  }
  for (const g of Object.values(archive))
    for (const f of ["paths", "old"]) {
      if (!g[f]) continue;
      assert.equal(g[f + "Groups"].length, g.seq.length);
      assert.equal(g[f + "Ends"].length, g.seq.length);
      g.seq.forEach(([n], i) => assert.equal(groups[g[f + "Groups"][i]][0], n));
    }
  function of(k, i) {
    return groups[archive[k].pathsGroups[i - 1]][3];
  }
  for (const k of ["丑2", "五2", "吾2", "纽5", "钮7", "语4"]) {
    assert.equal(of(...k)[0], "斜竖", k);
    assert.ok(archive[k[0]].pathsAngles[k[1] - 1] > 2);
  }
  assert.equal(archive.丑.seq[2][0], "横");
  assert.equal(archive.五.seq[2][0], "横折");
  for (const k of ["冲2", "次2", "汉3", "江3", "冯2"])
    assert.equal(of(...k)[0], "竖身提");
  for (const k of ["打3", "距7"]) assert.equal(of(...k)[0], "常规提");
  for (const [k, base] of Object.entries({
    乙1: "折后斜下",
    吃6: "折后斜下",
    乞3: "折后斜下",
    亿3: "折后斜下",
    丸2: "折后直下",
    仇4: "折后直下",
    轨6: "折后直下",
    九2: "折后直下",
    几2: "折后直下",
    巾2: "平横直折",
    勺2: "平横弧折",
    也1: "斜横折",
    同2: "平横直折",
    刀1: "平横弧折",
    地4: "斜横折",
  }))
    assert.equal(of(...k)[0], base, k);
  assert.equal(of("一", 1)[2], "有");
});
