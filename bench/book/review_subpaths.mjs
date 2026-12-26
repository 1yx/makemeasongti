// Read-only CSS-scale contrast of saved contours with and without old
// square subpaths. These numbers locate examples for viewing, never edits.
import fs from "node:fs";
import crypto from "node:crypto";
import { chromium } from "playwright";
const directory="build/book_11062/review20";
const table=JSON.parse(fs.readFileSync(directory+"/pieces.json"));
const inputs=[];
for(const [key,row]of Object.entries(table)) {
  if(row.path.split("/").includes("repairs")||fs.realpathSync(row.path).split("/").includes("repairs"))throw Error("受限来源");
  const data=fs.readFileSync(row.path);
  if(crypto.createHash("sha256").update(data).digest("hex")!==row.glyph_sha256)throw Error("版本有变化");
  const g=JSON.parse(data);
  for(const {stroke,squares}of row.details){
    if(!squares)continue;
    const shape=g.strokes[stroke-1];
    const main=shape.split(" M ")[0];
    inputs.push({key,stroke,squares,shape,main});
  }
}
const browser=await chromium.launch();
const result=[];
try {
  const page=await browser.newPage({viewport:{width:100,height:100}});
  for(let i=0;i<inputs.length;i+=80){
    const group=inputs.slice(i,i+80);
    const shard=await page.evaluate(group=>{
      const canvas=document.createElement("canvas");
      canvas.width=canvas.height=100;
      const ctx=canvas.getContext("2d",{willReadFrequently:true});
      function mask(path,offset){
        ctx.setTransform(1,0,0,1,0,0);
        ctx.clearRect(0,0,100,100);
        ctx.setTransform(100/1024,0,0,-100/1024,offset,90+offset);
        ctx.fill(path,"evenodd");
        return ctx.getImageData(0,0,100,100).data;
      }
      function measure(original,base,offset){
        const a=mask(original,offset), b=mask(base,offset);
        let peak=0,total=0,count=0,distant=0,islands=0,highest=[0,0],where=[0,0],largest=0;
        const round=x=>Math.round(x*10000)/10000;
        for(let k=3;k<a.length;k+=4){
          const diff=Math.abs(a[k]-b[k]);
          if(!diff)continue;
          const z=k>>2,x=z%100,y=Math.floor(z/100);
          if(diff>peak){peak=diff;highest=[x,y]}
          total+=diff;
          count++;
          if(b[k])continue;
          let attached=false;
          for(let v=Math.max(0,y-1);v<=Math.min(99,y+1)&&!attached;v++){
            for(let u=Math.max(0,x-1);u<=Math.min(99,x+1);u++){
              if(b[(v*100+u)*4+3]){attached=true;break}
            }
          }
          if(!attached){
            distant+=diff;
            islands++;
            if(diff>largest){largest=diff;where=[x,y]}
          }
        }
        return {offset,peak:round(peak/255),highest,total:round(total/255),count,
          away_total:round(distant/255),away_pixels:islands,away_peak:round(largest/255),where};
      }
      return group.map(({shape,main,key,stroke,squares})=>{
        const original=new Path2D(shape),base=new Path2D(main);
        return {key,stroke,squares,phases:[0,.25,.5,.75].map(p=>measure(original,base,p))};
      });
    },group);
    result.push(...shard);
    if((i+80)%2000===0)console.log("逐笔对照",result.length);
  }
} finally {await browser.close()}
fs.writeFileSync(directory+"/canvas-pieces.json",JSON.stringify(result));
const groups=result.flatMap(t=>t.phases);
for(const key of ["peak","total","away_total","away_peak","away_pixels"]){
  const arr=groups.map(x=>x[key]).sort((a,b)=>b-a);
  console.log(key,arr.length,arr[0],arr[99],arr[Math.floor(arr.length*.05)]);
}
