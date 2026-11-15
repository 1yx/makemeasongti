import {measure,rasterize} from '../technical-validation/geometry.js';
const data=JSON.parse(document.getElementById('samples').textContent),colors=['#c0392b','#2980b9','#16804a','#884ea0','#b56500'];
const join=paths=>paths.map(p=>p.replace(/ Z$/,'')).join(' ')+' Z';
const table=document.getElementById('results');
const report={size:1024,source_sha256:data.source_sha256,review:'pending',results:[]};
function stats(paths,medians,reference,detailed=true){
 const original=rasterize([reference],1024);
 let m;
 if(detailed)m=measure(paths,original,medians,1024);
 else {const union=rasterize(paths,1024);let ink=0,missing=0,overflow=0;for(let i=0;i<union.length;i++){ink+=original[i];missing+=original[i]&&!union[i]?1:0;overflow+=union[i]&&!original[i]?1:0;}m={ink_px:ink,missing_px:missing,overflow_px:overflow};}
 m.iou=(m.ink_px-m.missing_px)/(m.ink_px+m.overflow_px||1);
 return m;
}
function drawing(target,paths,medians=[],progress=1,maskId='reveal'){
 let body=`<path d="${join(target.contours)}" fill="#e5e5e5"/>`;
 for(let i=0;i<paths.length;i++){
  if(progress<1&&progress*5<=i)continue;
  const m=medians[i],active=progress<1&&progress*5<i+1&&m;
  if(active)body+=`<defs><mask id="${maskId}" maskUnits="userSpaceOnUse" x="0" y="-124" width="1024" height="1024"><polyline points="${m.map(p=>p.join(',')).join(' ')}" fill="none" stroke="white" stroke-width="280" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="${1-(progress*5-i)}"/></mask></defs>`;
  body+=`<path d="${paths[i]}" fill="${colors[i]}" ${active?`mask="url(#${maskId})"`:''}/>`;
  if(document.getElementById('medians').checked&&m)body+=`<polyline points="${m.map(p=>p.join(',')).join(' ')}" fill="none" stroke="black" stroke-width="3"/><circle cx="${m[0][0]}" cy="${m[0][1]}" r="8" fill="#00b840"/>`;
 }
 return `<g transform="translate(0 900) scale(1 -1)">${body}</g>`;
}
const cards=[];
for(const row of data.results){
 const target=data.targets.find(t=>t.char===row.char),out={char:row.char,font:row.font,status:row.status,flags:row.flags,error:row.error||null,anchor_distances:row.anchor_distances||null,body_match_distance:row.body_match_distance};report.results.push(out);
 if(row.outline){
  out.direct=stats(row.direct.strokes,row.direct.medians,row.outline,false);
  if(row.strokes){
   out.native=stats(row.strokes,row.medians,row.outline);
   const remaining=target.contours.filter((_,i)=>!row.contour_indices.includes(i));
   out.full_composite=stats([join(remaining),...row.strokes],[[],...row.medians],join(target.contours),false);
   out.native_flags=[];
   if(out.native.empty_strokes.length)out.native_flags.push('empty_strokes');
   if(out.native.fragmented_strokes.length)out.native_flags.push('fragmented_strokes');
   if(out.native.missing_px>2||out.native.overflow_px>2)out.native_flags.push('composite_difference');
   if(out.native.strokes.some(s=>s.median_points_outside))out.native_flags.push('median_points_outside');
   if(out.native_flags.length)out.status='needs_review';
  }
 }
 const card=document.createElement('section');card.innerHTML=`<h2>${row.char} · ${out.status}</h2><p>${row.font} ${row.error||''}</p><div class="views"><div><h3>直接缩放搬用五笔</h3><svg viewBox="0 0 1024 1024"></svg><p>${out.direct?`IoU ${(out.direct.iou*100).toFixed(2)}% · 缺失 ${out.direct.missing_px} / 溢出 ${out.direct.overflow_px}`:'部件与左侧相连，未建立独立部件参考轮廓'}</p></div><div><h3>迁移桥关系，重拆目标原生轮廓</h3><svg viewBox="0 0 1024 1024"></svg><p>${out.native?`5 笔 · IoU ${(out.native.iou*100).toFixed(4)}% · 缺失 ${out.native.missing_px} / 溢出 ${out.native.overflow_px} · ${out.native_flags.join('、')||'几何检查通过'}`:'需先拆开相连的左右部件'}</p><button ${row.strokes?'':'disabled'}>播放这五笔</button></div></div>`;
 table.append(card);const svgs=card.querySelectorAll('svg');let frame=0;
 const render=(progress=1)=>{const id='reveal-'+row.char.codePointAt(0);svgs[0].innerHTML=drawing(target,row.direct?.strokes||[],row.direct?.medians||[],progress,id+'-direct');svgs[1].innerHTML=drawing(target,row.strokes||[],row.medians||[],progress,id+'-native');};
 card.querySelector('button').onclick=()=>{cancelAnimationFrame(frame);const start=performance.now();const tick=now=>{const progress=Math.min(1,(now-start)/3000);render(progress);if(progress<1)frame=requestAnimationFrame(tick);};frame=requestAnimationFrame(tick);};
 cards.push(render);render();
}
report.summary={total:report.results.length,five_stroke_candidates:report.results.filter(r=>r.native).length,geometry_clean:report.results.filter(r=>r.native&&!r.native_flags.length).length,automatic_candidates:report.results.filter(r=>r.status==='candidate').length,needs_review:report.results.filter(r=>r.status!=='candidate').map(r=>r.char)};
document.getElementById('summary').textContent=`31 字（含“珌”对照）；29 个五笔候选，28 个满足本轮自动检查；需处理：${report.summary.needs_review.join('、')}。新目标均未人工验收。`;
document.getElementById('medians').onchange=()=>cards.forEach(render=>render());
window.radicalTransfer={report,data};
