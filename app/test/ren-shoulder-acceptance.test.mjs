// 最终候选对接版本化验收判据：琟 1–4 即使整字几何达标也阻止 automatic_pass 并提示第 5、6 笔，2–4 解除告警；
// 普通亻错桥（尖折）、歧义、证据不足、不适用四类结果各自处理。几何在审查页同款栅格器上实测。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import {launchBrowser,withStaticServer} from '../../scripts/validation-browser.mjs';
import {generate} from '../lib/production-core.mjs';
import {judgeAcceptance,CRITERION_VERSION} from '../lib/bridges/acceptance-judgment.mjs';
import {skeleton} from '../lib/bridges/skeleton.mjs';
import {canApprove} from '../lib/review-policy.mjs';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';

const root=new URL('../../',import.meta.url).pathname;
const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/ren-shoulder-741f.json',import.meta.url),'utf8'));
const catalog=JSON.parse(fs.readFileSync(root+'data/catalog.json','utf8'));
const build=variant=>{
 const f=fixture.font_input,draft={char:'琟',hash:f.hash,font:f.font,bridges:variant.bridges,preserve_bridges:variant.bridges,cut_style:'straight',auto_recovery:false};
 return generate({...f,expected_count:12},catalog.characters['琟'],catalog.models,draft,null,null,[]);
};
const inputFor=(char,input)=>({char,glyph:input.glyph,sequence:catalog.characters[char].sequence,geometry:input.geometry,reasons:[],log:[],reference:null,guide:input.guide,uncovered:input.geometry.median_uncovered_px,atoms:skeleton(char,catalog.models)});

await test('琟 1–4：整字几何达标仍因肩部尖折阻止 automatic_pass，提示第 5、6 笔；2–4 解除对应告警',async()=>{
 const wrong=build(fixture.variants['1-4']),right=build(fixture.variants['2-4']);
 const f=fixture.font_input;
 await withStaticServer(0,async origin=>{
  const browser=await launchBrowser();
  try{
   const page=await browser.newPage();
   await page.goto(origin+'/scripts/technical-validation/geometry.js');
   const measured=await page.evaluate(async ({path,glyphs})=>{
    const {rasterize,measure,uncoveredByMedians}=await import('/scripts/technical-validation/geometry.js');
    const original=rasterize([path],1024);
    return glyphs.map(glyph=>({...measure(glyph.strokes,original,glyph.medians,1024),median_uncovered_px:uncoveredByMedians(original,glyph.medians,1024)}));
   },{path:f.path,glyphs:[wrong.glyph,right.glyph]});
   const checksFor=result=>result.shoulder_checks??[];
   // 两种切口的 shoulder_checks 由生产生成提供（草稿生成不带，这里按区域自行判定）。
   const {shoulderChecks,shoulderInstances}=await import('../lib/bridges/ren-shoulder-apply.mjs');
   const {endpointsFor}=await import('../lib/bridge-core.mjs');
   const {birdShoulders}=await import('../lib/bridges/short-tailed-bird.mjs');
   const instances=shoulderInstances(skeleton('琟',catalog.models),'琟',birdShoulders(f,skeleton('琟',catalog.models),endpointsFor(f).bridges));
   const checksWrong=shoulderChecks({raw:wrong.raw,order:wrong.order,medians:wrong.medians},wrong.bridges,instances);
   const checksRight=shoulderChecks({raw:right.raw,order:right.order,medians:right.medians},right.bridges,instances);
   assert.equal(checksWrong[0].status,'sharp_fold');
   assert.equal(checksRight[0].status,'ok');
   const judge=(glyph,geometry,checks)=>judgeAcceptance({char:'琟',glyph,sequence:catalog.characters['琟'].sequence,geometry,reasons:[],log:[],reference:null,guide:null,uncovered:geometry.median_uncovered_px,atoms:skeleton('琟',catalog.models),shoulder_checks:checks});
   const a=judge(wrong.glyph,measured[0],checksWrong),b=judge(right.glyph,measured[1],checksRight);
   assert.ok(a.blocking.includes('shoulder_sharp_fold'),'1–4 以 shoulder_sharp_fold 阻断');
   assert.equal(a.verdict,'needs_review');
   assert.ok(a.suspect_strokes.includes(5)&&a.suspect_strokes.includes(6),'提示第 5、6 笔');
   assert.ok(a.stroke_checks.some(c=>c.rule==='撇竖接缝尖折'&&c.stroke===6));
   assert.equal(a.criterion,CRITERION_VERSION);
   assert.ok(!b.blocking.includes('shoulder_sharp_fold'),'2–4 不再以肩部尖折阻断');
   assert.ok(!b.stroke_checks.some(c=>c.rule.startsWith('撇竖接缝')),'2–4 没有肩部复看项：'+JSON.stringify(b.stroke_checks));
   // 整字几何：两种切口并集相同，缺失／溢出一致；1–4 被阻断只因肩部。
   assert.equal(measured[0].missing_px,measured[1].missing_px);
   assert.equal(measured[0].overflow_px,measured[1].overflow_px);
   // 版本化记录里保留逐处判定，便于回读。
   assert.deepEqual(a.shoulder_checks.map(c=>c.status),['sharp_fold']);
   assert.deepEqual(b.shoulder_checks.map(c=>c.status),['ok']);
  }finally{await browser.close();}
 });
});

