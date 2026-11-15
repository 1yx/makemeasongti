import { assert, validMedians, rasterize, assign, measure, experiment, selfCheck, svgPath, medianPath } from '../technical-validation/geometry.js';
import { alignMedians, restoreCrossings } from '../alignment-validation/alignment.js';
import { restoreStrokeCaps, checkCaps, capHoles } from './caps.js';

const capEl=id=>document.getElementById(id),capColors=['#c0392b','#2980b9','#16804a','#884ea0','#b56500','#006b70','#bd3e79'];
let capData,capResults=[],capSelected=0,capFrame=0,capPlaying=false,capCheck;
const capCandidates=new Map();
function capCase(sample,depth=30){
  const original=rasterize([sample.outline],1024);let glyph=sample.input_glyph;
  if(!glyph){const medians=alignMedians(original,sample.medians).medians,labels=assign(original,medians,1024).labels;glyph={char:sample.char,medians,strokes:restoreCrossings(original,labels,medians).paths};}
  assert(validMedians(glyph.medians,sample.count)&&glyph.strokes.length===sample.count,'Invalid input glyph');
  const before=measure(glyph.strokes,original,glyph.medians,1024),fixed=restoreStrokeCaps(original,glyph.strokes,glyph.medians,{depth});
  const after=measure(fixed.paths,original,glyph.medians,1024),twice=restoreStrokeCaps(original,fixed.paths,glyph.medians,{depth});
  const holesBefore=glyph.strokes.map(capHoles),holesAfter=fixed.paths.map(capHoles);
  assert(holesAfter.every((n,i)=>n<=holesBefore[i]),'Cap restoration created a new hole');
  const idempotent=twice.added_px_per_stroke.every(n=>n===0)&&JSON.stringify(twice.paths)===JSON.stringify(fixed.paths);
  assert(idempotent,'Repeated restoration changed the result');
  assert(after.missing_px===before.missing_px&&after.overflow_px===before.overflow_px,'Caps changed the full glyph');
  const added=fixed.paths.map((p,s)=>{const a=rasterize([p],1024),b=rasterize([glyph.strokes[s]],1024);return a.reduce((n,v,i)=>n+(v&&!b[i]?1:0),0);});
  capCandidates.set(sample.char,{before:glyph,after:{...glyph,strokes:fixed.paths},caps:fixed.caps});
  return {char:sample.char,size:1024,input:sample.input_glyph?'user_drawn':'aligned_and_crossing_recovered',input_sha256:sample.input_sha256,
    parameters:fixed.parameters,before,after,holes_before:holesBefore,holes_after:holesAfter,caps:fixed.caps,added_px_per_stroke:added,idempotent,review:'pending',elapsed_ms:fixed.elapsed_ms};
}
function capSnapshot(){return {size:1024,font_sha256:capData.font_sha256,self_check:capCheck,caveat:'Boundary/tangent cap heuristic inspired by makemeahanzi PR32; no stroke-shape ground truth. Curves are clipped to pre-existing ink under other labels, then re-vectorized on the pixel grid.',results:capResults};}
function capShow(){
  const sample=capData.samples[capSelected],c=capCandidates.get(sample.char),s=Number(capEl('stroke').value),progress=Number(capEl('progress').value);
  for(const mode of ['before','after']){let body=svgPath(sample.outline,'#eee');const g=c?.[mode];
    if(g)body+=g.strokes.map((p,i)=>{if(s>=0&&i!==s)return '';if(progress>=1)return svgPath(p,capColors[i%capColors.length]);
      const pos=progress*g.strokes.length;if(pos>=i+1)return svgPath(p,'black');if(pos<=i)return '';
      const id=`${mode}-cap-reveal`;return `<defs><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="-124" width="1024" height="1024"><path d="${medianPath(g.medians[i])}" fill="none" stroke="white" stroke-width="220" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="${1-(pos-i)}"/></mask></defs>${svgPath(p,'black',`mask="url(#${id})"`)}`;
    }).join('');capEl(mode).innerHTML=`<g transform="translate(0 900) scale(1 -1)">${body}</g>`;
  }
  let delta=svgPath(sample.outline,'#eee');
  if(c)delta+=c.after.strokes.map((p,i)=>{if(s>=0&&i!==s)return '';return `<defs><mask id="delta-${i}" maskUnits="userSpaceOnUse" x="0" y="-124" width="1024" height="1024"><rect x="0" y="-124" width="1024" height="1024" fill="white"/>${svgPath(c.before.strokes[i],'black')}</mask></defs>${svgPath(p,'red',`mask="url(#delta-${i})"`)}`;}).join('');
  capEl('difference').innerHTML=`<g transform="translate(0 900) scale(1 -1)">${delta}</g>`;
  capEl('metrics').textContent=JSON.stringify(capResults[capSelected]||{status:'not_run'},null,2);
}
function capSelect(i){capPlaying=false;cancelAnimationFrame(capFrame);capSelected=i;capEl('chars').value=i;capEl('stroke').replaceChildren(new Option('全部','-1'),...Array.from({length:capData.samples[i].count},(_,i)=>new Option(`第 ${i+1} 笔`,String(i))));capShow();}
async function capRun(){const depth=Number(capEl('depth').value);assert(depth>0&&depth<=80,'端帽深度范围 1～80');capEl('run').disabled=true;capResults=[];try{for(const s of capData.samples){capEl('status').textContent=`处理 ${s.char}`;await new Promise(r=>setTimeout(r,0));capResults.push(capCase(s,depth));}capEl('status').textContent=`完成 ${capResults.length} 字；待人工审阅`;capSelect(capSelected);return capSnapshot();}finally{capEl('run').disabled=false;}}
capEl('run').onclick=()=>capRun().catch(e=>{capEl('status').textContent=e.message;console.error(e);});capEl('chars').onchange=()=>capSelect(Number(capEl('chars').value));capEl('stroke').onchange=capShow;capEl('progress').oninput=()=>{capPlaying=false;cancelAnimationFrame(capFrame);capShow();};
capEl('play').onclick=()=>{capPlaying=!capPlaying;if(!capPlaying){cancelAnimationFrame(capFrame);return;}const start=performance.now(),duration=capData.samples[capSelected].count*600;function tick(now){if(!capPlaying)return;capEl('progress').value=Math.min(1,(now-start)/duration);capShow();if(now-start<duration)capFrame=requestAnimationFrame(tick);else capPlaying=false;}capFrame=requestAnimationFrame(tick);};
function capDownload(value,name){const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
capEl('save').onclick=()=>capDownload(capSnapshot(),'cap-report.json');
capEl('download').onclick=()=>{const sample=capData.samples[capSelected],g=capCandidates.get(sample.char)?.after;if(g)capDownload(g,`${sample.char}.json`);else capEl('status').textContent='请先运行小样本';};
try{capCheck={geometry:selfCheck(),caps:checkCaps()};capData=capEl('sampleData')?JSON.parse(capEl('sampleData').textContent):await(await fetch('samples.json')).json();capEl('chars').replaceChildren(...capData.samples.map((s,i)=>new Option(s.char,String(i))));capSelect(0);capEl('status').textContent=`自检通过，${capData.samples.length} 字待运行`;window.capValidation={run:capRun,snapshot:capSnapshot,checkCaps,restoreStrokeCaps,candidates:capCandidates,select:capSelect,get results(){return capResults;}};}catch(e){capEl('status').textContent=e.message;console.error(e);}
