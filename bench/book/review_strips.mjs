// Glyph rows at 100 CSS pixels. Distinct start markers show pen direction.
import fs from "node:fs";
import {chromium} from "playwright";
const root="build/book_11062";
const rewrite=process.argv.indexOf("--rewrite");
const part=rewrite<0?"":process.argv[rewrite+1]||"";
if(!["","earlier","mutated"].includes(part)) throw Error("未知底稿目录");
const reviewFolder=process.argv.find(arg=>/^--review\d+(?:-source)?$/.test(arg));
const base=reviewFolder?root+"/"+reviewFolder.slice(2).replace("-source","/source"):process.argv.includes("--junction-source")?root+"/review12/source":process.argv.includes("--junction")?root+"/review12":process.argv.includes("--residual")?root+"/review11":rewrite<0?root+(process.argv.includes("--overlap")?"/review9":process.argv.includes("--playback")?"/review8":process.argv.includes("--median")?"/review7":process.argv.includes("--contrast")?"/review6":"/review5"):root+"/review10"+(part?"/"+part:"");
const read=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const keys=read(base+"/boards.json");
const names=read(root+"/data/catalog.json").characters;
const browser=await chromium.launch();
try {
  const page=await browser.newPage({viewport:{width:1512,height:1232}});
  const rows=[], index={};
  const cell=(x,y,text,body)=>'<g transform="translate('+x+' '+y+')"><text x="4" y="11" font-size="12">'+text+'</text><g transform="translate(2 104) scale(.09765625 -.09765625)">'+body+'</g></g>';
  for(const k of keys) {
    const g=read(base+"/glyphs/"+k+".json");
    const raw=read(root+"/data/font-inputs/"+k.codePointAt(0).toString(16)+".json").path;
    index[k]=[];
    for(let a=0;a<g.strokes.length;a+=13) {
      index[k].push([Math.floor(rows.length/10),rows.length%10,a+1]);
      const y=rows.length%10*123;
      let html=cell(0,y,k+' 原字','<path d="'+raw+'" fill="#253746" fill-rule="evenodd"/>');
      for(let i=a;i<Math.min(a+13,g.strokes.length);i++) {
        const m=g.medians[i], x=(i-a+1)*108;
        html+=cell(x,y,(i+1)+names[k].sequence[i][0],
          '<path d="'+raw+'" fill="#edf0f1" fill-rule="evenodd"/>'+
          '<path d="'+g.strokes[i]+'" fill="#126957" fill-rule="evenodd"/>'+
          '<polyline points="'+m.map(pair=>pair.join(',')).join(' ')+'" stroke="#ffbe55" stroke-width="9" fill="none"/>'+
          '<circle cx="'+m[0][0]+'" cy="'+m[0][1]+'" r="15" fill="#dd3011"/>');
      }
      rows.push(html);
    }
  }
  fs.writeFileSync(base+"/strips.json",JSON.stringify(index));
  for(let j=0;j<rows.length;j+=10) {
    const html='<html><body style="margin:0;background:white"><svg width="1512" height="1232" style="font-family:sans-serif">'+rows.slice(j,j+10).join("")+'</svg></body></html>';
    await page.setContent(html);
    await page.screenshot({path:base+"/strip-"+String(j/10).padStart(2,"0")+".png"});
  }
} finally {await browser.close()}