await test('普通亻：错桥阻断、歧义只提示复看、证据不足阻断、不适用不产生告警',()=>{
 const c=JSON.parse(fs.readFileSync(root+'data/auto/4ebf.json','utf8'));
 const base={char:'亿',glyph:c.glyph,sequence:catalog.characters['亿'].sequence,geometry:c.geometry,reasons:[],log:c.log??[],reference:null,guide:c.guide,uncovered:2000,atoms:skeleton('亿',catalog.models)};
 const none=judgeAcceptance(base);
 assert.ok(!none.blocking.some(r=>r.startsWith('shoulder'))&&!none.suspect_strokes.length,'不适用（无接缝判定）不产生告警');
 const wrong=judgeAcceptance({...base,shoulder_checks:[{kind:'亻',slot:0,strokes:[1,2],status:'sharp_fold',reason:'撇右缘在共边上端转折 100°'}]});
 assert.ok(wrong.blocking.includes('shoulder_sharp_fold'));
 assert.deepEqual(wrong.suspect_strokes,[1,2]);
 const ambiguous=judgeAcceptance({...base,shoulder_checks:[{kind:'亻',slot:0,strokes:[1,2],status:'ambiguous',reason:'共边端转折 21°'}]});
 assert.ok(!ambiguous.blocking.some(r=>r.startsWith('shoulder')),'歧义不阻断');
 assert.ok(ambiguous.suspect_strokes.includes(1)&&ambiguous.suspect_strokes.includes(2));
 assert.equal(ambiguous.reasons.includes('stroke_playback_review'),true,'歧义进入复看');
 const insufficient=judgeAcceptance({...base,shoulder_checks:[{kind:'亻',slot:0,strokes:[1,2],status:'insufficient',reason:'槽位两笔不像撇、竖'}]});
 assert.ok(insufficient.blocking.includes('shoulder_insufficient'));
 assert.equal(canApprove({...c,reasons:insufficient.reasons}),false,'证据不足不能人工直接验收');
 const na=judgeAcceptance({...base,shoulder_checks:[{kind:'亻',slot:0,strokes:[1,2],status:'not_applicable',reason:'两笔无共边'}]});
 assert.ok(!na.blocking.length&&!na.suspect_strokes.length);
});

await test('生产路径：无草稿生成的琟带 ok 的接缝判定，经写入路径判定后不产生肩部原因',async()=>{
 const ctx=createContext(root,root+'data'),candidates=createCandidates(ctx,{canApprove});
 const entry=candidates.entry('琟'),input=await candidates.inputFor('琟');
 const templates=[candidates.leftRenFor('琟'),...candidates.automaticComponentsFor('琟')].filter(Boolean);
 const generated=generate(input,entry,ctx.catalog.models,null,candidates.confirmedBi(),candidates.referenceFor('琟'),templates);
 assert.deepEqual((generated.shoulder_checks??[]).map(c=>c.status),['ok']);
 const judged=judgeAcceptance({char:'琟',glyph:generated.glyph,sequence:entry.sequence,geometry:{missing_px:0,overflow_px:0,ink_px:100000,empty_strokes:[],fragmented_strokes:[],strokes:generated.glyph.medians.map((m,i)=>({stroke:i+1,area_px:100,components_4:1,median_points_outside:0,median_points:m.length}))},reasons:[],log:[],reference:candidates.referenceFor('琟')?.medians??null,guide:generated.guide,uncovered:0,atoms:skeleton('琟',ctx.catalog.models),shoulder_checks:generated.shoulder_checks});
 assert.ok(!judged.blocking.some(r=>r.startsWith('shoulder')));
 assert.ok(!judged.suspect_strokes.includes(5)&&!judged.suspect_strokes.includes(6));
});
