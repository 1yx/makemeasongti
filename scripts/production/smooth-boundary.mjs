// 审查页「抹平合成差异」的脚本版：与 ReviewPage.autoRepair 完全相同的测量、修复、保存流程，
// 用同一浏览器栅格器（/geometry.js）与 /api/repair。成功时服务端按页面行为保存修桥草稿（含 pixel_patches 与中线端点）。
//   node scripts/production/smooth-boundary.mjs 字串 [--port 4410]
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('../../',import.meta.url));
const args=process.argv.slice(2);
const port=Number(args.find((a,i)=>args[i-1]==='--port')||4410);
const chars=[...new Set(args.filter(a=>!a.startsWith('--')&&args[args.indexOf(a)-1]!=='--port').join(''))];
if(!chars.length)throw Error('用法：node scripts/production/smooth-boundary.mjs 字串 [--port 端口]');
const base=`http://127.0.0.1:${port}`;
const browser=await chromium.launch();
try{
 const page=await browser.newPage();
 await page.goto(base+'/');
 const results=await page.evaluate(async ({chars,base})=>{
  const {measure,rasterize,repairBoundary,repairMedianEndpoints}=await import('/geometry.js');
  const api=async(route,body)=>{const r=await fetch(base+route,body===undefined?undefined:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const value=await r.json();if(!r.ok||value?.ok===false)throw Error(value?.error||('HTTP '+r.status));return value;};
  const out=[];
  for(const char of chars){
   const t0=performance.now();
   try{
    let c=(await (await fetch(base+'/api/character?char='+encodeURIComponent(char))).json()).candidate;
    if(c?.status==='stale'||c?.status==='failed'||c?.status==='not_generated')c=await api('/api/generate',{char,force:true});
    if(c.accepted){out.push({char,skipped:'accepted'});continue;}
    if(!c?.geometry){out.push({char,skipped:'no_geometry',status:c?.status});continue;}
    const before={missing:c.geometry.missing_px,overflow:c.geometry.overflow_px,fragmented:c.geometry.fragmented_strokes.length,outside:c.geometry.strokes.filter(s=>s.median_points_outside).length};
    const original=rasterize([c.path],1024),paths=c.order.map(i=>c.raw[i]);
    const medians=repairMedianEndpoints(paths,c.glyph.medians.map(m=>m||[]));
    let metrics=measure(paths,original,medians,1024);
    const boundary=repairBoundary(paths,original,medians);
    if(boundary)metrics=boundary.metrics;
    const improved=metrics.missing_px<before.missing||metrics.overflow_px<before.overflow||metrics.fragmented_strokes.length<before.fragmented||metrics.strokes.some((s,i)=>s.median_points_outside<c.geometry.strokes[i].median_points_outside);
    const notWorse=metrics.missing_px<=before.missing&&metrics.overflow_px<=before.overflow;
    if(!improved||!notWorse){out.push({char,result:'算法未改动：当前差异无法通过原生切口恢复或边缘像素修正消除',before,after:{missing:metrics.missing_px,overflow:metrics.overflow_px,fragmented:metrics.fragmented_strokes.length,outside:metrics.strokes.filter(s=>s.median_points_outside).length}});continue;}
    const repaired=await api('/api/repair',{char:c.char,revision:c.revision,metrics,medians,patches:boundary?.patches});
    out.push({char,result:'repaired',before,after:{missing:repaired.geometry.missing_px,overflow:repaired.geometry.overflow_px,fragmented:repaired.geometry.fragmented_strokes.length,outside:repaired.geometry.strokes.filter(s=>s.median_points_outside).length},status:repaired.status,reasons:repaired.reasons,ms:Math.round(performance.now()-t0)});
   }catch(e){out.push({char,error:e.message});}
  }
  return out;
 },{chars,base});
 for(const r of results)console.log(JSON.stringify(r));
}finally{await browser.close();}
