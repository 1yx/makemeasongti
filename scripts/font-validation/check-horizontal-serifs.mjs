import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {launchBrowser} from '../validation-browser.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const ctx=createContext(root,path.join(root,'data')),candidates=createCandidates(ctx,{});
const rows=[];
let accepted=0,confirmed=0;
for(const filename of fs.readdirSync(path.join(root,'data/reviews')).sort()){
 if(!filename.endsWith('.json'))continue;
 const code=filename.slice(0,-5),file=path.join(root,'data/auto',filename);
 if(!fs.existsSync(file))continue;
 const candidate=JSON.parse(fs.readFileSync(file));
 const approval=candidates.accepted(candidate);
 if(!approval)continue;
 accepted++;confirmed+=!!approval.confirmed;
 for(const [index,[feature,source]] of candidates.entry(candidate.char).sequence.entries()){
  if(feature!=='横')continue;
  rows.push({char:candidate.char,stroke:index+1,source,confirmed:!!approval.confirmed,
   path:candidate.glyph.strokes[index],median:candidate.glyph.medians[index]});
 }
}
const browser=await launchBrowser();
try{
 const page=await browser.newPage();
 await page.setContent('<!doctype html><title>横画衬线检查</title>');
 for(let offset=0;offset<rows.length;offset+=64){
  const metrics=await page.evaluate(batch=>{
   const canvas=document.createElement('canvas');canvas.width=canvas.height=1024;
   const ctx=canvas.getContext('2d',{willReadFrequently:true});
   const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
   const element=document.createElementNS(svg.namespaceURI,'path');
   svg.append(element);document.body.append(svg);
   const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
   const result=batch.map(row=>{
    element.setAttribute('d',row.path);
    const rect=element.getBBox();
    const box={x:rect.x,y:rect.y,width:rect.width,height:rect.height};
    const x=Math.max(0,Math.floor(box.x)),y=Math.max(0,Math.floor(900-box.y-box.height));
    const width=Math.min(1024-x,Math.ceil(box.x+box.width)-x+1);
    const height=Math.min(1024-y,Math.ceil(900-box.y)-y+1);
    ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,1024,1024);
    ctx.setTransform(1,0,0,-1,0,900);ctx.fill(new Path2D(row.path),'evenodd');
    const pixels=ctx.getImageData(x,y,width,height).data;
    const profile=[];
    for(let col=0;col<width;col++){
     let top=-1,bottom=-1;
     for(let r=0;r<height;r++)if(pixels[(r*width+col)*4+3]>=128){if(top<0)top=r;bottom=r;}
     if(top>=0)profile.push({x:x+col,top:y+top,bottom:y+bottom});
    }
    const first=row.median[0],last=row.median.at(-1);
    const rising=last[1]-first[1]>Math.max(20,Math.abs(last[0]-first[0])*.2);
    if(!profile.length)return {category:'unresolved',box};
    const left=profile[0].x,span=profile.at(-1).x-left;
    const body=profile.filter(p=>p.x>=left+span*.15&&p.x<=left+span*.45);
    if(body.length<4)return {category:'unresolved',box};
    const meanX=body.reduce((s,p)=>s+p.x,0)/body.length;
    const line=row.median.slice(1).map((end,i)=>[row.median[i],end])
      .filter(([a,b])=>Math.abs(b[0]-a[0])>Math.max(8,3*Math.abs(b[1]-a[1])))
      .sort(([a,b],[c,d])=>Math.abs(d[0]-c[0])-Math.abs(b[0]-a[0]))[0];
    const slope=line?-(line[1][1]-line[0][1])/(line[1][0]-line[0][0]):0;
    const intercept=median(body.map(p=>p.top-slope*(p.x-meanX)));
    const thickness=median(body.map(p=>p.bottom-p.top+1));
    const threshold=Math.max(8,thickness*.35);
    const end=profile.filter(p=>p.x>=left+span*.65);
    const rises=end.map(p=>intercept+slope*(p.x-meanX)-p.top);
    const rise=Math.max(...rises);
    const raised=rises.filter(r=>r>=threshold).length;
    return {category:rising?'rising':rise>=threshold&&raised>=3?'raised_terminal':'no_clear_raised_terminal',
     rise_px:Math.round(rise*100)/100,body_thickness_px:thickness,threshold_px:threshold,box};
   });
   svg.remove();return result;
  },rows.slice(offset,offset+64));
  metrics.forEach((metric,i)=>Object.assign(rows[offset+i],metric));
 }
}finally{await browser.close();}
const counts=group=>Object.fromEntries([...new Set(group.map(row=>row.category))].map(category=>[
 category,group.filter(row=>row.category===category).length,
]));
const report={generated_at:new Date().toISOString(),accepted_characters:accepted,human_confirmed_characters:confirmed,
 horizontal_strokes:rows.length,counts:counts(rows),human_confirmed_counts:counts(rows.filter(row=>row.confirmed)),
 parameters:{size:1024,body_x_range:[.15,.45],terminal_x_start:.65,min_rise_px:8,thickness_ratio:.35,raised_columns_min:3},
 method:'1024 像素轮廓；右端相对横身上缘的抬高特征筛查。此特征用于复核衬线，非字体学上的完备分类。',rows};
