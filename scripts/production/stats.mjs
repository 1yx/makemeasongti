// 3.2: production run statistics from data/run-log.jsonl + data/auto + catalog.
// The final sweep re-logs already-checked chars as skip rows carrying status;
// per char we therefore prefer the latest row that carries a status/error, and
// take method/ms from the latest row that has them.
// Run: node scripts/production/stats.mjs   (writes scripts/production/run-stats.json)
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
const catalog=read('data/catalog.json');
const log=fs.readFileSync(path.join(root,'data/run-log.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
const last={};
for(let i=log.length-1;i>=0;i--){
 const r=log[i];
 if(!last[r.char])last[r.char]={...r};
 else{if(last[r.char].method===undefined&&r.method!==undefined)last[r.char].method=r.method;
  if(last[r.char].ms===undefined&&r.ms!==undefined)last[r.char].ms=r.ms;
  if(last[r.char].ts===undefined&&r.ts!==undefined)last[r.char].ts=r.ts;}
}
const driven=Object.entries(last).filter(([char])=>catalog.characters[char]).map(([char,r])=>({char,...r}));
const ms=driven.filter(r=>r.ms).map(r=>r.ms).sort((a,b)=>a-b);
const quantile=q=>ms.length?ms[Math.floor((ms.length-1)*q)]:null;
const totalMs=ms.reduce((a,b)=>a+b,0);
const byMethod={},byTier={1:{target:0,accepted:0,needs_review:0,not_driven:0},2:{target:0,accepted:0,needs_review:0,not_driven:0},3:{target:0,accepted:0,needs_review:0,not_driven:0},0:{target:0,accepted:0,needs_review:0,not_driven:0}},reasonTotals={};
for(const r of driven){
 if(r.status&&r.status!=='skipped'){
  const m=r.method||'unknown';
  byMethod[m]=byMethod[m]||{n:0,accepted:0,review_needed:0,failed:0};byMethod[m].n++;
  if(r.status==='machine_pass')byMethod[m].accepted++;else if(r.status==='failed')byMethod[m].failed++;else byMethod[m].review_needed++;
  for(const reason of r.reasons||[])reasonTotals[reason]=(reasonTotals[reason]||0)+1;
 }
}
for(const [char,entry] of Object.entries(catalog.characters)){
 const t=entry.tier,r=last[char];
 byTier[t].target++;
 if(!r||(!r.status&&!r.error))byTier[t].not_driven++;
 else if(r.status==='machine_pass'||r.skipped==='accepted')byTier[t].accepted++;
 else byTier[t].needs_review++;
}
const report={generated_at:new Date().toISOString(),
 run:{chars_with_outcome:driven.filter(r=>r.status||r.error).length,
  skipped_accepted:driven.filter(r=>r.skipped==='accepted'&&!r.status).length,
  errors:driven.filter(r=>r.error).length,
  generation_ms_total:Math.round(totalMs/60000)+' min (single-threaded sum; parallel lanes overlap)',
  per_char_ms:{p50:quantile(.5),p90:quantile(.9),p99:quantile(.99),max:ms.at(-1),mean:Math.round(totalMs/ms.length)}},
 outcome_by_method:byMethod,failure_reasons:Object.fromEntries(Object.entries(reasonTotals).sort((a,b)=>b[1]-a[1])),
 by_tier:byTier,
 note:'计时为单机试跑观测（M 系列 macOS，Node/Chromium 本地，三路并行），不是性能承诺；跳过字为既有验收。'};
fs.writeFileSync(path.join(root,'scripts/production/run-stats.json'),JSON.stringify(report,null,1));
console.log(JSON.stringify(report,null,1));
