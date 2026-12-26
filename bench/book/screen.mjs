// Browser observations of saved glyphs, never candidate generation.
import fs from "node:fs";
import {createHash} from "node:crypto";
import {chromium} from "playwright";
import {pathToFileURL} from "node:url";
import path from "node:path";

const [manifest,dir="screen",root="../../../.."]=process.argv.slice(2);
const sha=data=>createHash("sha256").update(data).digest("hex");
const rows=JSON.parse(fs.readFileSync(manifest));
const {loadFonts,extractGlyph}=await import(pathToFileURL(path.resolve(root,"app/lib/font-extract.mjs")));
const fonts=loadFonts("external/kai");
const thisVersion=sha(fs.readFileSync(new URL(import.meta.url)));
fs.mkdirSync(dir,{recursive:true});
fs.mkdirSync("masks",{recursive:true});
const browser=await chromium.launch();
try {
 const page=await browser.newPage();
 await page.setContent('<html lang="zh-CN"><span style="font:500 128px Heiti SC">汉</span></html>');
 await page.evaluate(()=>document.fonts.ready);
 const cdp=await page.context().newCDPSession(page);
 await cdp.send("DOM.enable");
 await cdp.send("CSS.enable");
 const tree=await cdp.send("DOM.getDocument");
 const span=await cdp.send("DOM.querySelector",{nodeId:tree.root.nodeId,selector:"span"});
 const used=await cdp.send("CSS.getPlatformFontsForNode",span);
 if(!used.fonts.some(f=>/Heiti ?SC|黑体-简/.test(f.familyName+f.postScriptName)))throw Error("Heiti SC unavailable");
 const keys=Object.keys(rows);
 let processed=0;
 for(let offset=0;offset<keys.length;offset+=32){
   const items=[];
   for(const k of keys.slice(offset,offset+32)){
    const raw=fs.readFileSync(rows[k]),sum=sha(raw);
    const original=fs.readFileSync("data/font-inputs/"+k.codePointAt(0).toString(16)+".json");
    const key=k.normalize("NFD")===k?k:"u"+k.codePointAt(0).toString(16);
    const record=dir+"/"+key+".json",ref="masks/"+key+".json";
    if(fs.existsSync(record)&&fs.existsSync(ref)){
      const a=JSON.parse(fs.readFileSync(record));
      if(a.sha256===sum&&a.source===sha(original)&&a.version===thisVersion&&a.font===fonts[0].sha256)continue;
    }
    const glyph=JSON.parse(raw);
    if(glyph.char!==k)throw Error("glyph mismatch "+k);
    items.push({k,sum,record,ref,source:sha(original),original:JSON.parse(original).path,strokes:glyph.strokes,
                kai:extractGlyph(fonts,k).path});
   }
   if(!items.length)continue;
   const result=await page.evaluate(items=>{
    const tiny=document.createElement("canvas"),large=document.createElement("canvas"),name=document.createElement("canvas");
    tiny.height=tiny.width=100;large.height=large.width=400;name.height=name.width=192;
    const little=tiny.getContext("2d",{willReadFrequently:true}),big=large.getContext("2d",{willReadFrequently:true});
    function draw(ctx,paths){
      ctx.resetTransform();ctx.clearRect(0,0,ctx.canvas.width,ctx.canvas.width);
      const scale=ctx.canvas.width/1024;ctx.setTransform(scale,0,0,-scale,0,900*scale);
      for(const d of paths)ctx.fill(new Path2D(d),"evenodd");
      return ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height).data;
    }
    function delta(a,b,size){
      let loss=0,added=0,max=0,lossAt=null,gainAt=null,absolute=0;
      for(let y=0;y<100;y++)for(let x=0;x<100;x++){
        let diff=0;
        for(let j=0;j<size;j++)for(let i=0;i<size;i++){
          const idx=4*((y*size+j)*100*size+x*size+i)+3;
          diff+=a[idx]-b[idx];
        }
        diff/=size*size;
        absolute+=Math.abs(diff);max=Math.max(max,Math.abs(diff));
        if(diff>=160){loss++;lossAt=[x,y]}
        if(diff<=-160){added++;gainAt=[x,y]}
      }
      return {loss,added,max:+(max/255).toFixed(3),absolute:+(absolute/255).toFixed(3),lossAt,gainAt};
    }
    return items.map(({k,original,strokes,kai})=>{
      const normal=delta(draw(little,[original]),draw(little,strokes),1);
      const area=delta(draw(big,[original]),draw(big,strokes),4);
      const ctx=name.getContext("2d");ctx.resetTransform();ctx.fillStyle="white";ctx.fillRect(0,0,192,192);
      ctx.font='500 160px "Heiti SC"';ctx.textAlign="center";ctx.fillStyle="black";ctx.fillText(k,96,151);
      const heiti=name.toDataURL().split(",")[1];
      ctx.fillStyle="white";ctx.fillRect(0,0,192,192);ctx.fillStyle="black";
      const s=172/1024;ctx.setTransform(s,0,0,-s,10,159);
      ctx.fill(new Path2D(kai),"nonzero");
      return {normal,area,heiti,kai:name.toDataURL().split(",")[1]};
    });
   },items);
   for(const [i,t] of items.entries()){
      const {normal,area,heiti,kai}=result[i];
      const evidence=JSON.stringify({normal,area,source:t.source,sha256:t.sum,version:thisVersion,font:fonts[0].sha256});
      for(const [fn,b] of [[t.ref,JSON.stringify({heiti,kai})],[t.record,evidence]]){
         fs.writeFileSync(fn+".pending",b);fs.renameSync(fn+".pending",fn);
      }
      processed++;
   }
   console.log(offset+items.length,processed,items.at(-1).k);
 }
}finally{await browser.close()}