fs.writeFileSync(new URL('horizontal-serifs.json',import.meta.url),JSON.stringify(report,null,1)+'\n');
const data=JSON.stringify(rows).replaceAll('<','\u003c');
fs.writeFileSync(new URL('horizontal-serifs.html',import.meta.url),`<!doctype html><meta charset="utf-8"><title>已验收横画端部复核</title>
<style>body{font:16px system-ui;margin:24px}label{margin-right:16px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}article{border:1px solid #ddd;padding:12px}svg{width:100%;height:100px}p{margin:8px 0}</style>
<h1>已验收横画端部复核</h1><p>全量 ${accepted} 字、${rows.length} 笔横。右端抬高为衬线候选特征，需结合轮廓复核。</p>
<label>字 <input id="query"></label><label>形态 <select id="category"><option value="">全部</option><option value="no_clear_raised_terminal">未检出明显右端抬高</option><option value="rising">向右上行</option><option value="raised_terminal">右端抬高</option><option value="unresolved">待复核</option></select></label>
<label><input id="confirmed" type="checkbox">仅人工确认</label><p id="count"></p><div class="grid"></div>
<script>const rows=${data};const query=document.getElementById('query'),category=document.getElementById('category'),confirmed=document.getElementById('confirmed'),count=document.getElementById('count');function render(){const selected=rows.filter(r=>(!query.value||query.value.includes(r.char))&&(!category.value||r.category===category.value)&&(!confirmed.checked||r.confirmed));count.textContent=selected.length+' 笔';document.querySelector('.grid').replaceChildren(...selected.map(r=>{const card=document.createElement('article'),label=document.createElement('p');label.textContent=r.char+' · 第 '+r.stroke+' 笔'+(r.confirmed?' · 人工确认':' · 自动验收');card.append(label);const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),p=document.createElementNS(svg.namespaceURI,'path'),b=r.box;svg.setAttribute('viewBox',[b.x-8,-b.y-b.height-8,b.width+16,b.height+16].join(' '));p.setAttribute('d',r.path);p.setAttribute('transform','scale(1 -1)');p.setAttribute('fill-rule','evenodd');svg.append(p);card.append(svg);const detail=document.createElement('p');detail.textContent=({raised_terminal:'右端抬高',no_clear_raised_terminal:'未检出明显右端抬高',rising:'向右上行',unresolved:'待复核'}[r.category])+(r.rise_px===undefined?'':' · 抬高 '+r.rise_px+' px');card.append(detail);return card;}));}for(const element of [query,category,confirmed])element.oninput=render;render();</script>`);
console.log(JSON.stringify({...report,rows:undefined},null,2));
