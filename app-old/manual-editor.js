// Manual per-stroke contour and median editor (Phase 2.3 path).
// Renders the native outline, lets the user redraw any stroke's median by
// clicking (and edit its contour path as text), checks geometry with the
// shared geometry.js, and saves an atomic data/manual/{code}.json record.
const $=id=>document.getElementById(id);
const colors=['#c33','#393','#36c','#963','#939','#399','#909','#036'];
let state=null,busy=false;
const message=text=>$('message').textContent=text;
const task=async work=>{if(busy)return;busy=true;try{await work();}catch(e){message(e.message||String(e));}finally{busy=false;}};
async function request(route,body){
 const r=await fetch(route,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
 const data=await r.json();if(!r.ok)throw Error(data.error||('HTTP '+r.status));return data;
}
function to1024(event){
 const svg=$('board'),rect=svg.getBoundingClientRect();
 const x=(event.clientX-rect.left)/rect.width*1024,y=900-(event.clientY-rect.top)/rect.height*1024;
 return [Math.round(x*10)/10,Math.round(y*10)/10];
}
function render(){
 if(!state)return;
 const g=$('board');
 let body=`<path d="${state.path}" fill="#eee"/>`;
 state.strokes.forEach((d,i)=>{
  const m=state.medians[i];
  const selected=state.selected===i;
  body+=`<path d="${d}" fill="${selected?colors[i%colors.length]:'#111'}" opacity="${selected?1:0.82}" data-stroke="${i}" ${selected?'stroke="#369" stroke-width="4"':''}/>`;
  if(m)body+=`<path d="${m.map((p,j)=>(j?'L':'M')+p.join(' ')).join('')}" fill="none" stroke="#f5f" stroke-width="5" stroke-linecap="round"/>`
   +m.map(p=>`<circle cx="${p[0]}" cy="${p[1]}" r="7" fill="#f5f"/>`).join('');
 });
 g.innerHTML=`<g transform="translate(0 900) scale(1 -1)">${body}</g>`;
 const cards=$('cards');cards.replaceChildren(...state.strokes.map((d,i)=>{
  const card=document.createElement('div');card.className='card'+(state.selected===i?' selected':'');
  const head=document.createElement('div');
  head.innerHTML=`第 ${i+1} 笔 · 中线 ${state.medians[i]?state.medians[i].length+' 点':'未定义'}`;
  const pick=document.createElement('button');pick.textContent='选中';pick.onclick=()=>{state.selected=i;render();};
  const clear=document.createElement('button');clear.textContent='清空中线';clear.onclick=()=>{state.medians[i]=null;render();check();};
  const drop=document.createElement('button');drop.textContent='删除该笔';drop.title='删除整笔（轮廓与中线）';
  drop.onclick=()=>{state.strokes.splice(i,1);state.medians.splice(i,1);state.selected=Math.min(state.selected,state.strokes.length-1);render();check();};
  head.append(pick,clear,drop);card.append(head);
  const area=document.createElement('textarea');area.value=d;area.title='逐笔轮廓（SVG path，M/Q 指令）';
  area.onchange=()=>{state.strokes[i]=area.value;check();};card.append(area);
  const pts=document.createElement('div');pts.className='pts';pts.textContent=state.medians[i]?JSON.stringify(state.medians[i]):'';card.append(pts);
  return card;
 }));
 const add=document.createElement('button');add.textContent='+ 新增空白笔';add.onclick=()=>{state.strokes.push('M 0 0');state.medians.push(null);state.selected=state.strokes.length-1;render();check();};
 $('cards').append(add);
}
async function check(){
 if(!state)return;
 const {measure,rasterize}=await import('/geometry.js');
 try{
  const m=measure(state.strokes,rasterize([state.path],1024),state.medians.map(x=>x||[]),1024);
  $('metrics').textContent=`实际 ${state.strokes.length} 笔 · 合成缺失 ${m.missing_px} / 溢出 ${m.overflow_px} 像素 · 空笔画 ${m.empty_strokes.join('、')||'无'} · 碎片 ${m.fragmented_strokes.join('、')||'无'} · 中线越界 ${m.strokes.filter(s=>s.median_points_outside).length} 笔\n几何合格不等于笔顺正确；保存后仍需在审查页完整播放验收。`;
 }catch(e){$('metrics').textContent='几何检查失败：'+e.message;}
}
function prefill(candidate){
 state={id:candidate.id,path:candidate.path,selected:0,
  strokes:candidate.order.map(i=>candidate.strokes[i]),
  medians:candidate.order.map(i=>candidate.medians[i]?(candidate.reversed[i]?[...candidate.medians[i]].reverse():[...candidate.medians[i]]):null)};
}
async function load(char){
 await request('/api/cases?char='+encodeURIComponent(char));
 const id='production-'+char.codePointAt(0).toString(16);
 const candidate=await request('/api/state?id='+id);
 const saved=await request('/api/manual?char='+encodeURIComponent(char));
 prefill(candidate);
 if(saved.manual){Object.assign(state,{strokes:saved.manual.strokes.map(s=>s),medians:saved.manual.medians.map(m=>m.map(p=>[...p]))});message('已载入人工记录（'+(saved.manual.updated_at||'')+'）');}
 else message('已载入当前候选，可直接修改');
 render();check();
}
$('load').onsubmit=e=>{e.preventDefault();const char=$('char').value.trim();if([...char].length===1)task(()=>load(char));};
$('prefill').onclick=()=>task(async()=>{if(!state)throw Error('请先载入');await load(state.char);});
$('save').onclick=()=>task(async()=>{
 if(!state)throw Error('请先载入');
 const saved=await request('/api/manual',{id:state.id,strokes:state.strokes,medians:state.medians.map(m=>m||[]),note:$('note').value});
 message('已保存 '+saved.char+' 的人工记录（'+saved.updated_at+'）；在审查页以人工路径验收。');
});
$('board').addEventListener('click',e=>{
 if(!state||!state.medians.length)return;
 const stroke=e.target.closest('[data-stroke]');
 if(stroke){state.selected=Number(stroke.dataset.stroke);render();return;}
 if(state.selected==null||!state.strokes[state.selected])return;
 const point=to1024(e);
 if(!state.medians[state.selected])state.medians[state.selected]=[];
 state.medians[state.selected].push(point);render();check();
});
document.addEventListener('keydown',e=>{
 if(!state||busy||e.key!=='Backspace'||e.target.closest('input,textarea'))return;
 e.preventDefault();
 const m=state.medians[state.selected];if(m&&m.length){m.pop();render();check();}
});
