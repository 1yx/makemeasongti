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
      (name.startsWith("竖") ? ["短", "长", "无"] : ["有", "无"]).includes(
        vec[1],
      ),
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
  for (const [k, slot] of [["痪", 7], ["嘴", 11], ["峥", 5]])
    assert.deepEqual(of(k, slot), ["横直撇", "无", "无", "有", "无"], k);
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
  function classifyStem(
    top,
    path = "M 100 100 L 165.536 100 L 165.536 200 L 165.536 400 L 100 400 Z",
  ) {
    const paths = [
      `M 0 ${top} L 300 ${top} L 300 430 L 0 430 Z`,
      path,
      "M 0 70 L 300 70 L 300 100 L 0 100 Z",
    ];
    const analyze = makeAnalyzer(
      null,
      paths,
      paths.map((p) => outlineBounds(p)),
    );
    return analyze(
      "测",
      { seq: [["横"], ["竖"], ["横"]], paths: [0, 1, 2] },
      "paths",
      [
        [
          [0, 415],
          [300, 415],
        ],
        [
          [132, 410],
          [132, 90],
        ],
        [
          [0, 85],
          [300, 85],
        ],
      ],
    )[1];
  }
  assert.deepEqual(classifyStem(400), ["垂竖", "无", "无", "无", "无"]);
  assert.equal(classifyStem(385)[3], "有");
  // The spike is in the middle of the stem. The cap still ends at 400,
  // even though the old guide extends into the horizontal bar at 410.
  const spike =
    "M 100 100 L 165 100 L 165 400 L 100 400 L 100 250 L 75 210 L 100 200 Z";
  assert.equal(classifyStem(400, spike)[3], "无");
  assert.equal(classifyStem(385, spike)[3], "有");
});

test("邻笔覆盖撇尾不改变长短分类", async () => {
  const { makeAnalyzer } = await import("../bench/stroke_dimensions.mjs");
  const { outlineBounds } = await import("../geometry/stroke-classes.mjs");
  for (const [end, form] of [
    [230, "短撇"],
    [460, "长撇"],
  ]) {
    for (const [top, covered] of [
      [125, "有"],
      [50, "无"],
    ]) {
      const paths = [
        `M 85 115 L 115 85 L ${end + 15} ${end - 15} L ${end - 15} ${end + 15} Z`,
        `M 0 ${top - 40} L 300 ${top - 40} L 300 ${top} L 0 ${top} Z`,
      ];
      const analyze = makeAnalyzer(
        null,
        paths,
        paths.map((p) => outlineBounds(p)),
      );
      const [v] = analyze(
        "测",
        { seq: [["撇"], ["横"]], paths: [0, 1] },
        "paths",
        [
          [
            [end, end],
            [100, 100],
          ],
          [
            [0, top - 20],
            [300, top - 20],
          ],
        ],
      );
      assert.deepEqual([v[0], v[4]], [form, covered]);
    }
  }
});

test("五种折笔从实际轮廓取样，替换或删除引导线不影响分类", async () => {
  const { makeAnalyzer } = await import("../bench/stroke_dimensions.mjs");
  const { glyphs, paths, dims } = JSON.parse(
    fs
      .readFileSync("data/candidates/stroke_atlas/atlas.js", "utf8")
      .slice("const ATLAS=".length, -1),
  );
  const analyze = makeAnalyzer(null, paths, dims);
  for (const [k, i, form] of [
    ["中", 2, "横垂折"],
    ["书", 1, "横倾折"],
    ["又", 1, "横弧撇"],
    ["欠", 2, "横直撇"],
    ["世", 5, "垂竖折"],
    ["瓦", 2, "倾竖提"],
    ["冯", 4, "垂竖折弯钩"],
  ]) {
    const g = glyphs[k];
    const v = analyze(k, g, "paths");
    assert.equal(v[i - 1][0], form, k);
    assert.deepEqual(
      analyze(
        k,
        g,
        "paths",
        g.paths.map(() => [
          [11, 12],
          [99, 10],
          [85, 350],
        ]),
      ),
      v,
    );
  }
});

test("横折钩增加头部覆盖后仍是倾横折，齐提没有邻笔时尾部不被覆盖", async () => {
  const { makeAnalyzer } = await import("../bench/stroke_dimensions.mjs");
  const { glyphs, paths, dims } = JSON.parse(
    fs
      .readFileSync("data/candidates/stroke_atlas/atlas.js", "utf8")
      .slice("const ATLAS=".length, -1),
  );
  const id = glyphs.也.paths[0],
    tip = glyphs.虫.paths[4];
  const extra =
    paths.push("M -100 -100 L 1200 -100 L 1200 1200 L -100 1200 Z") - 1;
  dims[extra] = [-100, -100, 1300, 1300];
  const analyze = makeAnalyzer(null, paths, dims);
  const [hook] = analyze(
    "测",
    { paths: [id, extra], seq: [["横折钩"], ["横"]] },
    "paths",
  );
  assert.deepEqual([hook[0], hook[3]], ["倾横折", "有"]);
  const [lift] = analyze("测", { paths: [tip], seq: [["提"]] }, "paths");
  assert.deepEqual([lift[0], lift[4]], ["齐提", "无"]);
});

