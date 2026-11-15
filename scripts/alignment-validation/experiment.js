import { assert, validMedians, rasterize, assign, vectorize, measure, experiment, selfCheck, segmentDistanceSquared, svgPath, medianPath } from '../technical-validation/geometry.js';
import { alignMedians, restoreCrossings, checkAlignment } from './alignment.js';

const $=id=>document.getElementById(id),SIZE=1024,colors=['#c0392b','#2980b9','#16804a','#884ea0','#b56500','#006b70','#bd3e79'];
let source,results=[],selected=0,frame=0,playing=false,checks;
const candidates=new Map();
function options() {
  const radius=Number($('radius').value),halfWidth=Number($('width').value);
  assert(Number.isFinite(radius)&&radius>=1&&radius<=256&&Number.isFinite(halfWidth)&&halfWidth>=1&&halfWidth<=radius,'参数须满足 1 ≤ 半宽 ≤ 半径 ≤ 256');
  return {radius,halfWidth};
}
function status(metrics) {
  return metrics.empty_strokes.length||metrics.fragmented_strokes.length||metrics.missing_px||metrics.overflow_px||metrics.strokes.some(s=>s.median_points_outside)?'needs_review':'machine_pass';
}
function compare(sample,params) {
  const started=performance.now(),baseline=experiment(sample);
  const record={char:sample.char,tags:sample.tags,size:SIZE,params,review:'pending',reason:'',baseline};
  if(!validMedians(sample.medians,sample.count))return {...record,status:baseline.status,elapsed_ms:performance.now()-started};
  const original=rasterize([sample.outline],SIZE),fit=alignMedians(original,sample.medians);
  const {labels,maxDistance}=assign(original,fit.medians,SIZE);
  const alignedPaths=vectorize(labels,SIZE,fit.medians.length),alignedMetrics=measure(alignedPaths,original,fit.medians,SIZE);
  const repaired=restoreCrossings(original,labels,fit.medians,params.radius,params.halfWidth);
  const overlapMetrics=measure(repaired.paths,original,fit.medians,SIZE);
  record.aligned={status:status(alignedMetrics),transform:fit.transform,metrics:alignedMetrics};
  record.overlap={status:status(overlapMetrics),crossings:repaired.crossings,added_px_per_stroke:repaired.added,overlap_px:repaired.overlapPixels,metrics:overlapMetrics};
  candidates.set(sample.char,{baseline:baseline.glyph,
    aligned:{char:sample.char,strokes:alignedPaths,medians:fit.medians},
    overlap:{char:sample.char,strokes:repaired.paths,medians:fit.medians},
    widths:{baseline:baseline.reveal_widths,aligned:maxDistance.map(d=>2*d+2),overlap:maxDistance.map(d=>Math.max(2*d+2,2*params.halfWidth+2))}});
  delete record.baseline.glyph;delete record.baseline.reveal_widths;
  return {...record,status:'compared',elapsed_ms:performance.now()-started};
}
function snapshot() {
  return {size:SIZE,seed:source.seed,font_sha256:source.font_sha256,sample_method:source.sample_method,browser:navigator.userAgent,
    alignment:'whole-glyph bounding-box affine fit with area/length inset; scale clamped to [0.6,1.75]',
    overlap:'copy source ink into both stroke bands near nonparallel interior segment crossings; original ownership retained',
    caveat:'No semantic stroke ground truth; connectivity can improve while stroke ownership gets worse. Not a production pass-rate estimate.',
    self_check:checks,results};
}
function show(progress=Number($('progress').value),updateFields=true) {
  const sample=source.samples[selected],candidate=candidates.get(sample.char),r=results[selected];
  for(const mode of ['baseline','aligned','overlap']) {
    const glyph=candidate?.[mode];let paths=svgPath(sample.outline,'#eee');
    if(glyph) {
      const position=progress*glyph.strokes.length;
      paths+=glyph.strokes.map((p,i)=>{
        if(progress>=1)return svgPath(p,colors[i%colors.length]);
        if(position>=i+1)return svgPath(p,'black');
        if(position<=i)return '';
        const id=`${mode}-reveal`;
        return `<defs><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="-124" width="1024" height="1024"><path d="${medianPath(glyph.medians[i])}" fill="none" stroke="white" stroke-width="${candidate.widths[mode][i]}" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="${1-(position-i)}"/></mask></defs>${svgPath(p,'black',`mask="url(#${id})"`)}`;
      }).join('');
      if(progress>=1)paths+=glyph.medians.map(s=>`<path d="${medianPath(s)}" fill="none" stroke="black" stroke-width="3"/>`).join('');
    }
    $(mode).innerHTML=`<g transform="translate(0 900) scale(1 -1)">${paths}</g>`;
  }
  if(updateFields) {
    $('metrics').textContent=JSON.stringify(r||{status:'not_run'},null,2);
    $('review').value=r?.review||'pending';$('reason').value=r?.reason||'';
  }
}
function stop() {playing=false;cancelAnimationFrame(frame);}
async function runAll() {
  const params=options();$('run').disabled=true;$('current').disabled=true;stop();
  const start=performance.now();results=[];candidates.clear();
  try {
    for(let i=0;i<source.samples.length;i++) {
      results.push(compare(source.samples[i],params));$('status').textContent=`${i+1}/${source.samples.length} · ${source.samples[i].char}`;
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    $('status').textContent=`完成 ${results.length} 字 · ${((performance.now()-start)/1000).toFixed(1)} 秒`;
    show();return snapshot();
  } finally {$('run').disabled=false;$('current').disabled=false;}
}
function error(e){$('status').textContent=e.message;console.error(e);}
$('run').onclick=()=>runAll().catch(error);
$('current').onclick=()=>{try{stop();results[selected]=compare(source.samples[selected],options());show();}catch(e){error(e);}};
$('chars').onchange=()=>{stop();selected=Number($('chars').value);show();};
$('progress').oninput=()=>{stop();show(Number($('progress').value),false);};
$('play').onclick=()=>{if(playing){stop();return;}playing=true;const duration=(source.samples[selected].count||1)*600,start=performance.now();function tick(now){if(!playing)return;const p=Math.min(1,(now-start)/duration);$('progress').value=p;show(p,false);if(p<1)frame=requestAnimationFrame(tick);else playing=false;}frame=requestAnimationFrame(tick);};
$('record').onclick=()=>{try{const r=results[selected];assert(r?.overlap,'当前字未生成对照');r.review=$('review').value;r.reason=$('reason').value;$('status').textContent='已记录，下载报告可保存';}catch(e){error(e);}};
$('save').onclick=()=>{try{assert(results.length===source.samples.length&&results.every(Boolean),'先完成全部对照');const blob=new Blob([JSON.stringify(snapshot(),null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='report-1024.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){error(e);}};
try {
  checks={baseline:selfCheck(),alignment:checkAlignment()};
  source=$('sampleData')?JSON.parse($('sampleData').textContent):await (await fetch('../technical-validation/samples.json')).json();
  $('chars').replaceChildren(...source.samples.map((s,i)=>new Option(`${s.char} · ${s.count} 笔`,String(i))));
  $('status').textContent=`加载 ${source.samples.length} 字；自检通过`;show();
  window.alignmentValidation={runAll,compare,snapshot,checks,alignMedians,restoreCrossings,get results(){return results;},get candidates(){return candidates;},source,select(i){stop();selected=i;$('chars').value=i;show();},show};
}catch(e){error(e);}
