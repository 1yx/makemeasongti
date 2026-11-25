import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {chromium} from 'playwright';

const require=createRequire(new URL('../../app/web/package.json',import.meta.url));
const ts=require('typescript');
const shared=fs.readFileSync(new URL('../../app/web/src/shared.ts',import.meta.url),'utf8');
const source=ts.transpileModule(shared,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
// 礼冯列次龄为历史对照；议训论订为 2026-11-24 左右结构批次新生成的候选。
const samples=[...'礼冯列次龄议训论订'].map(char=>JSON.parse(fs.readFileSync(
 new URL('../../data/auto/'+char.codePointAt(0).toString(16)+'.json',import.meta.url))));
const browser=await chromium.launch();
try{
 const page=await browser.newPage();
 await page.setContent('<!doctype html><title>笔顺揭示回归</title>');
 const result=await page.evaluate(async({source,samples})=>{
  const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
  const {revealMask}=await import(url);
  URL.revokeObjectURL(url);
  const render=async(median,path,progress)=>{
   const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><g transform="translate(0 900) scale(1 -1)"><defs>${revealMask(median,progress)}</defs><path d="${path}" mask="url(#reveal)"/></g></svg>`;
   const image=new Image();image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);await image.decode();
   const canvas=document.createElement('canvas');canvas.width=canvas.height=1024;
   const context=canvas.getContext('2d');context.drawImage(image,0,0);
   return context.getImageData(0,0,1024,1024).data;
  };
  const median=[[100,800],[400,800],[400,300]],path='M100 840 L440 840 L440 300 L360 300 L360 760 L100 760 Z';
  const before=await render(median,path,.35),after=await render(median,path,.55),pixel=(200*1024+400)*4+3;
  const checked=[];
  for(const sample of samples){
   for(const [i,[feature]] of sample.sequence.entries()){
    if(!feature.includes('折')&&!feature.includes('横撇'))continue;
    let previous=null;
    for(const progress of [0,.25,.5,.75,1]){
     const pixels=await render(sample.glyph.medians[i],sample.glyph.strokes[i],progress);
     if(previous)for(let j=3;j<pixels.length;j+=4)if(pixels[j]<previous[j])throw Error(sample.char+'揭示区域倒退');
     previous=pixels;
    }
    checked.push(sample.char+'第'+(i+1)+'笔');
   }
  }
  return {before:before[pixel],after:after[pixel],checked};
 },{source,samples});
 assert.equal(result.before,0,'到达拐点前应隐藏折后的竖段');
 assert.equal(result.after,255,'经过拐点后应显示竖段');
 console.log('PASS：折角先后顺序，以及 '+result.checked.join('、')+' 的揭示单调性。');
}finally{await browser.close();}
