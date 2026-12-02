// 无浏览器的生产驱动（OpenSpec in-process-raster-measurement）：生成 → 进程内测量（/api/measure）→ 按审查页同一套升级规则
// （结构原因→retry 深度；深度后仍碎片／笔数→verifyTails 尾部校验）→ 再测量，直到无结构原因或升级用尽。候选记 measurement_source:'node'。
//   node scripts/production/drive-node.mjs 字串 [--port 4410] [--retry]
// 页面／drive.mjs（浏览器）仍是验收口径；这里只用于批处理里的升级决策与粗筛。
const args=process.argv.slice(2);
const port=Number(args.find((a,i)=>args[i-1]==='--port')||4410),retry=args.includes('--retry');
const chars=[...new Set(args.filter(a=>!a.startsWith('--')&&args[args.indexOf(a)-1]!=='--port').join(''))];
if(!chars.length)throw Error('用法：node scripts/production/drive-node.mjs 字串 [--port 端口] [--retry]');
const base=`http://127.0.0.1:${port}`;
const api=async(route,body)=>{const r=await fetch(base+route,body===undefined?undefined:{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify(body)});const v=await r.json();if(!r.ok||v?.ok===false)throw Error(v?.error||('HTTP '+r.status));return v;};
const STRUCTURAL=['stroke_count_mismatch','extraction_error','crossing_misassigned','composite_difference','fragmented_strokes','median_points_outside'];
const out=[];
for(const char of chars){
  const t0=Date.now();
  try{
    const before=await(await fetch(base+'/api/character?char='+encodeURIComponent(char))).json();
    if(before.accepted){out.push({char,skipped:'accepted'});continue;}
    if(!retry&&before.candidate?.geometry&&!['stale','failed'].includes(before.candidate.status)){out.push({char,skipped:'already_checked',status:before.candidate.status});continue;}
    let c=(await api('/api/generate',{char,retry})).candidate??await api('/api/generate',{char,retry});
    if(c.accepted){out.push({char,skipped:'accepted'});continue;}
    if(c.status==='failed'){out.push({char,status:'failed',reasons:c.reasons,error:c.error});continue;}
    const steps=[];
    let checked=await api('/api/measure',{char:c.char,revision:c.revision});
    steps.push({step:'measure',status:checked.status,reasons:checked.reasons,missing:checked.geometry.missing_px,overflow:checked.geometry.overflow_px,ms:checked.measurement_ms});
    for(let attempt=0;attempt<2;attempt++){
      const retryTails=checked.deep_recovery&&!checked.raster_verify_tails&&checked.reasons.some(r=>r==='fragmented_strokes'||r==='stroke_count_mismatch');
      if((checked.deep_recovery&&!retryTails)||!checked.reasons.some(r=>STRUCTURAL.includes(r)))break;
      const rebuilt=await api('/api/generate',{char,previousRevision:checked.revision,retry:true,verifyTails:retryTails});
      if(rebuilt.accepted||!rebuilt.deep_recovery)break;
      checked=await api('/api/measure',{char:rebuilt.char,revision:rebuilt.revision});
      steps.push({step:'retry:'+(retryTails?'tails':'deep'),status:checked.status,reasons:checked.reasons,missing:checked.geometry.missing_px,overflow:checked.geometry.overflow_px});
    }
    out.push({char,status:checked.status,reasons:checked.reasons,count:checked.glyph.strokes.length,expected:checked.expected_count,missing_px:checked.geometry.missing_px,overflow_px:checked.geometry.overflow_px,method:checked.method,measurement_source:checked.measurement_source,steps,ms:Date.now()-t0});
  }catch(e){out.push({char,error:e.message});}
}
for(const r of out)console.log(JSON.stringify(r));
