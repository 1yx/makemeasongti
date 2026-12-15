import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
const [base, dir, chars] = process.argv.slice(2);
const read = f => JSON.parse(fs.readFileSync(path.join(base, f)));
const palette = ['#1266a2','#cc4c32','#168461','#8941aa','#bd7600','#057b8f','#c93475','#617818','#5c50c8','#af3939','#14877a','#a8581c','#b23398','#394d73','#008eb5','#45571a','#c35d73','#893f13','#6863a7','#278346'];
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function windows(bridges) {
  const groups=[];
  for (const {points} of bridges) {
    const near=groups.filter(g=>points.some(a=>g.some(b=>dist(a,b)<60)));
    for(const g of near)groups.splice(groups.indexOf(g),1);
    groups.push([...points,...near.flat()]);
  }
  return groups.sort((a,b)=>b.length-a.length).slice(0,6).map(g=>{
    const x=g.map(t=>t[0]),y=g.map(t=>t[1]),w=Math.max(160,Math.max(...x)-Math.min(...x)+90,Math.max(...y)-Math.min(...y)+90);
    return [(Math.max(...x)+Math.min(...x)-w)/2,900-(Math.max(...y)+Math.min(...y)+w)/2,w,w].join(" ");
  });
}
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1472,height:850}});
 for(const k of chars){
  const {strokes,medians}=read('glyphs/'+k+'.json'),d=read('detail/'+k+'.json');
  const frame='0 0 1024 1024';
  const region=(i,c)=>'<path fill="'+c+'" fill-rule="evenodd" d="'+strokes[i]+'"/>';
  const svg=(box,slot=-1)=>{
    const all=strokes.map((s,i)=>region(i,slot<0?palette[i%palette.length]:'#e5e8e9')).join('');
    const lines=medians.map((m,i)=>{
      if(slot>=0&&i!==slot)return '';
      const dot=(p,c)=>'<circle cx="'+p[0]+'" cy="'+p[1]+'" r="'+(slot<0?10:17)+'" fill="'+c+'" stroke="white" stroke-width="3"/>';
      return '<polyline points="'+m.join(' ')+'" stroke="#111" stroke-width="'+(slot<0?4:7)+'" fill="none"/>'+dot(m[0],'#00df38')+dot(m.at(-1),'#ff0026');
    }).join('');
    return '<svg viewBox="'+box+'"><g transform="translate(0 900) scale(1 -1)">'+all+(slot<0?'':region(slot,palette[slot%palette.length]))+lines+'</g></svg>';
  };
  const cell=(title,body)=>'<div><b>'+title+'</b>'+body+'</div>';
  const zoom=windows(d.bridges).map((b,i)=>cell('窗 '+(i+1),svg(b))).join('');
  const tiles=d.names.map((n,i)=>cell((i+1)+' '+n,svg(frame,i))).join('');
  await page.setContent('<style>body{margin:8px;font:23px system-ui;color:#193443}main{display:grid;grid-template-columns:700px 1fr}section,footer{display:grid;grid-template-columns:repeat(3,1fr)}footer{grid-template-columns:repeat(5,1fr)}div{position:relative;border:1px solid #dae1e5}b{position:absolute;background:#fffe;left:4px}svg{width:100%;display:block}</style><main>'+cell(k,svg(frame))+'<section>'+zoom+'</section></main><footer>'+tiles+'</footer>');
  await page.screenshot({path:path.join(dir,k+'.png'),fullPage:true});
 }
}finally{await browser.close()}
