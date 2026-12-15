import {chromium} from "playwright";
import fs from "node:fs";
const base=process.argv[2];
const {rows}=JSON.parse(fs.readFileSync(base+"/pi-kaishu/evaluation.json"));
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1000,height:220}});
 const tiles=rows.filter(r=>r.state==="ok"&&r.verdict!=="pass").map(r=>{
 const g=JSON.parse(fs.readFileSync(base+"/glyphs/"+r.char+".json"));
 const ids=Object.keys(r.issues).map(x=>+x-1);
 const path=(d,c)=>'<path fill="'+c+'" fill-rule="evenodd" d="'+d+'"/>';
 const ink=g.strokes.map(d=>path(d,"#e4e9ea")).join("");
 const focus=ids.map((i,j)=>path(g.strokes[i],["#1367a6","#cf553e","#0e957c","#9951b5"][j%4])).join("");
 const lines=ids.map(i=>{
  const m=g.medians[i],dot=([x,y],c)=>'<circle cx="'+x+'" cy="'+y+'" r="15" fill="'+c+'" stroke="white" stroke-width="4"/>';
  return '<polyline fill="none" stroke="#112839" stroke-width="6" points="'+m.join(" ")+'"/>'+dot(m[0],"#00e445")+dot(m.at(-1),"#ff0020");
 }).join("");
 return '<article>'+r.char+'　'+(r.verdict==="fail"?"判错":"不确定")+' · '+ids.map(i=>i+1).join("、")+'<svg viewBox="0 0 1024 1024"><g transform="translate(0 900) scale(1 -1)">'+ink+focus+lines+'</g></svg></article>'
 });
 await page.setContent('<meta charset="utf-8"><style>body{font:16px system-ui;background:#eef1ee;color:#173b42}main{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}article{background:white;text-align:center;padding:9px;border-radius:10px}svg{display:block;width:100%}h1{font-size:20px;margin:10px 4px}</style><h1>机器通过、Pi 标记的笔画　·　绿色起笔，红色收笔</h1><main>'+tiles.join("")+'</main>');
 await page.screenshot({path:base+"/pi-kaishu/flagged.png",fullPage:true});
}finally{await browser.close()}
