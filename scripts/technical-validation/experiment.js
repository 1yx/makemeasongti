import { assert, validMedians, rasterize, measure, experiment, selfCheck, svgPath, medianPath } from './geometry.js';
const $ = id => document.getElementById(id);
const COLORS = ['#c0392b','#2980b9','#16804a','#884ea0','#b56500','#006b70','#bd3e79'];
let source, results = [], selected = 0, manual = [], playing = false, frame = 0;
function show() {
  playing=false; cancelAnimationFrame(frame); $('timeline').value=0;
  const sample=source.samples[selected], result=results[selected];
  const glyph=result?.glyph;
  $('regions').innerHTML=`<g transform="translate(0 900) scale(1 -1)">${svgPath(sample.outline,'#eee')}${glyph?glyph.strokes.map((p,i)=>svgPath(p,COLORS[i%COLORS.length])).join(''):''}${glyph?glyph.medians.map(p=>`<path d="${medianPath(p)}" fill="none" stroke="black" stroke-width="4"/>`).join(''):''}</g>`;
  $('paths').value=glyph?JSON.stringify(glyph.strokes):'';
  $('metrics').textContent=JSON.stringify(result?{...result,glyph:undefined,reveal_widths:undefined}: {status:'not_run'},null,2);
  $('review').value=result?.review||'pending';$('reason').value=result?.reason||'';
  manual=structuredClone(glyph?.medians||sample.medians||[]);drawManual();animate(0);
}
function animate(progress) {
  const sample=source.samples[selected],r=results[selected],g=r?.glyph;
  let content=svgPath(sample.outline,'#ddd');
  if(g) {
    const position=progress*g.strokes.length;
    content+=g.strokes.map((p,i)=>{
      if(position>=i+1) return svgPath(p,'black');
      if(position<=i) return '';
      const fraction=position-i,width=r.reveal_widths[i];
      return `<defs><mask id="reveal" maskUnits="userSpaceOnUse" x="0" y="-124" width="1024" height="1024"><path d="${medianPath(g.medians[i])}" fill="none" stroke="white" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="${1-fraction}"/></mask></defs>${svgPath(p,'black','mask="url(#reveal)"')}`;
    }).join('');
  }
  $('animation').innerHTML=`<g transform="translate(0 900) scale(1 -1)">${content}</g>`;
}
function drawManual() {
  const ctx=$('draw').getContext('2d'); ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0,0,1024,1024);
  ctx.setTransform(1,0,0,-1,0,900);ctx.fillStyle='#ddd';ctx.fill(new Path2D(source.samples[selected].outline),'evenodd');
  manual.forEach((points,i)=>{if(!points.length)return;ctx.strokeStyle=COLORS[i%COLORS.length];ctx.lineWidth=8;ctx.stroke(new Path2D(medianPath(points)));});
}
function snapshot() {
  return {seed:source.seed,font_sha256:source.font_sha256,sample_method:source.sample_method,
    self_check:selfCheck(),coordinate_system:source.coordinate_system,
    caveat:'Exploratory unsmoothed pixel contours, no font registration; machine_pass is not a visual or stroke-order verdict. Composite equality is expected from pixel partition and does not validate stroke ownership.',
    results};
}
function errorMessage(error) { $('status').textContent=error.message; console.error(error); }
async function runAll() {
  $('run').disabled=true; const started=performance.now();
  try {
    results=[];
    for(let i=0;i<source.samples.length;i++) {
      results.push(experiment(source.samples[i]));
      $('status').textContent=`${i+1}/${source.samples.length} · ${source.samples[i].char}`;
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    $('status').textContent=`完成 ${results.length} 字 · ${((performance.now()-started)/1000).toFixed(1)} 秒 · 等待人工审阅`;
    show();return snapshot();
  } finally { $('run').disabled=false; }
}
$('chars').onchange=()=>{selected=Number($('chars').value);show();};
$('run').onclick=()=>runAll().catch(errorMessage);
$('current').onclick=()=>{try{results[selected]=experiment(source.samples[selected]);show();}catch(e){errorMessage(e);}};
$('save').onclick=()=>{try{assert(results.length===source.samples.length && results.every(Boolean),'先运行全部样本');downloadJSON(snapshot(),'report.json');$('status').textContent='报告已下载';}catch(e){errorMessage(e);}};
$('timeline').oninput=()=>{playing=false;cancelAnimationFrame(frame);animate(Number($('timeline').value));};
$('play').onclick=()=>{
  playing=!playing;if(!playing){cancelAnimationFrame(frame);return;}
  const duration=(results[selected]?.glyph?.strokes.length||1)*600,start=performance.now();
  function tick(now){if(!playing)return;const p=Math.min(1,(now-start)/duration);$('timeline').value=p;animate(p);if(p<1)frame=requestAnimationFrame(tick);else playing=false;}
  frame=requestAnimationFrame(tick);
};
let drawing=false;
function pointerPoint(e){const b=$('draw').getBoundingClientRect();return [(e.clientX-b.left)*1024/b.width,900-(e.clientY-b.top)*1024/b.height];}
$('draw').onpointerdown=e=>{e.preventDefault();$('draw').setPointerCapture(e.pointerId);drawing=true;manual.push([pointerPoint(e)]);drawManual();};
$('draw').onpointermove=e=>{if(drawing){manual.at(-1).push(pointerPoint(e));drawManual();}};
$('draw').onpointerup=e=>{if(drawing){manual.at(-1).push(pointerPoint(e));drawing=false;drawManual();}};
$('draw').onpointercancel=()=>{if(drawing){manual.pop();drawing=false;drawManual();}};
$('undo').onclick=()=>{manual.pop();drawManual();};$('clear').onclick=()=>{manual=[];drawManual();};
$('use').onclick=()=>{try{assert(validMedians(manual,source.samples[selected].count),'轨迹笔数或坐标不符合要求');results[selected]=experiment(source.samples[selected],structuredClone(manual));show();}catch(e){errorMessage(e);}};
$('import').onchange=async e=>{try{
  const file=e.target.files[0];if(!file)return;
  assert(file.size<=2*1024*1024,'文件过大');
  const data=JSON.parse(await file.text()),sample=source.samples[selected];
  assert(data.char===sample.char,'导入字符必须与当前选择一致');
  results[selected]=experiment(sample,data.medians,data.strokes??null);show();
}catch(e){errorMessage(e);}};
$('apply').onclick=()=>{try{const previous=results[selected];assert(previous?.glyph,'先生成笔画');results[selected]=experiment(source.samples[selected],previous.glyph.medians,JSON.parse($('paths').value));show();}catch(e){errorMessage(e);}};
$('reviewSave').onclick=()=>{try{assert(results[selected]?.glyph,'当前字没有完整候选');results[selected].review=$('review').value;results[selected].reason=$('reason').value;$('status').textContent='审阅已记录；点击保存报告写入文件';}catch(e){errorMessage(e);}};
function downloadJSON(value,name) {
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('download').onclick=()=>{try{const glyph=results[selected]?.glyph;assert(glyph,'当前字没有完整候选');downloadJSON(glyph,`${glyph.char}.json`);}catch(e){errorMessage(e);}};
try {
  selfCheck();
  if ($('sampleData')) source=JSON.parse($('sampleData').textContent);
  else {const response=await fetch('samples.json');assert(response.ok,'运行 validate.py 生成 samples.json');source=await response.json();}
  $('chars').replaceChildren(...source.samples.map((s,i)=>new Option(`${s.char} · ${s.count} 笔 · ${s.tags.join(',')}`,String(i))));
  $('status').textContent=`已加载 ${source.samples.length} 字；自检通过`;show();
  window.validation={runAll,snapshot,selfCheck,experiment,rasterize,measure,source,get results(){return results;},select(i){selected=i;$('chars').value=i;show();},animate,
    draft(){return {medians:structuredClone(manual),strokesText:$('paths').value};},
    restoreDraft(d){manual=structuredClone(d.medians);$('paths').value=d.strokesText;drawManual();}};
} catch(e) { errorMessage(e); }
