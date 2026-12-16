import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { vertical, verticalIndex } from "../bench/vertical_atlas.mjs";

test("竖画图谱的 26 个指定笔号与八类轮廓一致", () => {
  const { glyphs, paths, groups } = JSON.parse(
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
  const lookup = verticalIndex(glyphs, paths);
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
      const g = glyphs[key[0]],
        i = Number(key.slice(1)) - 1;
      assert.deepEqual(
        groups[g.pathsGroups[i]][3],
        [
          "垂竖",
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
  const { axes, glyphs, groups } = JSON.parse(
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
    // 竖类笔名的头部衬线分长、短、无，其他笔名只分有、无。
    assert.ok(
      (name.startsWith("竖") ? ["短", "长", "无"] : ["有", "无"]).includes(vec[1]),
      name,
    );
    assert.ok(vec.slice(2).every((v) => ["有", "无"].includes(v)));
  }
  for (const g of Object.values(glyphs))
    for (const f of ["paths"]) {
      if (!g[f]) continue;
      assert.equal(g[f + "Groups"].length, g.seq.length);
      assert.equal(g[f + "Ends"].length, g.seq.length);
      g.seq.forEach(([n], i) => assert.equal(groups[g[f + "Groups"][i]][0], n));
    }
  function of(k, i) {
    return groups[glyphs[k].pathsGroups[i - 1]][3];
  }
  assert.deepEqual(of("严", 5), ["长撇", "有", "无", "无", "有"]);
  assert.deepEqual(of("严", 7), ["长撇", "有", "无", "无", "无"]);
  for (const k of ["丑2", "五2", "吾2", "纽5", "钮7", "语4"]) {
    assert.equal(of(...k)[0], "倾竖", k);
    assert.ok(glyphs[k[0]].pathsAngles[k[1] - 1] > 2);
  }
  assert.equal(glyphs.丑.seq[2][0], "横");
  assert.equal(glyphs.五.seq[2][0], "横折");
  for (const k of ["冲2", "次2", "汉3", "江3", "冯2"])
    assert.equal(of(...k)[0], "点水提");
  for (const k of ["打3", "距7"]) assert.equal(of(...k)[0], "常规提");
  for (const [k, base] of Object.entries({
    乙1: "横折倾弯钩",
    吃6: "横折倾弯钩",
    乞3: "横折倾弯钩",
    亿3: "横折倾弯钩",
    丸2: "横折垂弯钩",
    仇4: "横折垂弯钩",
    轨6: "横折垂弯钩",
    九2: "横折垂弯钩",
    几2: "横折垂弯钩",
    巾2: "齐横直折",
    勺2: "齐横弧折",
    也1: "倾横折",
    同2: "齐横直折",
    刀1: "齐横弧折",
    地4: "倾横折",
  }))
    assert.equal(of(...k)[0], base, k);
  assert.equal(of("一", 1)[2], "有");
});

test("垂竖上下平接横画时不算覆盖，实际重叠保留覆盖", async () => {
  const { makeAnalyzer } = await import("../bench/stroke_dimensions.mjs");
  const { outlineBounds } = await import("../geometry/stroke-classes.mjs");
  function classifyStem(top, path = "M 100 100 L 165.536 100 L 165.536 200 L 165.536 400 L 100 400 Z") {
    const paths = [
      `M 0 ${top} L 300 ${top} L 300 430 L 0 430 Z`,
      path,
      "M 0 70 L 300 70 L 300 100 L 0 100 Z",
    ];
    const analyze = makeAnalyzer(null, paths, paths.map(p => outlineBounds(p)), () => [vertical[6].label]);
    return analyze("测", {seq: [["横"], ["竖"], ["横"]], paths: [0,1,2]}, "paths", [
      [[0,415],[300,415]], [[132,410],[132,90]], [[0,85],[300,85]],
    ])[1];
  }
  assert.deepEqual(classifyStem(400), ["垂竖", "无", "无", "无", "无"]);
  assert.equal(classifyStem(385)[3], "有");
  assert.equal(classifyStem(400, "M 100 100 L 165 100 L 165 400 L 100 400 L 100 250 L 75 210 L 100 200 Z")[3], "有");
});
