// 单人旁撇竖接缝：冻结样本 琟（app/test/fixtures/ren-shoulder-741f.json）。
// 1.1 两种肩部切口在 1024 栅格上：12 笔、整字并集不变、第 5、6 笔各改变 1,049 像素，其余十笔逐笔墨面相同。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import {launchBrowser,withStaticServer} from '../../scripts/validation-browser.mjs';
import {generate} from '../lib/production-core.mjs';
import {skeleton} from '../lib/bridges/skeleton.mjs';
import {birdShoulders} from '../lib/bridges/short-tailed-bird.mjs';
import {endpointsFor} from '../lib/bridge-core.mjs';
import {assertMedianLikeProduct} from './helpers/medians.mjs';

const root=new URL('../../',import.meta.url).pathname;
const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/ren-shoulder-741f.json',import.meta.url),'utf8'));
const catalog=JSON.parse(fs.readFileSync(root+'data/catalog.json','utf8'));
const build=variant=>{
 const f=fixture.font_input;
 const draft={char:'琟',hash:f.hash,font:f.font,bridges:variant.bridges,preserve_bridges:variant.bridges,cut_style:'straight',auto_recovery:false};
 return generate({...f,expected_count:12},catalog.characters['琟'],catalog.models,draft,null,null,[]);
};

await test('琟：两种肩部切口各 12 笔，并集相同，仅第 5、6 笔各改变 1,049 像素',async()=>{
 const wrong=build(fixture.variants['1-4']),right=build(fixture.variants['2-4']);
 for(const [name,r] of [['1-4',wrong],['2-4',right]]){
  assert.equal(r.raw.length,12,name+' 区域数');
  assert.equal(r.glyph.strokes.length,12,name+' 笔数');
  assert.ok(!r.log.some(l=>l.cls==='error'),name+' 无提取错误');
 }
 await withStaticServer(0,async origin=>{
  const browser=await launchBrowser();
  try{
   const page=await browser.newPage();
   await page.goto(origin+'/scripts/technical-validation/geometry.js');
   const result=await page.evaluate(async ({path,strokes})=>{
    const {rasterize}=await import('/scripts/technical-validation/geometry.js');
    const original=rasterize([path],1024);
    const [a,b]=strokes.map(s=>s.map(p=>rasterize([p],1024)));
    const unions=strokes.map(s=>rasterize(s,1024));
    const diff=(x,y)=>{let n=0;for(let i=0;i<x.length;i++)if(x[i]!==y[i])n++;return n;};
    const count=m=>m.reduce((n,v)=>n+v,0);
    return {perStroke:a.map((m,i)=>diff(m,b[i])),inkA:a.map(count),inkB:b.map(count),unionDiff:diff(unions[0],unions[1])};
   },{path:fixture.font_input.path,strokes:[wrong.glyph.strokes,right.glyph.strokes]});
   assert.equal(result.unionDiff,0,'整字并集不变');
   for(const i of fixture.expected.unchanged)assert.equal(result.perStroke[i-1],0,`第 ${i} 笔墨面相同`);
   assert.equal(result.perStroke[4],1049,'第 5 笔撇改变 1,049 像素');
   assert.equal(result.perStroke[5],1049,'第 6 笔竖改变 1,049 像素');
   // 正确切口的竖画更完整（多出楔形），撇画去掉楔形。
   assert.equal(result.inkB[5]-result.inkA[5],1049);
   assert.equal(result.inkA[4]-result.inkB[4],1049);
  }finally{await browser.close();}
 });
});

await test('琟：两种切口的有向中线与冻结值一致，正确切口的撇沿直线下行、竖从肩部顶端起笔',()=>{
 // 中线数组来自上游 VM 上下文，原型不同，按 JSON 内容比较。
 const wrong=build(fixture.variants['1-4']),right=build(fixture.variants['2-4']);
 // 中线按轮廓量开启后与冻结值（老算法）不再逐点相同：验同向、在本笔内、起收端相近。
 const same=(a,b,stroke,label)=>assertMedianLikeProduct(a,b,stroke,label,{exact:true});
 same(wrong.glyph.medians[4],fixture.variants['1-4'].medians[5],wrong.glyph.strokes[4],'1-4 第 5 笔撇');
 same(right.glyph.medians[4],fixture.variants['2-4'].medians[5],right.glyph.strokes[4],'2-4 第 5 笔撇');
 same(wrong.glyph.medians[5],fixture.variants['1-4'].medians[6],wrong.glyph.strokes[5],'1-4 第 6 笔竖');
 same(right.glyph.medians[5],fixture.variants['2-4'].medians[6],right.glyph.strokes[5],'2-4 第 6 笔竖');
 const m=right.glyph.medians[4];
 // 撇：从右上起笔向左下收笔，中途不向右回折。
 for(let k=1;k<m.length;k++)assert.ok(m[k][0]<=m[k-1][0]+2,'撇中线 x 单调向左');
 assert.ok(m[0][1]>m.at(-1)[1]+300);
 const v=right.glyph.medians[5];
 // 中线按轮廓量后竖从笔身中心线的出墨迹处起笔：肩块楔形在笔身中线（x=494）上方只多出 15 单位（旧的从起笔头头顶起，差 20），门槛放到 10。
 assert.ok(v[0][1]>wrong.glyph.medians[5][0][1]+9,'正确切口的竖从更高的肩部顶端起笔');
});

