// 2.2 tolerance calibration: distribution of composite missing/overflow pixels
// across all geometry-checked candidates, plus a stratified spot-check rule.
// Read-only over data/auto + data/catalog; writes scripts/tolerance-calibration/report.json.
// Run after a production drive: node scripts/tolerance-calibration/run.mjs
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const catalog=read(path.join(root,'data/catalog.json'));
const buckets=[0,1,2,3,4,5,8,12,20,50,100,250,1000,Infinity];
const hist=(key,value)=>{const i=buckets.findIndex(b=>value<=b);dist[key][Math.min(i,buckets.length-1)]=(dist[key][Math.min(i,buckets.length-1)]||0)+1;};
const dist={missing:{},overflow:{}},rows=[];
for(const [char,entry] of Object.entries(catalog.characters)){
 const code=char.codePointAt(0).toString(16),p=path.join(root,'data/auto',code+'.json');
 if(!fs.existsSync(p))continue;
 const c=read(p);
 if(!c.geometry)continue;
 const countOk=c.glyph.strokes.length===entry.count;
 const structural=c.reasons.some(r=>['stroke_count_mismatch','median_failed','extraction_error'].includes(r));
 hist('missing',c.geometry.missing_px);hist('overflow',c.geometry.overflow_px);
 rows.push({char,tier:entry.tier,count_ok:countOk,structural,missing:c.geometry.missing_px,overflow:c.geometry.overflow_px,
  empty:c.geometry.empty_strokes.length,fragmented:c.geometry.fragmented_strokes.length,
  outside:c.geometry.strokes.filter(s=>s.median_points_outside).length});
}
const pct=(list,q)=>list.length?list[Math.floor((list.length-1)*q)]:null;
const within=(r,limit)=>r.missing<=limit&&r.overflow<=limit;
const report={
 generated_at:new Date().toISOString(),
 sample:{geometry_checked:rows.length,count_ok:rows.filter(r=>r.count_ok).length,
  count_ok_clean_structure:rows.filter(r=>r.count_ok&&!r.structural).length,
  by_tier:Object.fromEntries([1,2,3,0].map(t=>[t||'regression',rows.filter(r=>r.tier===t).length]))},
 distribution:{buckets,missing:dist.missing,overflow:dist.overflow},
 quantiles:{
  missing_count_ok_clean:{p50:pct(rows.filter(r=>r.count_ok&&!r.structural).map(r=>r.missing).sort((a,b)=>a-b),.5),
   p90:pct(rows.filter(r=>r.count_ok&&!r.structural).map(r=>r.missing).sort((a,b)=>a-b),.9),
   p99:pct(rows.filter(r=>r.count_ok&&!r.structural).map(r=>r.missing).sort((a,b)=>a-b),.99)},
  overflow_count_ok_clean:{p50:pct(rows.filter(r=>r.count_ok&&!r.structural).map(r=>r.overflow).sort((a,b)=>a-b),.5),
   p90:pct(rows.filter(r=>r.count_ok&&!r.structural).map(r=>r.overflow).sort((a,b)=>a-b),.9),
   p99:pct(rows.filter(r=>r.count_ok&&!r.structural).map(r=>r.overflow).sort((a,b)=>a-b),.99)}},
 acceptance_thresholds:Object.fromEntries([1,2,3,5,8].map(limit=>[String(limit),rows.filter(r=>r.count_ok&&!r.structural&&within(r,limit)).length])),
 spot_check_rule:{
  proposal:'分层抽检：每层级按 acceptance 记录的 automatic_pass 字符分层，每层抽 2%（至少 20 字，不足全抽）重新播放核对；needs_review 中仅余对应不确定的字按同比例抽检confirmed_warnings的真实性。',
  rationale:'机器通过≠形状正确（如"井"案例）；抽检用于估计错检率，不改变验收门槛。'},
};
fs.writeFileSync(path.join(root,'scripts/tolerance-calibration/report.json'),JSON.stringify(report,null,1));
console.log(JSON.stringify(report,null,1));
