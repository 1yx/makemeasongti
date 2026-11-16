import {measure,rasterize} from '/geometry.js';
import {canApprove} from '/review-policy.mjs';
const initialParams=new URLSearchParams(location.search),batch=initialParams.get('batch')||'';
const $=id=>document.getElementById(id),colors=['#c0392b','#2980b9','#16804a','#884ea0','#b56500','#006b70','#bd3e79'];
const labels={stale:'需要重新生成',candidate_outdated:'来源或算法版本已变化',failed:'生成失败',generation_failed:'生成过程失败',not_generated:'尚未生成',awaiting_geometry:'待检查',machine_pass:'自动检查通过',needs_review:'需要修复',pending:'待人工审查',reviewed_pass:'人工验收通过',automatic_pass:'自动验收通过',skipped:'已跳过',stroke_count_mismatch:'笔数不符',median_failed:'中线生成失败',extraction_error:'拆笔报告错误',uncertain_stroke_correspondence:'笔画对应不确定',skeleton_layout_failed:'骨架定位暂不支持',component_contour_not_isolated:'部件与其他轮廓相连',large_anchor_displacement:'交叉位置偏移较大',composite_difference:'合成差异',empty_strokes:'空笔画',fragmented_strokes:'碎片笔画',median_points_outside:'中线采样点偏离'};
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
let char=null,current=null,offset=0,total=0,busy=false,frame=0,played=false,pageChars=[],pageAccepted=new Set(),pendingRepair=null;
let differenceCache=null,drawingProgress=1;
async function request(url,data){const r=await fetch(url,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{}),v=await r.json();if(!r.ok)throw Error(v.error||'操作失败');return v;}
function approvalReason(){
 const c=current?.candidate;
 if(busy)return '正在处理，请稍候。';
 if(!c)return '请先生成候选。';
 if(c.status==='stale')return '候选来源或算法已变化，请重新生成并检查。';
 if(!canApprove(c))return '自动检查未通过：'+(c.reasons.map(r=>labels[r]||r).join('、')||labels[c.status]||c.status)+'。';
 if(!played)return '请先播放完整笔顺。';
 if(!$('confirmed').checked)return '请勾选播放确认，或按 Enter 验收通过。';
 return '';
}
function controls(){document.querySelectorAll('button').forEach(b=>b.disabled=busy);$('prev').disabled=busy||offset===0;$('next').disabled=busy||offset+20>=total;$('generate').disabled=busy||!char;$('page-batch').disabled=busy||!pageChars.length;$('play').disabled=busy||(!current?.candidate?.glyph.medians.length||!current.candidate.glyph.medians.every(Boolean));$('approve').disabled=busy||!$('confirmed').checked||!canApprove(current?.candidate);$('download').disabled=busy||!['reviewed_pass','automatic_pass'].includes(current?.review);const c=current?.candidate;$('auto-repair').disabled=busy||!c?.geometry||['stale','failed'].includes(c.status)||c.raw?.length!==current.entry.count||!(c.geometry.missing_px||c.geometry.overflow_px)||!c.bridges.length;$('approval-hint').textContent=approvalReason();$('approve').title=approvalReason();}
async function task(fn){if(busy)return;busy=true;cancelAnimationFrame(frame);controls();try{await fn();}catch(e){$('message').textContent=e.message;}finally{busy=false;controls();if(pendingRepair){const saved=pendingRepair;pendingRepair=null;if(saved.char===char)syncRepair(saved);}}}
async function list(){const params=new URLSearchParams({q:$('q').value,component:$('component').value,status:$('filter').value,offset});if(batch)params.set('batch',batch);const data=await request('/api/catalog?'+params);total=data.total;pageChars=data.rows.map(r=>r.char);pageAccepted=new Set(data.rows.filter(r=>r.accepted).map(r=>r.char));$('total').textContent=`${batch==='bi31'?'必部件回归 31 字':'GSC '+data.gsc_count+' 字'} · 当前筛选 ${total} 字`;$('list').replaceChildren(...data.rows.map(row=>{const b=document.createElement('button');b.textContent=`${row.char} · ${row.count} 笔 · ${row.accepted?(labels[row.review]||row.review):(labels[row.status]||row.status)}${!row.accepted&&row.review!=='pending'?' · '+(labels[row.review]||row.review):''}`;b.setAttribute('aria-current',row.char===char);b.onclick=()=>task(()=>load(row.char));return b;}));controls();return data.rows;}
function differenceOverlay(c){
 if(differenceCache?.candidate!==c){
  const original=rasterize([c.path],1024),union=rasterize(c.glyph.strokes,1024),exact=document.createElement('canvas'),enlarged=document.createElement('canvas');
  exact.width=exact.height=enlarged.width=enlarged.height=1024;
  const a=exact.getContext('2d'),b=enlarged.getContext('2d');let missing=0,overflow=0;
  for(let i=0;i<original.length;i++)if(original[i]!==union[i]){const color=original[i]?'#ff0080':'#00aaff',x=i%1024,y=Math.floor(i/1024);if(original[i])missing++;else overflow++;a.fillStyle=b.fillStyle=color;a.fillRect(x,y,1,1);b.fillRect(x-2,y-2,5,5);}
  differenceCache={candidate:c,exact:exact.toDataURL(),enlarged:enlarged.toDataURL(),missing,overflow};
 }
 const d=differenceCache;return `<image data-difference data-missing="${d.missing}" data-overflow="${d.overflow}" href="${$('enlarge-difference').checked?d.enlarged:d.exact}" width="1024" height="1024" pointer-events="none"/>`;
}
function draw(progress=1){drawingProgress=progress;const c=current?.candidate;if(!c){$('drawing').innerHTML='';return;}let body=`<path fill="#eee" d="${esc(c.path)}"/>`;
 // 走廊宽度随笔画长度自适应：短笔画的固定宽走廊（280）首轮笔帽即盖满全笔，
 // 运笔方向完全不可见；宽度取笔画长度的 90%（下限 90、上限 280）保证逐步揭示。
 const corridor=m=>{if(!m||m.length<2)return 280;let length=0;for(let i=1;i<m.length;i++)length+=Math.hypot(m[i][0]-m[i-1][0],m[i][1]-m[i-1][1]);return Math.max(90,Math.min(280,length*0.9));};
 for(let i=0;i<c.glyph.strokes.length;i++){if(progress<1&&progress*c.glyph.strokes.length<=i)continue;const m=c.glyph.medians[i],p=progress*c.glyph.strokes.length-i,partial=progress<1&&p<1&&m;
  if(partial)body+=`<defs><mask id="reveal" maskUnits="userSpaceOnUse" x="0" y="-124" width="1024" height="1024"><polyline points="${m.map(p=>p.join(',')).join(' ')}" fill="none" stroke="white" stroke-width="${corridor(m)}" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="${1-p}"/></mask></defs>`;
  body+=`<path d="${esc(c.glyph.strokes[i])}" fill="${colors[i%colors.length]}" ${partial?'mask="url(#reveal)"':''}/>`;
 }$('drawing').innerHTML=`<g transform="translate(0 900) scale(1 -1)">${body}</g>`+(progress===1&&$('show-difference').checked?differenceOverlay(c):'');
}
$('show-difference').onchange=$('enlarge-difference').onchange=()=>draw(drawingProgress);
function render(){const e=current.entry,c=current.candidate;$('reason').value=current.review==='automatic_pass'?'':current.reason||'';$('title').textContent=`${char} · ${e.count} 笔 · ${e.tier?'GSC '+e.tier+' 级':'扩展回归字'}`;$('repair').hidden=!c?.path;$('repair-panel').hidden=!c?.path;$('repair-title').textContent='修桥 · '+char;const repair=$('repair-frame');if(c?.path&&repair.dataset.char!==char){repair.dataset.char=char;repair.dataset.readyChar='';repair.src='http://localhost:4402/?char='+encodeURIComponent(char)+'&embedded=1';}
 $('state').textContent=`${canApprove(c)&&c.reasons.length?'待人工确认':labels[c?.status||'not_generated']} · ${labels[current.review]||current.review}${c?.reasons.length?'：'+c.reasons.map(r=>labels[r]||r).join('、'):''}`;
 $('sequence').replaceChildren(...e.sequence.map(([feature,source,index],i)=>{const li=document.createElement('li');li.textContent=`${feature} · 来源 ${source} 第 ${index+1} 笔`;return li;}));
 const lines=[],walk=(ch,indent='',chain=[])=>{if(chain.includes(ch))return;const g=current.models[ch]?.glyph;if(!g)return;lines.push(indent+ch+' · '+g.type+(g.operator?' '+g.operator:''));for(const child of g.operandList||g.source&&[g.source]||[])walk(child,indent+'  ',[...chain,ch]);};walk(char);$('tree').textContent=lines.join('\n')+'\n\n字库 SHA-256：'+(c?.source.catalog.sha256||'见目录快照')+'\n地区回退：'+Object.keys(current.fallbacks).join('、')+(c?.reference?.role==='correspondence'?'\n笔画对应参考：makemeahanzi medians\n参考 SHA-256：'+c.reference.sha256:'');
 const m=c?.geometry;$('metrics').textContent=m?`合成缺失 ${m.missing_px} / 溢出 ${m.overflow_px} 像素；空笔画 ${m.empty_strokes.length}，碎片笔画 ${m.fragmented_strokes.length}。\n本轮试运行按缺失、溢出各不超过 2 像素筛查，仍需逐笔播放验收。`:c?'尚未完成几何检查':'';
 if(c){$('metrics').textContent=`实际生成 ${c.glyph.strokes.length} / 预期 ${e.count} 笔。\n`+$('metrics').textContent;if(Number.isInteger(c.reference?.attempts))$('metrics').textContent+=`\n中线辅助记录：已搜索 ${c.reference.attempts} 个补桥／删桥方案；${c.reference.resolved===false?'未找到可靠方案，原切分已保留。':'笔数一致不代表逐笔形状正确。'}`;}
 draw();controls();
}
async function check(candidate){
 if(candidate.status==='failed')return candidate;
 $('message').textContent=char+'：正在检查轮廓与中线…';
 const original=rasterize([candidate.path],1024),medians=candidate.glyph.medians.map(m=>m||[]),metrics=measure(candidate.glyph.strokes,original,medians,1024);
 const checked=await request('/api/check',{char:candidate.char,revision:candidate.revision,metrics});
 if((metrics.missing_px>2||metrics.overflow_px>2)&&candidate.raw?.length===candidate.expected_count&&candidate.bridges.length){
  const restored=measure(candidate.order.map(i=>candidate.raw[i]),original,medians,1024);
  const improved=restored.missing_px<=metrics.missing_px&&restored.overflow_px<=metrics.overflow_px&&restored.missing_px+restored.overflow_px<metrics.missing_px+metrics.overflow_px;
  if(improved&&restored.missing_px<=2&&restored.overflow_px<=2&&!restored.empty_strokes.length&&!restored.fragmented_strokes.length&&restored.strokes.every(s=>!s.median_points_outside)){
   $('message').textContent=char+'：正在恢复原生切口并复查…';
   return request('/api/repair',{char:candidate.char,revision:candidate.revision,metrics:restored});
  }
 }
 return checked;
}
async function load(next){char=next;played=false;$('confirmed').checked=false;$('confirmed').disabled=true;current=await request('/api/character?char='+encodeURIComponent(char));if(current.candidate&&!['failed','stale'].includes(current.candidate.status)&&!current.candidate.geometry)current.candidate=await check(current.candidate);render();await list();$('message').textContent='已加载 '+char;const url=new URL(location.href);url.searchParams.set('char',char);for(const [key,id] of [['q','q'],['component','component'],['status','filter']]){if($(id).value)url.searchParams.set(key,$(id).value);else url.searchParams.delete(key);}history.replaceState(null,'',url);}
async function generate(next,refreshRepair=true){char=next;$('message').textContent=char+'：正在自动拆笔…';const c=await request('/api/generate',{char,force:!refreshRepair});if(!c.accepted)await check(c);if(refreshRepair)$('repair-frame').dataset.char='';await load(char);return current.candidate;}
async function review(decision){if(!current?.candidate)throw Error('请先生成候选');await request('/api/review',{char,revision:current.candidate.revision,decision,confirmed:played&&$('confirmed').checked,reason:$('reason').value.trim()||(decision==='needs_review'?'人工审查需修复':'')});await load(char);$('message').textContent=labels[decision];}
$('search').onsubmit=e=>{e.preventDefault();offset=0;task(list);};$('prev').onclick=()=>task(async()=>{offset=Math.max(0,offset-20);await list();});$('next').onclick=()=>task(async()=>{offset+=20;await list();});$('generate').onclick=()=>task(()=>generate(char));
async function generateMany(chars,label){let failures=0;for(const [i,ch] of chars.entries()){try{const result=await generate(ch);if(result.status==='failed')failures++;}catch(e){failures++;$('message').textContent=ch+'：'+e.message;}$('message').textContent=`${label}：已处理 ${i+1} / ${chars.length} 字`;}await list();$('message').textContent=`${label}已处理 ${chars.length} 字，生成失败 ${failures} 字；合格结果已落盘；异常继续人工审查。`;}
$('auto-repair').onclick=()=>task(async()=>{
 const c=current.candidate,metrics=measure(c.order.map(i=>c.raw[i]),rasterize([c.path],1024),c.glyph.medians.map(m=>m||[]),1024);
 if(metrics.missing_px>=c.geometry.missing_px&&metrics.overflow_px>=c.geometry.overflow_px){
  $('message').textContent=`算法未改动：恢复原生切口后仍缺失 ${metrics.missing_px} / 溢出 ${metrics.overflow_px} 像素，没有改善。`+(canApprove(c)?'当前已在几何容差内，可完整播放后验收，无需强制补齐。':'请继续修桥；原候选已保留。');return;
 }
 const repaired=await request('/api/repair',{char,revision:c.revision,metrics});
 $('repair-frame').dataset.char='';await load(char);
 $('message').textContent=`算法补齐完成：缺失 ${c.geometry.missing_px} → ${repaired.geometry.missing_px}，溢出 ${c.geometry.overflow_px} → ${repaired.geometry.overflow_px} 像素；请重新播放验收。`;
});
$('batch').onclick=()=>task(()=>generateMany([...'一二三八人入儿小国建'],'首批 10 字'));
$('page-batch').onclick=()=>{const chars=pageChars.filter(ch=>!pageAccepted.has(ch));task(()=>generateMany(chars,`当前页（跳过 ${pageChars.length-chars.length} 个已验收字）`));};
async function navigate(delta){const index=pageChars.indexOf(char);let next=index<0?(delta>0?0:pageChars.length-1):index+delta;if(next>=0&&next<pageChars.length){await load(pageChars[next]);return;}if(delta<0&&offset>0){offset=Math.max(0,offset-20);await list();next=pageChars.length-1;}else if(delta>0&&offset+20<total){offset+=20;await list();next=0;}else{$('message').textContent=delta<0?'没有上一个字':'没有下一个字';return;}if(pageChars[next])await load(pageChars[next]);}

