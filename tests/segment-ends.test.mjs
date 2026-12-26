import fs from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { flushBodyEnd, variableStem } from "../geometry/stroke-landmarks.mjs";
import { makeAnalyzer } from "../bench/stroke_dimensions.mjs";
import { outlineBounds } from "../geometry/stroke-classes.mjs";

const box = (x, y, w, h) => [[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]];
const neighbor = (...args) => ({ rings: box(...args) });

test("full contact needs one continuous neighbor and a sustained shaft", () => {
  const p = box(0, 0, 240, 30);
  const right = (...ns) => flushBodyEnd(p, ns, 0, 1, [240,15]);
  assert.ok(right(neighbor(240,-20,60,100)));
  assert.ok(!right(neighbor(240,-20,60,30),neighbor(240,10,60,30)));
  assert.ok(!right(neighbor(235,-20,60,100)));
  const serif = [[[0,0],[240,0],[240,30],[210,65],[180,30],[0,30]]];
  assert.ok(!flushBodyEnd(serif,[neighbor(240,-20,60,100)],0,1,[240,15]));
  assert.ok(flushBodyEnd(box(0,0,60,200),[neighbor(-20,-30,100,30)],1,-1,[30,0]));
});

test("flat bar closes both ends, exposed arc of a vertical cap survives contact", () => {
  const paths = [
    "M 0 0 L 60 0 L 60 400 L 0 400 Z",
    "M 60 200 L 320 200 L 320 230 L 60 230 Z",
    "M 320 0 L 380 0 L 380 400 L 320 400 Z",
    "M 120 200 L 220 200 Q 216 177 180 174 L 180 0 L 120 0 Z",
  ];
  const analyze = makeAnalyzer(null,paths,paths.map(p=>outlineBounds(p)));
  const g = {seq: ["竖","横","竖","竖"].map(n=>[n,"",0]), paths:[0,1,2,3],flatEnds:[]};
  const v = analyze("测",g,"paths");
  assert.deepEqual(g.flatEnds[1],[true,true]);
  assert.deepEqual(v[1].slice(1,3),["无","无"]);
  assert.equal(v[3][1],"弧");
  assert.equal(g.flatEnds[3][0],false);
});

test("variable vertical requires two stable widths on opposite banks of a crossing", () => {
  const bar = [{name:"横折钩", ...neighbor(0,200,500,30)}];
  const stem = [[[200,0],[260,0],[260,200],[262,230],[262,500],[198,500],[198,230],[200,200]]];
  assert.ok(variableStem(stem,bar));
  assert.ok(!variableStem(stem,[]));
  assert.ok(!variableStem(box(200,0,60,500),bar));
  assert.ok(!variableStem(stem,[{name:"横", ...neighbor(240,200,260,30)}]));
});

test("a variable stem measures the cap against its upper rail", () => {
  const paths = [
    "M 0 250 L 500 250 L 500 280 L 0 280 Z",
    "M 100 500 L 199 489 Q 197 467 164 463 L 164 280 L 160 250 L 160 0 L 104 0 L 104 250 L 100 280 Z",
  ];
  const analyze = makeAnalyzer(null,paths,paths.map(p=>outlineBounds(p)));
  const g = {seq: [["横"],["竖"]], paths:[0,1]};
  assert.deepEqual(analyze("测",g,"paths")[1].slice(0,2), ["变宽垂竖","弧"]);
  assert.equal(g.pathsHeadOver[1],35);
});

test("平头竖折折钩按首段倾角分类，不依赖单字标注", () => {
  const {glyphs,paths,dims,groups} = JSON.parse(
    fs.readFileSync("data/candidates/stroke_atlas/atlas.js","utf8").slice("const ATLAS=".length,-1)
  );
  const analyze = makeAnalyzer(null,paths,dims);
  const expected = ["倾竖折弯钩","无","有","无","无"];
  for (const [k,i] of [["聘",12],["烤",9],["铐",10]]) {
    const g = glyphs[k];
    assert.deepEqual(analyze("",{seq:g.seq,paths:g.paths},"paths")[i],expected,k);
    assert.deepEqual(groups[g.pathsGroups[i]][3],expected,k);
  }
});

test("竖折折钩的起笔方向独立于头部衬线和字标识", () => {
  const {glyphs, paths, dims} = JSON.parse(
    fs.readFileSync("data/candidates/stroke_atlas/atlas.js","utf8").slice("const ATLAS=".length,-1)
  );
  const analyze = makeAnalyzer(null, paths, dims);
  for (const [k, slot, form] of [
    ["写", 4, "倾竖折弯钩"], ["引", 3, "倾竖折弯钩"],
    ["弘", 3, "倾竖折弯钩"], ["弛", 3, "倾竖折弯钩"],
    ["张", 3, "倾竖折弯钩"], ["躬", 10, "倾竖折弯钩"],
    ["强", 3, "倾竖折弯钩"], ["鸣", 7, "垂竖折弯钩"],
    ["鸳", 9, "垂竖折弯钩"], ["鹰", 17, "垂竖折弯钩"],
  ]) {
    const g = glyphs[k];
    for (const key of [k, "测"]) {
      assert.equal(analyze(key, {seq:g.seq,paths:g.paths}, "paths")[slot-1][0], form, k);
    }
  }
});

test("变宽垂竖按局部横段识别，允许两侧同向小幅偏移", () => {
  const rings = [[[0,200],[265,200],[265,230],[40,230],[40,670],[500,670],
                  [500,700],[0,700]]];
  const stem = (left, right) => [[[195,0],[255,0],[255,200],[right,230],
                                 [right,500],[left,500],[left,230],[195,200]]];
  const banks = [];
  assert.ok(variableStem(stem(200,256), [{name:"撇折", rings}], banks));
  assert.deepEqual(banks, [{hi:230,lo:200,upper:[200,256],lower:[195,255]}]);
  assert.ok(!variableStem(stem(199,259), [{name:"撇折", rings}]));
  assert.ok(!variableStem(stem(204,259), [{name:"撇折", rings}]));
  const shoulder = [[[0,200],[350,200],[300,270],[255,231],[200,230],[0,230]]];
  assert.ok(variableStem(stem(200,255), [{name:"撇折", rings:shoulder}]));
});
