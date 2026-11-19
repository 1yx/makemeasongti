const costTool=window.validation,costData=costTool.source;
const costPhases=['medians','outline','review','rework','reference'];
let costIndex=0,costActive=null,costSaveFailed=false,costStorageBlocked=false;
let costRecords=costData.samples.map(s=>({char:s.char,group:s.cost_group,outcome:'pending',seconds:{},machine_ms:0,note:'',human_confirmed:false,revisions:0,prepared:false}));
function costAdd(record,phase,seconds) {
  assert(costPhases.includes(phase)&&Number.isFinite(seconds)&&seconds>=0,'非法计时');
  record.seconds[phase]=(record.seconds[phase]||0)+seconds;
}
function costTotal(record){return Object.values(record.seconds).reduce((a,b)=>a+b,0);}
function costValidate(data) {
  assert(data.pipeline_sha256===costData.pipeline_sha256,'算法版本不同，请保留原记录');
  assert(Array.isArray(data.records)&&data.records.length===24,'需要完整的 24 字记录');
  data.records.forEach((r,i)=>{
    const s=costData.samples[i];
    assert(r.char===s.char&&r.group===s.cost_group&&['pending','complete','blocked'].includes(r.outcome),'字集或状态不匹配');
    assert(r.seconds&&typeof r.seconds==='object'&&!Array.isArray(r.seconds)&&Object.entries(r.seconds).every(([k,v])=>costPhases.includes(k)&&Number.isFinite(v)&&v>=0),'计时无效');
    assert(Number.isFinite(r.machine_ms)&&r.machine_ms>=0&&typeof r.note==='string'&&r.note.length<=10000,'记录无效');
    if(r.glyph)assert(r.glyph.char===r.char&&validMedians(r.glyph.medians,s.count)&&Array.isArray(r.glyph.strokes)&&r.glyph.strokes.length===s.count&&r.glyph.strokes.every(p=>typeof p==='string'),'字形无效');
    if(r.draft)assert(Array.isArray(r.draft.medians)&&r.draft.medians.length<=256&&r.draft.medians.every(a=>Array.isArray(a)&&a.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))&&typeof r.draft.strokesText==='string','草稿无效');
    if(r.outcome==='complete')assert(r.glyph&&r.human_confirmed&&r.seconds.review>0,'完成态缺少审查或产物');
  });
}
function costSnapshot(){return {pipeline_sha256:costData.pipeline_sha256,font_sha256:costData.font_sha256,measurement_status:costRecords.some(r=>costTotal(r)>0)?'in_progress':'not_started',exported_at:new Date().toISOString(),records:costRecords};}
function costPersist(){if(costStorageBlocked)return;try{localStorage.setItem(costData.storage_key,JSON.stringify(costSnapshot()));costSaveFailed=false;}catch(e){costSaveFailed=true;$('cost-status').textContent='自动保存不可用，请导出记录避免丢失';}}
function costCapture(){const r=costRecords[costIndex],draft=costTool.draft(),glyph=costTool.results[costIndex]?.glyph||r.glyph;
  if(r.outcome==='complete'&&(JSON.stringify(draft)!==JSON.stringify(r.draft)||JSON.stringify(glyph)!==JSON.stringify(r.glyph)||!$('cost-confirm').checked)){r.outcome='pending';r.human_confirmed=false;r.revisions++;$('cost-confirm').checked=false;delete r.finished_at;}
  r.draft=draft;r.glyph=glyph;r.note=$('cost-note').value;r.human_confirmed=$('cost-confirm').checked;costPersist();}
