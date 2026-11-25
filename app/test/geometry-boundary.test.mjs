// 1024 栅格验收门槛的边界：同一浏览器栅格器下缺失 3／4 像素，以及溢出、碎片、空笔、中线越界的判定与阻断分类。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {launchBrowser,withStaticServer} from '../../scripts/validation-browser.mjs';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {canApprove} from '../lib/review-policy.mjs';
import {judgeAcceptance} from '../lib/bridges/acceptance-judgment.mjs';
import {skeleton} from '../lib/bridges/skeleton.mjs';

const root=new URL('../../',import.meta.url).pathname;
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));

await test('浏览器栅格器：缺失与溢出各在 3 像素不报合成差异，4 像素即报',async()=>{
 const input=read('data/font-inputs/4e00.json'),candidate=read('data/auto/4e00.json');
 const glyph=candidate.glyph;
 await withStaticServer(0,async origin=>{
  const browser=await launchBrowser();
  try{
   const page=await browser.newPage();
   await page.goto(origin+'/scripts/technical-validation/geometry.js');
   const result=await page.evaluate(async ({path,glyph})=>{
    const {rasterize,measure}=await import('/scripts/technical-validation/geometry.js');
    const original=rasterize([path],1024),union=rasterize(glyph.strokes,1024);
    const base=measure(glyph.strokes,original,glyph.medians,1024);
    // 缺失：在原字上补上合成没覆盖的背景像素；溢出：从原字上去掉合成仍覆盖的墨迹像素。
    // 各补到恰好 3 和 4 像素（原字本身允许已有容差内的差异）。
    const grow=count=>{const mask=original.slice();let added=0;for(let i=0;i<mask.length&&added<count;i++)if(!mask[i]&&!union[i]){mask[i]=1;added++;}return mask;};
    const shrink=count=>{const mask=original.slice();let removed=0;for(let i=0;i<mask.length&&removed<count;i++)if(mask[i]&&union[i]){mask[i]=0;removed++;}return mask;};
    return {base,missing3:measure(glyph.strokes,grow(3-base.missing_px),glyph.medians,1024),missing4:measure(glyph.strokes,grow(4-base.missing_px),glyph.medians,1024),
     overflow3:measure(glyph.strokes,shrink(3-base.overflow_px),glyph.medians,1024),overflow4:measure(glyph.strokes,shrink(4-base.overflow_px),glyph.medians,1024)};
   },{path:input.path,glyph});
   assert.ok(result.base.missing_px<=3&&result.base.overflow_px<=3,'基线候选本身应在门槛内');
   assert.equal(result.missing3.missing_px,3);
   assert.equal(result.missing4.missing_px,4);
   assert.equal(result.overflow3.overflow_px,3);
   assert.equal(result.overflow4.overflow_px,4);
   const {checked}=createCandidates(createContext(root,path.join(root,'data')),{canApprove});
   assert.deepEqual(checked(result.missing3,candidate),[]);
   assert.deepEqual(checked(result.missing4,candidate),['composite_difference']);
   assert.deepEqual(checked(result.overflow3,candidate),[]);
   assert.deepEqual(checked(result.overflow4,candidate),['composite_difference']);
   const pass=judgeAcceptance({char:'一',glyph,sequence:candidate.sequence,geometry:result.overflow3,reasons:[],log:[],guide:candidate.guide,uncovered:0});
   const fail=judgeAcceptance({char:'一',glyph,sequence:candidate.sequence,geometry:result.overflow4,reasons:[],log:[],guide:candidate.guide,uncovered:0});
   assert.ok(!pass.blocking.includes('composite_difference'));
   assert.ok(fail.blocking.includes('composite_difference'));
   assert.equal(fail.verdict,'needs_review');
  }finally{await browser.close();}
 });
});

await test('服务端检查：溢出 3／4 像素、碎片、空笔、中线越界分别判定',()=>{
 const candidate=read('data/auto/4e00.json'),base=candidate.geometry;
 const {checked}=createCandidates(createContext(root,path.join(root,'data')),{canApprove});
 const withOverrides=overrides=>{
  const metrics=structuredClone(base);
  Object.assign(metrics,overrides);
  delete metrics.median_uncovered_px;
  return metrics;
 };
 assert.deepEqual(checked(withOverrides({missing_px:3,overflow_px:3}),candidate),[]);
 assert.deepEqual(checked(withOverrides({overflow_px:4}),candidate),['composite_difference']);
 assert.deepEqual(checked(withOverrides({missing_px:4}),candidate),['composite_difference']);
 const fragmented=withOverrides({});
 fragmented.strokes[0].components_4=2;fragmented.fragmented_strokes=[1];
 assert.deepEqual(checked(fragmented,candidate),['fragmented_strokes']);
 const empty=withOverrides({});
 empty.strokes[0].area_px=0;empty.empty_strokes=[1];
 assert.deepEqual(checked(empty,candidate),['empty_strokes']);
 const outside=withOverrides({});
 outside.strokes[0].median_points_outside=1;
 assert.deepEqual(checked(outside,candidate),['median_points_outside']);
 // 指标与候选不一致时拒绝，而不是给出判定。
 assert.throws(()=>checked(withOverrides({missing_px:5}),{...candidate,glyph:{...candidate.glyph,medians:[]}}));
 const judged=judgeAcceptance({char:'一',glyph:candidate.glyph,sequence:candidate.sequence,geometry:fragmented,reasons:[],log:[],guide:candidate.guide,uncovered:0,atoms:skeleton('一',read('data/catalog.json').models)});
 assert.deepEqual(judged.blocking,['fragmented_strokes']);
 assert.equal(canApprove({...candidate,reasons:judged.reasons,geometry:fragmented}),false,'碎片不能由人工直接验收');
});