await test('琟：隹肩计划给出的切口是 2–4（low–top）加 row–upper，不含 1–4',()=>{
 const {endpoints,bridges:native}=endpointsFor(fixture.font_input);
 const [plan]=birdShoulders(fixture.font_input,skeleton('琟',catalog.models),native);
 assert.ok(plan,'隹肩可定位');
 const key=b=>b.map(p=>JSON.stringify(p)).sort().join('|');
 const cuts=plan.cuts.map(key);
 assert.ok(cuts.includes(key(fixture.variants['2-4'].seam)),'计划切口含 2–4');
 assert.ok(!cuts.includes(key(fixture.variants['1-4'].seam)),'计划切口不含 1–4');
 assert.ok(cuts.includes(key(fixture.extra_cut)),'计划切口含 row–upper');
 assert.equal(plan.slot,4,'对应第 5 笔撇');
});

// 1.2／2.2 生产入口断言：默认生成（无目标草稿、生产默认来源）采用 2–4，第 5、6 笔与冻结的正确切口逐笔一致。
await test('琟：生产默认生成的肩部切口是 2–4，不是 1–4', async()=>{
 const {createContext}=await import('../server/context.mjs');
 const {createCandidates}=await import('../server/candidates.mjs');
 const {canApprove}=await import('../lib/review-policy.mjs');
 const rootDir=new URL('../../',import.meta.url).pathname;
 const ctx=createContext(rootDir,rootDir+'data'),candidates=createCandidates(ctx,{canApprove});
 const entry=candidates.entry('琟'),input=await candidates.inputFor('琟');
 const templates=candidates.automaticComponentsFor('琟');
 const key=b=>b.map(p=>JSON.stringify(p)).sort().join('|');
 const seams=candidates.previousComponentFor('琟',candidates.stored('琟')?.component_template);
 const result=generate(input,entry,ctx.catalog.models,null,candidates.confirmedBi(),candidates.referenceFor('琟'),[seams,...templates].filter(Boolean));
 assert.equal(result.glyph.strokes.length,12);
 const cuts=result.bridges.map(key);
 assert.ok(!cuts.includes(key(fixture.variants['1-4'].seam)),'默认生成采用了 1–4（撇右缘在第一横左端成尖折）');
 assert.ok(cuts.includes(key(fixture.variants['2-4'].seam)),'默认生成应采用 2–4');
 const right=build(fixture.variants['2-4']);
 for(const i of [4,5]){
  assert.equal(JSON.stringify(result.glyph.strokes[i]),JSON.stringify(right.glyph.strokes[i]),`默认生成第 ${i+1} 笔轮廓与 2–4 相同`);
  assert.equal(JSON.stringify(result.glyph.medians[i]),JSON.stringify(right.glyph.medians[i]),`默认生成第 ${i+1} 笔有向中线与 2–4 相同`);
 }
 // 相邻笔受保护由 2.1 的试切断言覆盖（仅撇、竖两区域改变）；生产路径其余笔可随其它步骤变化。
 assert.ok(result.shoulder_checks?.some(c=>c.slot===4&&c.status==='ok'),'最终候选的肩部判定为 ok');
 assert.ok(result.shoulder_reviews?.some(r=>r.slot===4&&r.adopted&&r.before.verdict==='sharp_fold'),'记录迁移带入 1–4 后的采纳过程');
});

await test('琟：迁移来源 雉→隹 单独使用时同样按目标轮廓改为 2–4；无模板与各深度重试一致', async()=>{
 const {createContext}=await import('../server/context.mjs');
 const {createCandidates}=await import('../server/candidates.mjs');
 const {canApprove}=await import('../lib/review-policy.mjs');
 const rootDir=new URL('../../',import.meta.url).pathname;
 const ctx=createContext(rootDir,rootDir+'data'),candidates=createCandidates(ctx,{canApprove});
 const entry=candidates.entry('琟'),input=await candidates.inputFor('琟');
 const key=b=>b.map(p=>JSON.stringify(p)).sort().join('|');
 const runs={plain:generate(input,entry,ctx.catalog.models,null,null,null,[])};
 const source=candidates.automaticComponentsFor('琟').find(t=>t.char==='雉');
 if(source)runs.single=generate(input,entry,ctx.catalog.models,null,null,null,[source]);
 runs.deep=generate({...input,deep_recovery:true,semantic_recovery:true},entry,ctx.catalog.models,null,null,null,candidates.automaticComponentsFor('琟'));
 for(const [name,r] of Object.entries(runs)){
  const cuts=r.bridges.map(key);
  assert.ok(!cuts.includes(key(fixture.variants['1-4'].seam)),name+' 不得采用 1–4');
  assert.ok(cuts.includes(key(fixture.variants['2-4'].seam)),name+' 应采用 2–4');
  assert.equal(r.glyph.strokes.length,12,name+' 笔数');
 }
});
