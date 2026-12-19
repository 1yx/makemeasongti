import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { tiMedian } from "../geometry/ti-median.mjs";
import { axes, makeAnalyzer } from "../bench/stroke_dimensions.mjs";
import { structuralClass, outlineBounds } from "../geometry/stroke-classes.mjs";

const { glyphs, paths, dims } = JSON.parse(
  fs.readFileSync("data/candidates/stroke_atlas/atlas.js", "utf8").slice(12, -1),
);
const expected = JSON.parse(fs.readFileSync(new URL("stroke-expectations.json", import.meta.url)));
const analyze = makeAnalyzer(null, paths, dims);

function sample(k) {
  if (glyphs[k]) return glyphs[k];
  // A rejected glyph may no longer be present in the live atlas.
  const { strokes } = JSON.parse(fs.readFileSync(`data/candidates/gsc1_quad3500/glyphs/${k}.json`));
  const seq = JSON.parse(fs.readFileSync("data/catalog.json")).characters[k].sequence;
  return { seq, paths: strokes.map(p => {
    const id = paths.push(p) - 1;
    dims[id] = outlineBounds(p);
    return id;
  }) };
}

test("换字名、删除部件标签不改变五维，历史标注只作对照", () => {
  const differences = [];
  for (const [key, labels] of Object.entries(expected)) {
    const k = key[0], i = Number(key.slice(1)) - 1;
    const g = sample(k);
    const actual = analyze(k, g, "paths");
    const anonymous = { paths: g.paths, seq: g.seq.map(([name]) => [name]) };
    assert.deepEqual(actual, analyze(null, anonymous, "paths"), key);
    for (const [axis, value] of Object.entries(labels)) {
      const index = axes.indexOf(axis);
      assert.ok(index >= 0 && actual[i]?.[index], key);
      if (actual[i][index] !== value) differences.push(key + axis);
    }
  }
  assert.deepEqual(differences, [], "历史标注的各维度须由几何规则复现");
});

test("相同字名不能改变另一笔的分类，结构检索不按目标字指定竖钩", () => {
  const g = sample("水");
  const role = structuralClass(null, g, 0);
  for (const k of ["水", "丁", "于", "承"]) assert.equal(structuralClass(k, g, 0), role);
  for (const [k, substitute] of [["今", "水"], ["酌", "西"], ["大", "入"], ["口", "痪"]]) {
    const g = sample(k);
    assert.deepEqual(analyze(k, g, "paths"), analyze(substitute, g, "paths"));
  }
});

test("代表形态可由匿名轮廓复现", () => {
  for (const key of ["入2", "切2", "杨5", "热5", "求6", "尖1", "八2", "严7", "虓2"]) {
    const g = sample(key[0]);
    const result = analyze(null, g, "paths")[Number(key.slice(1)) - 1];
    for (const [axis, value] of Object.entries(expected[key]))
      assert.equal(result[axes.indexOf(axis)], value, key + axis);
  }
  assert.deepEqual(analyze(null, sample("酌"), "paths").slice(3, 5).map(v => v[0]),
    ["左酉撇", "左酉竖弯"]);
  assert.deepEqual(analyze(null, sample("令"), "paths")[3], ["横直撇", "无", "无", "无", "有"]);
  assert.equal(analyze(null, sample("今"), "paths")[3][0], "类似横折");
});

test("撇与横撇按实际切面判断尾部覆盖，斜收笔须有邻笔贴合", () => {
  for (const id of ["痪7", "嘴11", "峥5", "严5", "令4"]) {
    const g = sample(id[0]), i = Number(id.slice(1)) - 1;
    const row = analyze(null, g, "paths")[i];
    assert.equal(row[4], expected[id].尾部覆盖, id);
    const isolated = { seq: [[g.seq[i][0]]], paths: [g.paths[i]] };
    assert.equal(analyze(null, isolated, "paths")[0][4], "无", id);
  }
});

test("人工复核后的分类由匿名轮廓复现", () => {
  for (const id of ["鸯9", "疲9", "欤3", "飘14", "邀8", "资2", "蟹9", "四4", "哟8", "施3", "癣5"]) {
    const g = sample(id[0]), i = Number(id.slice(1)) - 1;
    const row = analyze(null, g, "paths")[i];
    for (const [axis, value] of Object.entries(expected[id]))
      assert.equal(row[axes.indexOf(axis)], value, id + axis);
  }
});

test("提按起笔与竖身选参考缘，高宽比接近时仍可区分", () => {
  for (const [k, i, form, kind] of [
    ["资", 2, "点水提", "竖身提"], ["癣", 5, "常规提", "常规提"],
    ["蟀", 13, "常规提", "常规提"],
  ]) {
    const g = sample(k);
    assert.equal(analyze(null, g, "paths")[i-1][0], form, k);
    assert.equal(tiMedian(paths[g.paths[i-1]], "提")?.kind, kind, k);
  }
});
