// Chrome canvas at CSS 100px em, with and without 4x device pixel density.
// Use a separate fill per stroke so winding direction across strokes is irrelevant.
import fs from "node:fs";
import crypto from "node:crypto";
import { chromium } from "playwright";

const root="build/book_11062";
const rewrite=process.argv.indexOf("--rewrite");
const part=rewrite<0?"":process.argv[rewrite+1]||"";
if(!["","earlier","mutated"].includes(part)) throw Error("未知底稿目录");
const reviewFolder=process.argv.find(arg=>/^--review\d+(?:-source)?$/.test(arg));
const base=reviewFolder?root+"/"+reviewFolder.slice(2).replace("-source","/source"):process.argv.includes("--junction-source")?root+"/review12/source":process.argv.includes("--junction")?root+"/review12":process.argv.includes("--residual")?root+"/review11":rewrite<0?root+(process.argv.includes("--overlap")?"/review9":process.argv.includes("--playback")?"/review8":process.argv.includes("--median")?"/review7":process.argv.includes("--contrast")?"/review6":process.argv.includes("--drafts")?"/review5":process.argv.includes("--solid")?"/review4":process.argv.includes("--third")?"/review3":process.argv.includes("--second")?"/review2":"/review"):root+"/review10"+(part?"/"+part:"");
const read = file => fs.readFileSync(file);
const browser = await chromium.launch();
const results = {};
try {
  const page = await browser.newPage({viewport:{width:100,height:100}});
  for (const name of fs.readdirSync(base+"/glyphs").filter(x=>x.endsWith(".json"))) {
    const bytes = read(base+"/glyphs/"+name);
    const {char, strokes}=JSON.parse(bytes);
    const src=read(root+"/data/font-inputs/"+char.codePointAt(0).toString(16)+".json");
    const path=JSON.parse(src).path;
    const stats=await page.evaluate(({path,strokes})=>{
      function mask(paths,dpr) {
        const canvas = document.createElement("canvas");
        canvas.width=canvas.height=100*dpr;
        const c=canvas.getContext("2d",{willReadFrequently:true});
        c.setTransform(100*dpr/1024,0,0,-100*dpr/1024,0,90*dpr);
        for (const stroke of paths) c.fill(new Path2D(stroke),"evenodd");
        const data=c.getImageData(0,0,canvas.width,canvas.height).data;
        const pixels=new Float32Array(10000);
        for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){
          pixels[100*Math.floor(y/dpr)+Math.floor(x/dpr)]+=data[(y*canvas.width+x)*4+3]/(dpr*dpr*255);
        }
        return pixels;
      }
      function diff(dpr) {
        const source=mask([path],dpr);
        const composed=mask(strokes,dpr);
        let missing=0,extra=0,peak=0, halfPixel=0, worst=[];
        source.forEach((v,i)=>{
          const delta=v-composed[i];
          missing+=Math.max(delta,0);
          extra+=Math.max(-delta,0);
          if(Math.abs(delta)>.5)halfPixel++;
          if(Math.abs(delta)>peak){peak=Math.abs(delta);worst=[i%100,Math.floor(i/100)]}
        });
        const round=x=>Math.round(x*1000)/1000;
        return {missing:round(missing),extra:round(extra),peak:round(peak),halfPixel,worst};
      }
      return {native:diff(1),supersampled:diff(4)};
    },{path,strokes});
    stats.glyph_sha256=crypto.createHash("sha256").update(bytes).digest("hex");
    stats.ink_sha256=crypto.createHash("sha256").update(src).digest("hex");
    results[char]=stats;
  }
} finally { await browser.close() }
fs.writeFileSync(base+"/canvas.json",JSON.stringify(results));
for (const d of ["native","supersampled"]){
  const values=Object.values(results).map(r=>r[d]);
  console.log(d,values.length,Math.max(...values.map(r=>r.peak)),values.filter(r=>r.halfPixel>0).length);
}
