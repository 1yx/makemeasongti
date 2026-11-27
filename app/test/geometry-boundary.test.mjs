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

// 边界合格、只有中线端点落在栅格填充外（往 的彳第二笔：行→彳 模板贴附的端点 (367,598) 压在起笔笔尖边上）时，
// transferBoundary 只把端点沿中线收进笔画并重测，不改轮廓；端点都在填充内时不返回修补。
const wangPie="M 271.36 648.192 Q 248.832 595.968 210.432 532.48 Q 172.032 468.992 124.928 406.528 Q 77.824 344.064 27.648 293.888 L 38.912 281.6 Q 75.776 308.224 111.104 338.944 Q 146.432 369.664 178.176 402.432 L 238.592 468.992 Q 266.24 500.736 289.28 531.456 Q 312.32 562.176 329.728 589.824 Q 348.16 585.728 356.864 589.312 Q 365.568 592.896 369.664 601.088 L 367.616 602.112 L 271.36 648.192 Z";
await test('transferBoundary：中线端点出区而缺失／溢出在门槛内时，返回只修端点的结果',async()=>{
 await withStaticServer(0,async origin=>{
  const browser=await launchBrowser();
  try{
   const page=await browser.newPage();
   await page.goto(origin+'/scripts/technical-validation/geometry.js');
   const result=await page.evaluate(async ({stroke,median})=>{
    const {rasterize,measure,transferBoundary}=await import('/scripts/technical-validation/geometry.js');
    const original=rasterize([stroke],1024);
    const metrics=measure([stroke],original,[median],1024);
    const candidate={raw:[stroke],order:[0],expected_count:1,bridges:[[[271.36,648.192],[367.616,602.112]]],glyph:{char:'往',strokes:[stroke],medians:[median]}};
    const fixed=transferBoundary(candidate,original,metrics);
    const clean=transferBoundary(candidate,original,measure([stroke],original,[fixed?fixed.medians[0]:median],1024));
    return {metrics:{missing_px:metrics.missing_px,overflow_px:metrics.overflow_px,outside:metrics.strokes[0].median_points_outside},fixed:fixed&&{missing_px:fixed.metrics.missing_px,overflow_px:fixed.metrics.overflow_px,outside:fixed.metrics.strokes[0].median_points_outside,patches:fixed.patches.length,medians:fixed.medians},clean};
   },{stroke:wangPie,median:[[367,598],[327,606],[290,598],[237,515],[157,412],[104,354],[41,294],[36,296]]});
   assert.equal(result.metrics.outside,1,'模板端点应落在栅格填充外');
   assert.ok(result.metrics.missing_px<=3&&result.metrics.overflow_px<=3,'边界应在门槛内');
   assert.ok(result.fixed&&result.fixed.outside===0&&result.fixed.patches===0,'应只修端点：'+JSON.stringify(result));
   assert.ok(Math.hypot(result.fixed.medians[0][0][0]-367,result.fixed.medians[0][0][1]-598)<=5,'端点只沿中线微调');
   assert.equal(result.clean,null,'端点都在填充内时不返回修补');
  }finally{await browser.close();}
 });
});