test("平捺厚度与坐标原点无关，横轴角度与轮廓节点密度无关", async () => {
  const { peakRatio, longAxisAngle } =
    await import("../bench/stroke_dimensions.mjs");
  const ring = [
    [0, 0],
    [500, 40],
    [500, 65],
    [0, 25],
  ];
  assert.equal(
    peakRatio([ring], [0, 0, 500, 65]),
    peakRatio([ring.map(([x, y]) => [x + 900, y])], [900, 0, 500, 65]),
  );
  assert.ok(
    Math.abs(
      longAxisAngle([ring]) -
        longAxisAngle([[ring[0], [100, 8], [200, 16], ...ring.slice(1)]]),
    ) < 1e-8,
  );
});

test("长头垂竖的斜切不算圆尾，保留萎、萁的真实弧度", async () => {
  const { makeAnalyzer } = await import("../bench/stroke_dimensions.mjs");
  const { glyphs, paths, dims } = JSON.parse(
    fs.readFileSync("data/candidates/stroke_atlas/atlas.js", "utf8").slice(12, -1),
  );
  const analyze = makeAnalyzer(null, paths, dims);
  for (const [k, slot, foot] of [
    ["坛", 2, "无"], ["坝", 2, "无"], ["圾", 2, "无"],
    ["萎", 3, "有"], ["萁", 2, "有"],
  ]) {
    const row = analyze("测", glyphs[k], "paths")[slot - 1];
    assert.deepEqual(row, ["垂竖", "长", foot, "无", "有"], k);
  }
});

test("平接和斜切分开判断，保留短竖头部及短撇顿头", async () => {
  const { makeAnalyzer } = await import("../bench/stroke_dimensions.mjs");
  const { glyphs, paths, dims } = JSON.parse(
    fs.readFileSync("data/candidates/stroke_atlas/atlas.js", "utf8").slice(12, -1),
  );
  const analyze = makeAnalyzer(null, paths, dims);
  for (const [keys, vec] of [
    ["玛3 足4 劲4 玩3 现3", ["垂竖", "无", "无", "无", "有"]],
    ["换6 涣6 焕7 痪8", ["垂竖", "短", "无", "有", "无"]],
    ["项5 陌4 面2 首4", ["短撇", "无", "无", "无", "无"]],
    ["舟1 鸟1 向1", ["短撇", "有", "无", "无", "无"]],
  ]) {
    for (const [k, slot] of keys.split(" "))
      assert.deepEqual(analyze("测", glyphs[k], "paths")[slot - 1], vec, k);
  }
});

test("捺和平捺按捺脚判断尾部衬线，类似点的圆尾除外", async () => {
  const { makeAnalyzer } = await import("../bench/stroke_dimensions.mjs");
  const { glyphs, paths, dims } = JSON.parse(
    fs.readFileSync("data/candidates/stroke_atlas/atlas.js", "utf8").slice(12, -1),
  );
  const analyze = makeAnalyzer(null, paths, dims);
  for (const [k, slot, form, serif] of [
    ["入", 2, "入捺", "有"], ["大", 3, "常规捺", "有"],
    ["之", 3, "走之平捺", "有"], ["足", 7, "常规平捺", "有"],
    ["赵", 7, "常规平捺", "有"], ["贝", 4, "类似点", "无"],
  ]) {
    const row = analyze(k, glyphs[k], "paths")[slot - 1];
    assert.deepEqual([row[0], row[2]], [form, serif], k);
  }
});

test("横折的圆弧收笔与斜切、倾竖段平底分开", async () => {
  const { makeAnalyzer } = await import("../bench/stroke_dimensions.mjs");
  const { glyphs, paths, dims } = JSON.parse(
    fs.readFileSync("data/candidates/stroke_atlas/atlas.js", "utf8").slice(12, -1),
  );
  const analyze = makeAnalyzer(null, paths, dims);
  for (const [keys, serif] of [
    ["惯5 贯2 口2 膏4 臀1 拿5", "有"],
    ["敢1 憨1 缘5 五3 辽4", "无"],
  ]) {
    for (const [k, slot] of keys.split(" "))
      assert.equal(analyze("测", glyphs[k], "paths")[slot-1][2], serif, k);
  }
  for (const [k, slot, covered] of [
    ["辛", 4, "无"], ["鳢", 20, "无"], ["霎", 12, "无"],
    ["炎", 2, "有"], ["灾", 5, "有"], ["靖", 4, "有"],
  ]) {
    const row = analyze("测", glyphs[k], "paths")[slot-1];
    assert.equal(row[0], "长撇", k);
    assert.equal(row[4], covered, k);
  }
});

test("以折结尾时按末段识别衬线，不依赖字名或固定样例", async () => {
  const { makeAnalyzer } = await import("../bench/stroke_dimensions.mjs");
  const { glyphs, paths, dims } = JSON.parse(
    fs.readFileSync("data/candidates/stroke_atlas/atlas.js", "utf8").slice(12, -1),
  );
  const analyze = makeAnalyzer(null, paths, dims);
  for (const [keys, expected] of [
    ["车2 晕8 东2 轨2 军4 区4 牙2 氓3 口2 惯5 萎3", "有"],
    ["去4 云3 乡2 山2 屿2 凹2 五3 辽4 坛2", "无"],
  ]) {
    for (const [k, slot] of keys.split(" ")) {
      const row = analyze("测", glyphs[k], "paths")[slot - 1];
      assert.equal(row[2], expected, k);
    }
  }
});
