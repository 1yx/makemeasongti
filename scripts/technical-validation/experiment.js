const $ = id => document.getElementById(id);
const COLORS = ['#c0392b','#2980b9','#16804a','#884ea0','#b56500','#006b70','#bd3e79'];
let source, results = [], selected = 0, manual = [], playing = false, frame = 0;
const raster = document.createElement('canvas');

function assert(ok, message) { if (!ok) throw new Error(message); }
function validMedians(medians, count) {
  return Array.isArray(medians) && medians.length === count && medians.every(s =>
    Array.isArray(s) && s.length >= 2 && s.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)));
}
function rasterize(paths, size) {
  raster.width = raster.height = size;
  const ctx = raster.getContext('2d', {willReadFrequently: true});
  ctx.setTransform(size/1024, 0, 0, -size/1024, 0, 900*size/1024);
  ctx.fillStyle = 'black';
  for (const path of paths) if (path) ctx.fill(new Path2D(path), 'evenodd');
  const rgba = ctx.getImageData(0, 0, size, size).data;
  return Uint8Array.from({length: size*size}, (_, i) => rgba[i*4+3] >= 128 ? 1 : 0);
}
function segmentDistanceSquared(x, y, a, b) {
  const dx = b[0]-a[0], dy = b[1]-a[1], length = dx*dx+dy*dy;
  const t = length ? Math.max(0, Math.min(1, ((x-a[0])*dx+(y-a[1])*dy)/length)) : 0;
  return (x-a[0]-t*dx)**2 + (y-a[1]-t*dy)**2;
}
function assign(mask, medians, size) {
  const labels = new Int16Array(mask.length).fill(-1), maxDistance = medians.map(() => 0);
  // ponytail: exhaustive nearest-segment search for samples; add spatial indexing only for measured full-run cost.
  for (let i=0; i<mask.length; i++) {
    if (!mask[i]) continue;
    const x = (i%size+.5)*1024/size, y = 900-(Math.floor(i/size)+.5)*1024/size;
    let best = Infinity, label = -1;
    medians.forEach((stroke, s) => {
      for (let j=1; j<stroke.length; j++) {
        const d = segmentDistanceSquared(x, y, stroke[j-1], stroke[j]);
        if (d < best) { best=d; label=s; }
      }
    });
    labels[i] = label;
    maxDistance[label] = Math.max(maxDistance[label], Math.sqrt(best));
  }
  return {labels, maxDistance};
}
function components(labels, size, count) {
  const visited = new Uint8Array(labels.length), queue = new Int32Array(labels.length);
  const areas = Array.from({length:count}, () => []);
  for (let i=0; i<labels.length; i++) {
    if (labels[i]<0 || visited[i]) continue;
    let head=0, tail=1; queue[0]=i; visited[i]=1;
    while (head<tail) {
      const p=queue[head++], x=p%size, y=Math.floor(p/size);
      for (const q of [x>0?p-1:-1, x+1<size?p+1:-1, y>0?p-size:-1, y+1<size?p+size:-1]) {
        if(q>=0 && !visited[q] && labels[q]===labels[i]) {visited[q]=1; queue[tail++]=q;}
      }
    }
    areas[labels[i]].push(tail);
  }
  return areas.map(a => a.sort((x,y)=>y-x));
}
function vectorize(labels, size, count) {
  const edges = Array.from({length:count}, () => new Map()), stride=size+1;
  function edge(label, x1,y1,x2,y2) {
    const map=edges[label], key=y1*stride+x1, target=y2*stride+x2;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(target);
  }
  for (let i=0;i<labels.length;i++) {
    const label=labels[i]; if(label<0) continue;
    const x=i%size,y=Math.floor(i/size);
    if(y===0 || labels[i-size]!==label) edge(label,x,y,x+1,y);
    if(x===size-1 || labels[i+1]!==label) edge(label,x+1,y,x+1,y+1);
    if(y===size-1 || labels[i+size]!==label) edge(label,x+1,y+1,x,y+1);
    if(x===0 || labels[i-1]!==label) edge(label,x,y+1,x,y);
  }
  function direction(a,b) { const d=b-a; return d===1?0:d===stride?1:d===-1?2:3; }
  return edges.map(map => {
    const loops=[];
    while(map.size) {
      const start=map.keys().next().value, loop=[start]; let previous=null,current=start;
      do {
        const options=map.get(current); assert(options?.length, 'Open pixel boundary');
        // At a diagonal touch, turn right to keep each pixel component separate.
        if(previous!==null && options.length>1) {
          const incoming=direction(previous,current), priority=[1,0,3,2];
          options.sort((a,b)=>priority.indexOf((direction(current,a)-incoming+4)%4)-priority.indexOf((direction(current,b)-incoming+4)%4));
        }
        const next=options.shift(); if(!options.length) map.delete(current);
        previous=current; current=next; if(current!==start) loop.push(current);
      } while(current!==start);
      const corners=loop.filter((p,i)=>direction(loop[(i+loop.length-1)%loop.length],p)!==direction(p,loop[(i+1)%loop.length]));
      const points=corners.map(p=>[p%stride*1024/size,900-Math.floor(p/stride)*1024/size]);
      loops.push(points.map((p,i)=>`${i?'L':'M'}${p[0]} ${p[1]}`).join('')+'Z');
    }
    // Pixel boundaries are deliberately unsmoothed to isolate segmentation from simplification errors.
    return loops.join('');
  });
}
function measure(paths, original, medians, size) {
  const union=rasterize(paths,size); let missing=0, overflow=0, ink=0;
  for(let i=0;i<union.length;i++) { ink+=original[i]; missing+=original[i]&&!union[i]?1:0; overflow+=union[i]&&!original[i]?1:0; }
  const strokes=paths.map((path,s)=>{
    const mask=rasterize([path],size), labels=Int16Array.from(mask,v=>v?s:-1);
    const areas=components(labels,size,paths.length)[s];
    const median=medians[s] || [];
    const outside=median.filter(([x,y])=>{
      const px=Math.floor(x*size/1024),py=Math.floor((900-y)*size/1024);
      return px<0 || py<0 || px>=size || py>=size || !mask[py*size+px];
    }).length;
    return {stroke:s+1, area_px:areas.reduce((a,b)=>a+b,0), components_4:areas.length,
      small_components:areas.filter(a=>a*(1024/size)**2<20).length,
      median_points_outside:outside, median_points:median.length};
  });
  return {ink_px:ink, missing_px:missing, overflow_px:overflow, missing_ratio:missing/(ink||1), overflow_ratio:overflow/(ink||1),
    empty_strokes:strokes.filter(s=>s.area_px===0).map(s=>s.stroke),
    fragmented_strokes:strokes.filter(s=>s.components_4>1).map(s=>s.stroke), strokes};
}
function experiment(sample,medians=sample.medians,override=null) {
  const size=1024;
  const started=performance.now(), base={char:sample.char,tier:sample.tier,tags:sample.tags,size,
    expected_count:sample.count, input_count:medians?.length??0, review:'pending',reason:'', source:medians===sample.medians?'upstream':'manual_input'};
  if(!medians) return {...base,status:'missing_medians',elapsed_ms:performance.now()-started};
  if(!validMedians(medians,sample.count)) return {...base,status:'count_or_input_mismatch',elapsed_ms:performance.now()-started};
  const original=rasterize([sample.outline],size);
  assert(original.some(Boolean),'Empty source glyph');
  const {labels,maxDistance}=assign(original,medians,size);
  const paths=override??vectorize(labels,size,medians.length);
  assert(Array.isArray(paths) && paths.length===sample.count && paths.every(p=>typeof p==='string'), 'Expected one SVG path string per stroke');
  const metrics=measure(paths,original,medians,size);
  const flags=[];
  if(metrics.empty_strokes.length) flags.push('empty_strokes');
  if(metrics.fragmented_strokes.length) flags.push('fragmented_strokes');
  if(metrics.missing_px || metrics.overflow_px) flags.push('composite_difference');
  if(metrics.strokes.some(s=>s.median_points_outside)) flags.push('median_points_outside');
  return {...base,status:flags.length?'needs_review':'machine_pass', flags,metrics,
    reveal_widths:maxDistance.map(d=>2*d+2*1024/size),geometry_method:override?'edited_svg':'nearest_segment_pixel_contours',
    elapsed_ms:performance.now()-started,glyph:{char:sample.char,strokes:paths,medians}};
}
function selfCheck() {
  assert(segmentDistanceSquared(1,1,[0,0],[2,0])===1,'Segment distance');
  assert(segmentDistanceSquared(1,1,[0,0],[0,0])===2,'Zero-length segment');
  assert(!validMedians([[[0,0],[NaN,1]]],1),'Reject non-finite points');
  const size=8,labels=new Int16Array(64).fill(-1);
  // A ring with a hole, a diagonal separate pixel, a second label, and an empty label.
  for(let y=1;y<5;y++) for(let x=1;x<5;x++) if(x===1||x===4||y===1||y===4) labels[y*size+x]=0;
  labels[5*size+5]=0;labels[6*size+1]=1;
  const paths=vectorize(labels,size,3), mask=Uint8Array.from(labels,v=>v>=0?1:0);
  assert(paths[2]==='', 'Preserve empty stroke');
  const m=measure(paths,mask,[[],[],[]],size);
  assert(m.missing_px===0 && m.overflow_px===0,'Contour roundtrip preserves hole and diagonal');
  assert(m.strokes[0].components_4===2 && m.empty_strokes[0]===3,'Fragment and empty detection');
  const bad=measure([paths[1]],mask,[[]],size);
  assert(bad.missing_px>0,'Missing detector');
  const extra=measure(['M0 900L1024 900L1024 -124L0 -124Z'],mask,[[]],size);
  assert(extra.overflow_px>0,'Overflow detector');
  const split=assign(Uint8Array.from([1,1,1,1]),[[[0,644],[0,-124]],[[1024,644],[1024,-124]]],2);
  assert(split.labels[0]===0&&split.labels[1]===1,'Nearest stroke assignment');
  return 'passed';
}
function svgPath(path,color,extra='') { return `<path d="${path}" fill="${color}" fill-rule="evenodd" ${extra}/>`; }
function medianPath(points) { return points.map((p,i)=>`${i?'L':'M'}${p[0]} ${p[1]}`).join(''); }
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
  window.validation={runAll,snapshot,selfCheck,experiment,rasterize,measure,source,get results(){return results;},select(i){selected=i;$('chars').value=i;show();},animate};
} catch(e) { errorMessage(e); }
