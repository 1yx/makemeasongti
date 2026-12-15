import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
const [base,dir,chars]=process.argv.slice(2);
const colors=['#1266a2','#cc4c32','#168461','#8941aa','#bd7600','#057b8f','#c93475','#617818','#5c50c8','#af3939','#14877a','#a8581c','#b23398','#394d73','#008eb5','#45571a','#c35d73','#893f13','#6863a7','#278346'];
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1280,height:680}});
 for(const k of chars){
  const {character,strokes,medians}=JSON.parse(fs.readFileSync(path.join(dir,k+'-楷.json')));
  const target=JSON.parse(fs.readFileSync(path.join(base,'glyphs',k+'.json')));
  if(character!==k||strokes.length!==medians.length||!strokes.every(s=>/^[MLQCZHVST0-9.,\s-]+$/i.test(s)))throw Error('Invalid reference '+k);
  const svg=(i=-1)=>{
   const fill=(j,c)=>'<path fill="'+c+'" fill-rule="evenodd" d="'+strokes[j]+'"/>';
   const regions=strokes.map((s,j)=>fill(j,i<0?colors[j%colors.length]:'#e1e7e8')).join('');
   const lines=medians.map((m,j)=>{
     if(i>=0&&j!==i)return '';
     const dot=([x,y],c)=>'<circle cx="'+x+'" cy="'+y+'" r="'+(i<0?11:17)+'" fill="'+c+'" stroke="white" stroke-width="3"/>';
     return '<polyline points="'+m.join(' ')+'" stroke="#111" stroke-width="'+(i<0?4:7)+'" fill="none"/>'+dot(m[0],'#00df38')+dot(m.at(-1),'#ff0026');
   }).join('');
   return '<svg viewBox="0 0 1024 1024"><g transform="translate(0 900) scale(1 -1)">'+regions+(i<0?'':fill(i,colors[i%colors.length]))+lines+'</g></svg>';
  };
  const tiles=strokes.map((s,i)=>'<div><b>楷 '+(i+1)+'</b>'+svg(i)+'</div>').join('');
  await page.setContent(`<style>body{font:22px system-ui;color:#173f45}header{padding:8px 14px;background:#e3f3ed}main{display:grid;grid-template-columns:450px 1fr}section{display:grid;grid-template-columns:repeat(3,1fr);align-content:start}div{position:relative;border:1px solid #dde5e6}svg{display:block;width:100%}b{position:absolute;left:6px}</style><header>${k}　楷体参考 · Make Me a Hanzi　楷体 ${strokes.length} 笔　宋体 ${target.strokes.length} 笔　${strokes.length===target.strokes.length?'按位置确认对应关系':'笔数不同，禁止直接对号'}</header><main>${svg()}<section>${tiles}</section></main>`);
  await page.screenshot({path:path.join(dir,k+'-楷.png'),fullPage:true});
 }
}finally{await browser.close()}