function costSettle(){if(costActive){const now=performance.now();costAdd(costRecords[costActive.index],costActive.phase,(now-costActive.start)/1000);costActive.start=now;}}
function costPause(){costSettle();costActive=null;costCapture();costRefresh();}
function costRefresh(){
  const r=costRecords[costIndex],running=costActive?(performance.now()-costActive.start)/1000:0,total=costTotal(r)+running;
  const sample=costData.samples[costIndex];$('cost-hint').textContent=`${sample.char} · ${sample.count} 笔 · 当前轨迹 ${costTool.draft().medians.length} 笔 · TSV 码 ${sample.sequence}（1横 2竖 3撇 4点/捺 5折）`;
  $('cost-time').textContent=`${String(Math.floor(total/60)).padStart(2,'0')}:${String(Math.floor(total%60)).padStart(2,'0')}`;
  const groups={};for(const x of costRecords){const g=groups[x.group]??={completed:0,blocked:0,measured_seconds:0};g.completed+=x.outcome==='complete';g.blocked+=x.outcome==='blocked';g.measured_seconds+=costTotal(x);}
  $('cost-summary').textContent=JSON.stringify(groups,null,2);
  if(!costSaveFailed)$('cost-status').textContent=`${r.char} · ${r.group} · ${r.outcome} · ${costActive?'计时中':'已暂停'} · ${r.prepared?'已准备':'待准备'}`;
}
function costLoad(){
  const r=costRecords[costIndex];$('cost-note').value=r.note;$('cost-confirm').checked=r.human_confirmed;
  if(r.glyph){const start=performance.now();costTool.results[costIndex]=experiment(costData.samples[costIndex],r.glyph.medians,r.glyph.strokes);r.machine_ms+=performance.now()-start;}
  costTool.select(costIndex);
  if(r.draft)costTool.restoreDraft(r.draft);
  costRefresh();
}
function costGenerate(sample,medians,shouldAlign=false){
  assert(validMedians(medians,sample.count),'轨迹笔数或坐标不符合要求');
  const mask=rasterize([sample.outline],1024);
  const fitted=shouldAlign?alignMedians(mask,medians).medians:medians;
  const labels=assign(mask,fitted,1024).labels,restored=restoreCrossings(mask,labels,fitted,64,24);
  return experiment(sample,fitted,restored.paths);
}
$('use').onclick=()=>{costTool.results[costIndex]=costGenerate(costData.samples[costIndex],costTool.draft().medians);costTool.select(costIndex);};
$('import').onchange=async e=>{const f=e.target.files[0];if(!f)return;assert(f.size<=2*1024*1024,'文件过大');const data=JSON.parse(await f.text()),s=costData.samples[costIndex];assert(data.char===s.char,'字符不一致');costTool.results[costIndex]=data.strokes?experiment(s,data.medians,data.strokes):costGenerate(s,data.medians);costTool.select(costIndex);};
$('cost-prepare').onclick=()=>{try{
  costPause();const r=costRecords[costIndex],s=costData.samples[costIndex];
  if(r.prepared){$('cost-status').textContent='已有草稿，继续操作即可';return;}
  const start=performance.now();
  if(s.medians){costTool.results[costIndex]=costGenerate(s,s.medians,true);costTool.select(costIndex);}
  r.machine_ms+=performance.now()-start;r.prepared=true;costCapture();costRefresh();
}catch(e){$('cost-status').textContent=e.message;}};
$('cost-start').onclick=()=>{try{
  const r=costRecords[costIndex];assert(r.prepared,'先准备当前字');assert(r.outcome==='pending','先点击继续返工');
  costSettle();costActive={index:costIndex,phase:$('cost-phase').value,start:performance.now()};r.started_at??=new Date().toISOString();costRefresh();
}catch(e){$('cost-status').textContent=e.message;}};
$('cost-pause').onclick=costPause;$('cost-phase').onchange=costPause;
$('cost-note').oninput=costCapture;$('cost-confirm').onchange=costCapture;
const costOldChange=$('chars').onchange;
$('chars').onchange=e=>{costPause();costOldChange(e);costIndex=Number($('chars').value);costLoad();};
for(const [id,event] of [['use','onclick'],['apply','onclick'],['import','onchange']]){
  const old=$(id)[event];$(id)[event]=async e=>{const active=costActive;costPause();const start=performance.now();
    try{await old(e);}catch(error){$('cost-status').textContent=error.message;$('status').textContent=error.message;}finally{costRecords[costIndex].machine_ms+=performance.now()-start;costCapture();if(active)costActive={index:costIndex,phase:active.phase,start:performance.now()};costRefresh();}};
}
for(const id of ['draw','undo','clear'])$(id).addEventListener(id==='draw'?'pointerup':'click',()=>{costCapture();});
$('paths').addEventListener('input',costCapture);
$('cost-complete').onclick=()=>{try{
  costPause();const r=costRecords[costIndex],g=costTool.results[costIndex]?.glyph,d=costTool.draft();
  assert(r.outcome==='pending'&&g,'先生成完整候选');assert(r.human_confirmed&&r.seconds.review>0,'需要实际审查计时并人工确认');
  assert(JSON.stringify(d.medians)===JSON.stringify(g.medians)&&JSON.stringify(JSON.parse(d.strokesText))===JSON.stringify(g.strokes),'请先采用当前轨迹和轮廓，再标记完成');
  const start=performance.now(),checked=experiment(costData.samples[costIndex],g.medians,g.strokes);r.machine_ms+=performance.now()-start;
  assert(!checked.metrics.empty_strokes.length&&!checked.metrics.missing_px&&!checked.metrics.overflow_px,'仍有空笔画、合成缺失或溢出，可继续修复或标记受阻');
  r.glyph=g;r.metrics=checked.metrics;r.outcome='complete';r.finished_at=new Date().toISOString();costCapture();costRefresh();
}catch(e){$('cost-status').textContent=e.message;}};
$('cost-blocked').onclick=()=>{try{costPause();const r=costRecords[costIndex];assert(r.note.trim(),'请记录受阻原因');r.outcome='blocked';costCapture();costRefresh();}catch(e){$('cost-status').textContent=e.message;}};
$('cost-reopen').onclick=()=>{costPause();const r=costRecords[costIndex];r.outcome='pending';r.human_confirmed=false;r.revisions++;delete r.finished_at;$('cost-confirm').checked=false;$('cost-phase').value='rework';costCapture();costRefresh();};
$('cost-export').onclick=()=>{costPause();downloadJSON(costSnapshot(),'cost-records.json');};
$('cost-import').onchange=async e=>{try{costPause();const f=e.target.files[0];if(!f)return;assert(f.size<=8*1024*1024,'文件过大');const data=JSON.parse(await f.text());costValidate(data);costRecords=data.records;costStorageBlocked=false;costSaveFailed=false;costTool.results.length=0;costLoad();costPersist();}catch(e){$('cost-status').textContent=e.message;}};
document.addEventListener('visibilitychange',()=>{if(document.hidden&&costActive?.phase!=='reference')costPause();});
window.addEventListener('pagehide',costPause);
setInterval(()=>{costRefresh();},1000);
setInterval(()=>{if(costActive){costSettle();costCapture();}},5000);
// A runnable clock arithmetic check; these synthetic values never enter the operator's records.
const costCheck={seconds:{}};costAdd(costCheck,'medians',1.25);costAdd(costCheck,'medians',.75);costAdd(costCheck,'review',3);assert(costTotal(costCheck)===5,'计时累计自检失败');
try{const stored=localStorage.getItem(costData.storage_key);if(stored){const d=JSON.parse(stored);costValidate(d);costRecords=d.records;}}catch(e){costStorageBlocked=true;costSaveFailed=true;$('cost-status').textContent='已保存记录未能加载，请先备份或导入导出的 JSON';}
for(const id of ['review','reason'])$(id).parentElement.hidden=true;$('reviewSave').hidden=true;
costLoad();
window.costValidation={snapshot(){costSettle();costCapture();return costSnapshot();},validate:costValidate,add:costAdd,total:costTotal,get records(){return costRecords;},pause:costPause};
