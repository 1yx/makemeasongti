import {measure,rasterize} from '/geometry.js';
const $=id=>document.getElementById(id),colors=['#c0392b','#2980b9','#16804a','#884ea0','#b56500','#006b70','#bd3e79'];
let state,selected=new Set(),endpoint=null,busy=false,history=[],playing=false,frame=0,dragged=null,bridgeStarted=performance.now(),saveRequested=false;
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
async function request(url,data){const r=await fetch(url,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{});const value=await r.json();if(!r.ok||value.ok===false)throw Error(value.error||'请求失败');return value;}
function message(s){$('status').textContent=s;}
function editState(){return {id:state.id,bridges:structuredClone(state.bridges),preserve_bridges:structuredClone(state.preserve_bridges||[]),cap_precision:state.cap_precision||'native',cut_style:state.cut_style||'straight',auto_recovery:state.auto_recovery??true,order:[...state.order],reversed:[...state.reversed]};}
function stop(){playing=false;cancelAnimationFrame(frame);}
async function task(fn){if(busy)return;busy=true;stop();$('merge').disabled=$('uncut').disabled=true;try{await fn();}catch(e){message(e.message);}finally{busy=false;$('merge').disabled=$('uncut').disabled=false;if(saveRequested){saveRequested=false;$('download').click();}}}
async function edit(changes){const before=editState();message('正在重新拆笔…');const next=await request('/api/edit',{...before,...changes});history.push(before);if(history.length>50)history.shift();state=next;endpoint=null;selected.clear();$('progress').value=1;render();$('saved').textContent='修桥草稿已保存到项目 data/bridges/';}
function toggle(i){if(busy)return;selected.has(i)?selected.delete(i):selected.add(i);render();}
function moveStroke(from,to){if(from===to||to<0||to>=state.order.length)return;return task(async()=>{const order=[...state.order];order.splice(to,0,order.splice(from,1)[0]);await edit({order});});}
function clearDrop(){document.querySelectorAll('#order .drop-before,#order .drop-after').forEach(li=>li.classList.remove('drop-before','drop-after'));}
function path(d,color,extra=''){return `<path d="${esc(d)}" fill="${color}" ${extra}/>`;}
function key(p){return p.join(',');}
function render(){if(!state)return;
 const active=endpoint?key(endpoint):'';
 const points=state.endpoints.filter(e=>$('allpoints').checked||e.corner||key(e.point)===active);
 $('bridges').innerHTML=`<g transform="translate(0 900) scale(1 -1)"><g id="bridge-ink" pointer-events="none"></g>${state.bridges.map((b,i)=>`<line data-bridge="${i}" x1="${b[0][0]}" y1="${b[0][1]}" x2="${b[1][0]}" y2="${b[1][1]}" stroke="transparent" stroke-width="22" role="button" tabindex="0" aria-label="删除第 ${i+1} 条桥"/><line data-bridge="${i}" x1="${b[0][0]}" y1="${b[0][1]}" x2="${b[1][0]}" y2="${b[1][1]}" stroke="#e22" stroke-width="4"/>`).join('')}${points.map(e=>`<circle data-point="${key(e.point)}" cx="${e.point[0]}" cy="${e.point[1]}" r="11" fill="${key(e.point)===active?'#8623be':e.corner?'#e22':'#555'}" stroke="white" stroke-width="2" role="button" tabindex="0" aria-label="轮廓端点 ${key(e.point)}"/>`).join('')}</g>`;
 bridgeStarted=performance.now();renderStrokes(0,$('bridge-ink'),false);renderStrokes();
 $('pieces').replaceChildren(...state.raw.map((_,i)=>{const b=document.createElement('button');b.textContent=`区域 ${i+1}`;b.style.borderColor=colors[i%colors.length];b.setAttribute('aria-pressed',selected.has(i));b.onclick=()=>toggle(i);return b;}));
 $('order').replaceChildren(...state.order.map((rawIndex,position)=>{const li=document.createElement('li');li.classList.toggle('selected',selected.has(rawIndex));li.append(`第 ${position+1} 笔：区域 ${rawIndex+1}${state.medians[rawIndex]?'':'（中线未生成）'} `);
  li.draggable=true;li.tabIndex=0;li.title='拖动调整笔顺；也可按 Alt + ↑ / ↓';li.setAttribute('aria-keyshortcuts','Alt+ArrowUp Alt+ArrowDown');
  li.ondragstart=e=>{if(busy||e.target.closest('button')){e.preventDefault();return;}stop();dragged=position;e.dataTransfer.setData('text/plain',String(position));e.dataTransfer.effectAllowed='move';li.classList.add('dragging');};
  li.ondragover=e=>{if(dragged===null||busy)return;e.preventDefault();e.dataTransfer.dropEffect='move';clearDrop();const r=li.getBoundingClientRect();li.classList.add(e.clientY<r.top+r.height/2?'drop-before':'drop-after');};
  li.ondrop=e=>{if(dragged===null||busy)return;e.preventDefault();const from=dragged,r=li.getBoundingClientRect();let to=position+(e.clientY>=r.top+r.height/2?1:0);if(from<to)to--;dragged=null;clearDrop();li.classList.remove('dragging');moveStroke(from,to);};
  li.ondragend=()=>{dragged=null;clearDrop();li.classList.remove('dragging');};
  li.onkeydown=e=>{if(e.target!==li||!e.altKey||!['ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();moveStroke(position,position+(e.key==='ArrowUp'?-1:1));};
  const reverse=document.createElement('button');reverse.textContent=state.reversed[rawIndex]?'方向：已反转':'反转方向';reverse.onclick=()=>task(async()=>{const reversed=[...state.reversed];reversed[rawIndex]=!reversed[rawIndex];await edit({reversed});});li.append(reverse);return li;}));
 if(!state.geometry)state.geometry=measure(state.strokes,rasterize([state.path],1024),state.medians.map(m=>m||[]),1024);
 const missing=state.medians.map((m,i)=>m?null:i+1).filter(Boolean);$('log').textContent=[`合成缺失 ${state.geometry.missing_px} 像素 / 溢出 ${state.geometry.overflow_px} 像素；碎片区域 ${state.geometry.fragmented_strokes.join('、')||'无'}（几何指标不代表笔顺正确）`,...state.log.map(l=>l.message),missing.length?`中线生成失败区域：${missing.join('、')}`:'全部候选已自动生成中线'].join('\n');
 message(`${state.char}：提取 ${state.raw.length} 笔 / 规范 ${state.expected_count} 笔 · ${state.bridges.length} 条桥 · 已选择 ${selected.size} 块${endpoint?' · 请再选一个端点':''}`);
}
function renderStrokes(progress=Number($('progress').value),target=$('strokes'),interactive=true){const position=progress*state.order.length,maskId=interactive?'stroke-reveal':'bridge-reveal';let body=path(state.path,'#eee');
 for(let n=0;n<state.order.length;n++){const i=state.order[n],d=state.strokes[i];
  if(progress<1&&position<=n)continue;
  let mask='';
  if(progress<1&&position<n+1&&state.medians[i]){const points=state.reversed[i]?[...state.medians[i]].reverse():state.medians[i],m=points.map((p,j)=>(j?'L':'M')+p.join(' ')).join('');
   // 短笔画的固定宽走廊首轮笔帽即盖满全笔，运笔方向不可见；宽度随笔画长度自适应。
   let length=0;for(let j=1;j<points.length;j++)length+=Math.hypot(points[j][0]-points[j-1][0],points[j][1]-points[j-1][1]);
   const width=Math.max(90,Math.min(280,length*0.9));
   body+=`<defs><mask id="${maskId}" maskUnits="userSpaceOnUse" x="0" y="-124" width="1024" height="1024"><path d="${m}" fill="none" stroke="white" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="${1-(position-n)}"/></mask></defs>`;mask=`mask="url(#${maskId})"`;}}
  body+=path(d,progress<1||!interactive?'black':colors[i%colors.length],interactive?`data-stroke="${i}" role="button" tabindex="0" aria-label="选择区域 ${i+1}" opacity="${selected.size && !selected.has(i) ? 0.35 : 1}" stroke="${selected.has(i)?'#111':'none'}" stroke-width="4" ${mask}`:mask);
 }
 target.innerHTML=interactive?`<g transform="translate(0 900) scale(1 -1)">${body}</g>`:body;
}
function activate(e){if(e.type==='keydown'&&!['Enter',' '].includes(e.key))return;if(busy)return;const bridge=e.target.closest('[data-bridge]'),point=e.target.closest('[data-point]');
 if(bridge){e.preventDefault();task(()=>edit({bridges:state.bridges.filter((_,i)=>i!==Number(bridge.dataset.bridge)),order:undefined,reversed:undefined}));}
 else if(point){e.preventDefault();const p=point.dataset.point.split(',').map(Number);if(!endpoint){endpoint=p;render();return;}if(key(endpoint)===key(p)){endpoint=null;render();return;}const a=endpoint;task(()=>edit({action:'add_bridge',bridges:[...state.bridges,[a,p]],order:undefined,reversed:undefined}));}
}
$('bridges').onclick=activate;$('bridges').onkeydown=activate;
function selectStroke(e){if(e.type==='keydown'&&!['Enter',' '].includes(e.key))return;const p=e.target.closest('[data-stroke]');if(p){e.preventDefault();stop();toggle(Number(p.dataset.stroke));}}
$('strokes').onclick=selectStroke;$('strokes').onkeydown=selectStroke;
$('merge').onclick=()=>task(async()=>{if(selected.size<2)throw Error('先选择至少两个区域');await edit({action:'merge',selected:[...selected],order:undefined,reversed:undefined});});
$('uncut').onclick=()=>task(()=>edit({bridges:[],preserve_bridges:[],auto_recovery:false,order:undefined,reversed:undefined}));
$('default-order').onclick=()=>task(()=>edit({order:undefined,reversed:undefined}));
$('undo').onclick=()=>task(async()=>{if(!history.length){message('没有可撤销的修改');return;}const previous=history.at(-1),next=await request('/api/edit',previous);history.pop();state=next;selected.clear();endpoint=null;render();});
$('reset').onclick=()=>task(async()=>{const input=await request('/api/state?id='+state.id+'&default=1');await edit({bridges:input.automatic_bridges,auto_recovery:true,order:undefined,reversed:undefined});});
$('allpoints').onchange=render;$('zoom').oninput=()=>{$('bridges').style.width=`${Number($('zoom').value)*100}%`;};$('cancel').onclick=()=>{endpoint=null;render();};$('clear').onclick=()=>{selected.clear();render();};
$('cases').onchange=()=>task(async()=>{state=await request('/api/state?id='+$('cases').value);history=[];selected.clear();endpoint=null;$('progress').value=1;render();$('saved').textContent='已加载字形与保存的修桥草稿';});
$('progress').oninput=()=>{stop();renderStrokes();};$('play').onclick=()=>{if(playing){stop();return;}playing=true;const start=performance.now(),duration=state.order.length*600;function tick(now){if(!playing)return;const p=Math.min(1,(now-start)/duration);$('progress').value=p;renderStrokes();if(p<1)frame=requestAnimationFrame(tick);else playing=false;}frame=requestAnimationFrame(tick);};
const embedded=new URLSearchParams(location.search).get('embedded')==='1';
const parentOrigin=embedded&&document.referrer?new URL(document.referrer).origin:null;
$('download').onclick=()=>task(async()=>{state=await request('/api/edit',editState());render();$('saved').textContent='修桥草稿已保存到项目 data/bridges/';if(embedded&&parentOrigin){message('已保存，正在同步上方候选…');window.parent.postMessage({type:'bridge-saved',char:state.char},parentOrigin);}else message('已保存修桥草稿');});
window.addEventListener('message',e=>{if(!embedded||e.source!==window.parent||e.origin!==parentOrigin||e.data?.char!==state?.char)return;if(e.data.type==='bridge-save-request'){if(busy)saveRequested=true;else $('download').click();return;}if(e.data.type==='bridge-synced')message('已保存，上方候选与检查结果已同步');else if(e.data.type==='bridge-sync-failed')message('草稿已保存，上方同步失败：'+e.data.error);});

try{const initial=new URLSearchParams(location.search).get('char'),cases=await request('/api/cases'+(initial?'?char='+encodeURIComponent(initial):''));$('cases').replaceChildren(...cases.map(c=>new Option(`${c.char} · ${c.font}`,c.id)));const chosen=cases.find(c=>c.char===initial&&c.font==='WenJin')||cases[0];$('cases').value=chosen.id;state=await request('/api/state?id='+chosen.id);render();window.bridgeEditor={get state(){return state;},get selected(){return [...selected];},toggle,edit,task};}catch(e){message(e.message);}

if(new URLSearchParams(location.search).get('embedded')==='1'){$('cases').closest('label').hidden=true;document.querySelector('h1').hidden=true;}

function loopBridges(now){const ink=$('bridge-ink');if(state?.order.length&&ink){const duration=state.order.length*600;renderStrokes(((now-bridgeStarted)%duration)/duration,ink,false);}requestAnimationFrame(loopBridges);}
requestAnimationFrame(loopBridges);


if(embedded&&parentOrigin&&state)window.parent.postMessage({type:'bridge-ready',char:state.char},parentOrigin);
