// Replay each positional transfer from the original font, without reading a target draft.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {loadFonts,extractGlyph} from '../../app/lib/font-extract.mjs';
import {endpointsFor,extract} from '../../app/lib/bridge-core.mjs';
import {applyComponentBridge} from '../../app/lib/bridges/left-ren-template.mjs';
import {bounds,fit,distance} from '../../app/lib/bridges/shared.mjs';
import {applyPixelPatches} from '../technical-validation/pixel-patches.mjs';
import {rasterize} from '../technical-validation/raster-node.mjs';
import {generate} from '../../app/lib/production-core.mjs';
import {outlineMedianForStroke} from '../../app/lib/bridges/outline-median.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const ctx=createContext(root,path.join(root,'data')), candidates=createCandidates(ctx,{});
const fonts=loadFonts(path.join(root,'vendor/wenjin/ttf'));
const report=JSON.parse(fs.readFileSync(new URL('./left-right-second-pass.json',import.meta.url)));
const {characters,models}=ctx.catalog;
const fullGeneration=process.argv.includes('--production');
const failures=[];
for(const [source,cohort,count] of [['忆','noTemplate',148],['则','noTemplate',31],['针','rejected',173]]){
 const template=candidates.componentFor(source,source,0);
 const targets=Object.keys(characters).filter(ch=>ch!==source&&characters[ch].tier&&
  models[ch]?.glyph.operator==='⿰'&&models[ch].glyph.operandList[0]===template.component);
 const historical=targets.filter(ch=>report.outcomes[cohort].includes(ch));
 assert.equal(historical.length,count);
 let passed=0;
 for(const [index,char] of targets.entries()){
  try{
   const input={...extractGlyph(fonts,char),cut_style:'straight'};
   const bridges=endpointsFor(input).bridges;
   const match=applyComponentBridge(input,bridges,template,extract(input,bridges));
   assert.ok(match,'目标迁移被拒绝');
   assert.equal(new Set(match.order).size,template.medians.length);
   const box=bounds([...match.protectedPoints].map(key=>key.split(',').map(Number)));
   const tolerance=.15*Math.hypot(box[2]-box[0],box[3]-box[1]);
   const strokes=match.order.map(r=>match.result.strokes[r]);
   const lines=match.order.map((r,i)=>match.reversed[i]?[...match.result.medians[r]].reverse():match.result.medians[r]);
   for(const [i,line] of lines.entries()){
    const guide=fit(template.medians[i],template.box,box);
    assert.ok(distance(guide[0],line[0])<=tolerance&&distance(guide.at(-1),line.at(-1))<=tolerance,'第 '+(i+1)+' 笔起收点偏离');
   }
   const review=ctx.read(ctx.files(char,'reviews'));
   if(review?.confirmed){
    const final=ctx.read(path.join(ctx.dir,'reviewed',char+'.json'));
    const slots=lines.map((_,i)=>i);
    // 钅的三个横槽按自上而下验；历史人工记录可能交换其中两横（锡）。
    if(template.component==='钅'){
     const bars=slots.slice(1,4).sort((a,b)=>final.medians[b][0][1]-final.medians[a][0][1]);
     slots.splice(1,3,...bars);
    }
    const saved=ctx.read(ctx.files(char,'auto'));
    // 浏览器单像素修边按整字区域编号落盘。只往迁移笔上重放相应补丁，
    // 然后与冻结产物逐笔精确比较，避免把边界像素当作部件桥发生了变化。
    const patches=(saved?.pixel_patches??[]).flatMap(p=>{
     const slot=slots.indexOf(saved.order.indexOf(p.stroke));
     return slot<0?[]:[{...p,stroke:slot}];
    });
    const raw=patches.length?match.order.map(r=>match.result.raw[r]):strokes;
    // 轮廓按栅格比而不是按路径字符串比：迁移边界修复补了像素后会把笔画重新矢量化，顶点落点与线段类型变了、墨迹不变
    // （赡 第 3、4 笔字符串不同、1024 栅格上 0 像素差），字符串精确相等会把描法差异当成形状差异。逐像素相同才算同一形状。
    const replayed=applyPixelPatches(raw,patches);
    for(const [k,i] of slots.entries()){
     const a=rasterize([replayed[k]],1024),b=rasterize([final.strokes[i]],1024);
     let diff=0;for(let p=0;p<a.length;p++)if(a[p]!==b[p])diff++;
     assert.equal(diff,0,`第 ${i+1} 笔轮廓与冻结产物相差 ${diff} 像素`);
    }
    // 刷新过中线的产物（验收记录带 median_refresh）存的中线是按自己的轮廓量的，不是迁移来的模板中线经几何变换：模板中线按同一规则
    // 在产物轮廓上重量过再比（与下面整字生成的比较同口径）；没刷新的产物存的就是迁移来的中线，照旧直接比。按数据判而不按开关：开关只管生成，
    // 管不了已经存下来的中线是哪种来路。
    const refreshed=!!review.median_refresh;
    // 落盘的 JSON 表示不了 -0（Math.round(-0.4) 得 -0，存下来是 0），坐标层 v + 0 把 -0 归成 +0 再严格比
    const measured=refreshed?lines.map((m,i)=>outlineMedianForStroke(final.strokes[slots[i]],candidates.entry(char).sequence[slots[i]][0],m).line??m).map(s=>s.map(p=>p.map(v=>v+0))):lines;
    assert.deepEqual(structuredClone(measured),slots.map(i=>final.medians[i]));
   }
   // Include cases where a later whole-glyph count repair can reorder raw regions.
   if(fullGeneration||['快','悃','㥄','赋','铰','镯','钙'].includes(char)){
    const actual=generate(input,candidates.entry(char),models,null,null,candidates.referenceFor(char),[template]);
    assert.ok(actual.component_templates?.some(t=>t.sha256===template.sha256),'整字未采用来源');
    assert.deepEqual(actual.glyph.strokes.slice(0,lines.length),strokes);
    // 中线按轮廓量（OpenSpec recompute-medians-from-outline）时整字生成的中线在定稿处换成了按笔名量的，迁移来的追踪中线按同一规则量过再比
    const expect=process.env.OUTLINE_MEDIANS==='off'?lines:lines.map((m,i)=>outlineMedianForStroke(strokes[i],candidates.entry(char).sequence[i][0],m).line??m);
    assert.deepEqual(structuredClone(actual.glyph.medians.slice(0,lines.length)),structuredClone(expect));
   }
   passed++;
  }catch(error){failures.push(char);console.error(source+' → '+char,error.message.slice(0,200));}
  if(fullGeneration&&(index+1)%50===0)console.log(source,index+1+'/'+targets.length);
 }
 console.log(source+' · '+template.component,passed+'/'+targets.length,'其中历史问题样本 '+historical.length);
}
assert.equal(failures.length,0,failures.join(''));
