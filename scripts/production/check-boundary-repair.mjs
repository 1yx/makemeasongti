import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import {chromium} from 'playwright';
import {generate} from '../../app/lib/production-core.mjs';
import {applyPixelPatches} from '../technical-validation/pixel-patches.mjs';
import {tool} from '../upstream-vector-validation/tool.mjs';

const char=process.argv[2]||'趴';
assert.match(char,/^\p{Unified_Ideograph}$/u);
const code=char.codePointAt(0).toString(16);
const read=file=>JSON.parse(fs.readFileSync(new URL('../../'+file,import.meta.url)));
const candidate=read('data/auto/'+code+'.json');
const files=new Map(['/geometry.js','/pixel-patches.mjs'].map(url=>[
 url,fs.readFileSync(new URL('../technical-validation/'+(url==='/geometry.js'?'geometry.js':'pixel-patches.mjs'),import.meta.url)),
]));
const server=http.createServer((req,res)=>{
 res.setHeader('Content-Type',files.has(req.url)?'text/javascript':'text/html');
 res.end(files.get(req.url)||'<!doctype html><title>边缘修正回归</title>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
 browser=await chromium.launch();
 const page=await browser.newPage();
 await page.goto('http://127.0.0.1:'+server.address().port);
 const repair=await page.evaluate(async c=>{
  const {measure,rasterize,repairBoundary}=await import('/geometry.js');
  const paths=c.order.map(i=>c.raw[i]),original=rasterize([c.path],1024);
  const before=measure(paths,original,c.glyph.medians,1024);
  const result=repairBoundary(paths,original,c.glyph.medians);
  return {before,result,noOp:result&&repairBoundary(result.strokes,original,c.glyph.medians)===null,
   largeRejected:repairBoundary([],original,[])===null};
 },candidate);
 assert.ok(repair.result,'边缘差异应能修正');
 assert.ok((['玖','默'].includes(char)||repair.noOp)&&repair.largeRejected,'重复执行和大范围差异应保留原结果');
 const {metrics,patches}=repair.result;
 if(char==='黻'){
  assert.deepEqual(repair.before.fragmented_strokes,[15]);
  assert.equal(repair.before.strokes[14].components_4,3);
  assert.ok(patches.some(p=>p.stroke===14&&p.cells),'横撇的细边应在本笔内接回');
  assert.equal(metrics.strokes[14].components_4,1);
  assert.deepEqual([metrics.missing_px,metrics.overflow_px],[0,0]);
 }
 if(char==='次'){
  const keys=new Set(patches.map(({stroke,x,y})=>[stroke,x,y].join(',')));
  for(let y=411;y<=415;y++){
   assert.ok(keys.has([5,655,y].join(',')),'捺上的小碎片应移出');
   assert.ok(keys.has([4,655,y].join(',')),'小碎片应归入相接的撇');
  }
 }
 assert.deepEqual([metrics.empty_strokes,metrics.fragmented_strokes],[[],[]]);
 const fragmentRepair=repair.before.fragmented_strokes.length>0;
 if(char==='玖')assert.ok(metrics.missing_px+metrics.overflow_px<repair.before.missing_px+repair.before.overflow_px);
 assert.ok(metrics.missing_px<=(fragmentRepair||char==='默'?Math.min(3,repair.before.missing_px):0));
 assert.ok(metrics.overflow_px<=(char==='玖'?1:fragmentRepair||char==='默'?Math.min(3,repair.before.overflow_px):0));
 assert.ok(metrics.strokes.every(stroke=>stroke.median_points_outside===0));
 const pixel_patches=patches.map(patch=>({...patch,stroke:candidate.order[patch.stroke]}));
 const draftFile=new URL('../../data/bridges/wenjin-'+code+'.json',import.meta.url);
 const saved=fs.existsSync(draftFile)?JSON.parse(fs.readFileSync(draftFile)):null;
 const draft={...candidate,pixel_patches,auto_recovery:false,median_endpoints:candidate.median_endpoints??saved?.median_endpoints};
 const regenerated=generate(read('data/font-inputs/'+code+'.json'),read('data/catalog.json').characters[char],
  read('data/catalog.json').models,draft);
 assert.equal(JSON.stringify(regenerated.glyph.strokes),JSON.stringify(repair.result.strokes));
 assert.equal(JSON.stringify(regenerated.glyph.medians),JSON.stringify(candidate.glyph.medians));
 for(const stroke of regenerated.glyph.strokes)assert.ok(tool.svg.convertSVGPathToPaths(stroke).length);
 assert.throws(()=>applyPixelPatches(['M 0 0 L 1 0 L 0 1 Z'],[{stroke:0,x:-1,y:0}]));
 console.log(`「${char}」${repair.before.missing_px}/${repair.before.overflow_px} → ${metrics.missing_px}/${metrics.overflow_px}；碎片 ${repair.before.fragmented_strokes.length} → 0；重新生成复现，中线保留，无越界。`);
}finally{
 await browser?.close();
 await new Promise(resolve=>server.close(resolve));
}