$('play').onclick=()=>{cancelAnimationFrame(frame);played=false;$('confirmed').checked=false;$('confirmed').disabled=true;controls();const start=performance.now(),duration=current.candidate.glyph.strokes.length*450;const tick=now=>{const p=Math.min(1,(now-start)/duration);draw(p);if(p<1)frame=requestAnimationFrame(tick);else{played=true;$('confirmed').disabled=false;$('confirmed').checked=true;controls();$('message').textContent='完整播放完成，已自动勾选；确认无误后按 Enter 验收通过。';}};frame=requestAnimationFrame(tick);};
$('confirmed').onchange=controls;$('approve').onclick=()=>task(()=>review('reviewed_pass'));$('needs').onclick=()=>task(()=>review('needs_review'));$('skip').onclick=()=>task(()=>review('skipped'));
$('download').onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(current.candidate.glyph)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=char+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);$('message').textContent='已发起下载 '+char+'.json，请查看浏览器下载记录。';};
task(async()=>{for(const [key,id] of [['q','q'],['component','component'],['status','filter']])if(initialParams.has(key))$(id).value=initialParams.get(key);const rows=await list(),initial=initialParams.get('char')||rows[0]?.char;if(initial)await load(initial);});

document.addEventListener('keydown',e=>{if(e.defaultPrevented||busy||e.repeat||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||e.target.closest('input,textarea,select,[contenteditable]'))return;const key=e.key.toLowerCase();if(!['j','k','y','n',' ','enter'].includes(key))return;e.preventDefault();if(key===' '){$('play').click();return;}if(key==='j'||key==='k'){task(()=>navigate(key==='j'?-1:1));return;}if(key==='n'){$('needs').click();return;}if(!played||!canApprove(current?.candidate)){$('message').textContent=approvalReason();return;}$('confirmed').checked=true;controls();$('approve').click();});

function syncRepair(saved){task(async()=>{try{await generate(saved.char,false);$('message').textContent=saved.char+'：修桥已保存，上方候选与检查结果已同步';saved.source.postMessage({type:'bridge-synced',char:saved.char},saved.origin);}catch(e){saved.source.postMessage({type:'bridge-sync-failed',char:saved.char,error:e.message},saved.origin);throw e;}});}

window.addEventListener('message',e=>{const frame=$('repair-frame');if(!frame.src||e.source!==frame.contentWindow||e.origin!==new URL(frame.src).origin||e.data?.char!==char||frame.dataset.char!==char)return;if(e.data.type==='bridge-ready'){frame.dataset.readyChar=char;return;}if(e.data.type!=='bridge-saved')return;const saved={char,source:e.source,origin:e.origin};if(busy)pendingRepair=saved;else syncRepair(saved);});
