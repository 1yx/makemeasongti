// 单人旁撇竖接缝在整字生成中的复核与试切：按骨架定位每处普通亻与隹肩实例，在当前切分上找撇、竖区域的共边，
// 量撇区域两端的转折角；出现尖折或歧义时枚举共边上端的候选端点试切，只采纳唯一合格且相邻区域保持不变的方案。
// 最终候选的逐处判定写入 shoulder_checks，供版本化验收判据阻止 automatic_pass。
import {endpointsFor,extract} from '../bridge-core.mjs';
import {defaultReversed,distance} from './shared.mjs';
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {shoulderAngles,shoulderVerdict,trialSeam,outlineEdges} from './ren-shoulder.mjs';

const same=(a,b,tol=0.02)=>Math.hypot(a[0]-b[0],a[1]-b[1])<tol;
const key=b=>b.map(p=>JSON.stringify(p)).sort().join('|');
const canonical=path=>outlineEdges(path).map(e=>[e.start,e.end,e.control].map(x=>x?x.join(','):'-').join('>')).sort().join('|');
const onPath=(path,p)=>outlineEdges(path).some(e=>same(e.start,p)||same(e.end,p));

// 每处实例：隹肩用隹肩计划的槽位；普通亻取骨架中同部件相邻的撇→竖且部件名为亻。
export function shoulderInstances(atoms,char,birdPlans){
 const out=birdPlans.map(plan=>({kind:'隹',slot:plan.slot,plan}));
 if(!atoms)return out;
 for(let i=0;i+1<atoms.length;i++){
  const a=atoms[i],b=atoms[i+1];
  if(a.feature==='撇'&&b.feature==='竖'&&String(a.path)===String(b.path)&&String(a.path).split(',').includes('亻')&&!out.some(o=>o.slot===i))
   out.push({kind:'亻',slot:i,plan:null});
 }
 return out;
}
// 槽位上的两笔是否像撇、竖：撇从右上向左下、横纵跨度都超过 80；竖高超过 80 且横向漂移小于高度的三成
// （人工核实的 8 处原始区域中线漂移比 0.08–0.18，含起笔处的横向偏移）。
// 中线未定向时任一方向满足即可。
export function looksLikePieShu(pie,shu){
 return medianShape(pie,shu)!==null;
}
// 撇、竖两个区域当前共用的桥（两端都在两个区域路径上）。
export function currentSeam(bridges,pie,shu){
 return bridges.find(b=>onPath(pie,b[0])&&onPath(pie,b[1])&&onPath(shu,b[0])&&onPath(shu,b[1]))??null;
}
// 区域中线此时未定向：撇、竖各在任一方向下满足形状即可。返回 [撇是否正向, 竖是否正向] 或 null。
function medianShape(pie,shu){
 if(!pie||!shu||pie.length<2||shu.length<2)return null;
 const forward=m=>{for(let k=1;k<m.length;k++)if(m[k][0]>m[k-1][0]+2)return false;return m[0][0]>m.at(-1)[0]+80&&m[0][1]>m.at(-1)[1]+80;};
 const pieDir=forward(pie)?true:forward([...pie].reverse())?false:null;
 const upright=m=>{const span=Math.abs(m[0][1]-m.at(-1)[1]);return span>80&&Math.abs(m[0][0]-m.at(-1)[0])<span*0.3;};
 const shuDir=upright(shu)?true:upright([...shu].reverse())?false:null;
 return pieDir===null||shuDir===null?null:[pieDir,shuDir];
}

// 在 {bridges,result,order,reversed} 上复核并试切。返回新的状态与逐处记录；没有任何改动时返回 null。
export function refineShoulders(input,entry,state,instances){
 const {bridges,result,order,reversed}=state;
 if(!instances.length||result.raw.length!==order.length)return null;
 const {endpoints}=endpointsFor(input);
 const reviews=[];
 let bridgesNext=bridges,resultNext=result,orderNext=[...order],reversedNext=[...reversed];
 for(const instance of instances){
  const {slot}=instance;
  const rP=orderNext[slot],rV=orderNext[slot+1];
  if(rP===undefined||rV===undefined)continue;
  const pie=resultNext.raw[rP],shu=resultNext.raw[rV];
  if(!medianShape(resultNext.medians[rP],resultNext.medians[rV])){reviews.push({kind:instance.kind,slot,before:{verdict:'insufficient',reason:'槽位两笔不像撇、竖（对应或切分有误）'},adopted:false,after:null,candidates:[]});continue;}
  const seam=currentSeam(bridgesNext,pie,shu);
  const angles=seam?shoulderAngles([pie,shu],seam):null;
  const verdict=shoulderVerdict(angles);
  const review={kind:instance.kind,slot,before:{seam,angles:angles?{upper:angles.pie?.upper,lower:angles.pie?.lower}:null,verdict:verdict.status,reason:verdict.reason},adopted:false,after:null,candidates:[]};
  if(seam&&verdict.status!=='ok'&&angles?.pie){
   // 共边上端候选：撇区域路径上、距当前上端 60 单位内的轮廓端点；隹肩计划的 top 若在范围内优先。
   const upper=seam[1][1]>=seam[0][1]?seam[1]:seam[0],lower=upper===seam[1]?seam[0]:seam[1];
   const candidates=endpoints.map(e=>e.point).filter(p=>!same(p,upper)&&!same(p,lower)&&Math.hypot(p[0]-upper[0],p[1]-upper[1])<=60&&onPath(pie,p))
    .sort((a,b)=>Math.hypot(a[0]-upper[0],a[1]-upper[1])-Math.hypot(b[0]-upper[0],b[1]-upper[1]));
   const qualified=[];
   for(const point of candidates){
    const trial=trialSeam(input,bridgesNext,seam,[lower,point],resultNext.preserve_bridges??[]);
    const t=trial.result;
    if(t.raw.length!==resultNext.raw.length||t.log.some(l=>l.cls==='error')||!t.medians.every(Boolean))continue;
    const changed=t.raw.filter(p=>!resultNext.raw.some(q=>canonical(q)===canonical(p)));
    if(changed.length!==2)continue;
    const [a,b]=changed.map(p=>t.raw.indexOf(p));
    // 两个改变区域中，撇的中线横向跨度大且起笔在右上；按此分配撇、竖。
    const span=m=>Math.max(...m.map(p=>p[0]))-Math.min(...m.map(p=>p[0]));
    const pieIsA=span(t.medians[a])>span(t.medians[b]);
    const pieIndex=pieIsA?a:b,shuIndex=pieIsA?b:a;
    if(!medianShape(t.medians[pieIndex],t.medians[shuIndex]))continue;
    const angles2=shoulderAngles([t.raw[pieIndex],t.raw[shuIndex]],[lower,point]);
    const verdict2=shoulderVerdict(angles2);
    if(verdict2.status!=='ok')continue;
    qualified.push({point,trial,pieIndex,shuIndex,angles:{upper:angles2.pie.upper,lower:angles2.pie.lower},changed});
   }
   review.candidates=qualified.map(q=>({upper:q.point,angles:q.angles}));
   // 只在唯一合格时采纳；多个合格方案保留原切分并标记歧义。
   if(qualified.length===1){
    const q=qualified[0];
    bridgesNext=q.trial.bridges;resultNext=q.trial.result;
    // 未变区域按路径对应，撇、竖两槽位指向新区域。
    const map=new Map();
    resultNext.raw.forEach((p,i)=>{const old=result.raw.findIndex(q2=>canonical(q2)===canonical(p));if(old>=0&&!q.changed.includes(p))map.set(old,i);});
    orderNext=orderNext.map((region,s)=>s===slot?q.pieIndex:s===slot+1?q.shuIndex:map.get(region)??region);
    // 方向按区域带过去：撇、竖沿用原槽位的方向，其余区域按原区域对应。
    reversedNext=resultNext.raw.map((p,i)=>i===q.pieIndex?!!reversed[rP]:i===q.shuIndex?!!reversed[rV]:(()=>{const old=result.raw.findIndex(q2=>canonical(q2)===canonical(p));return old>=0?!!reversed[old]:false;})());
    review.adopted=true;
    review.after={seam:[lower,q.point],angles:q.angles,verdict:'ok'};
   }else if(qualified.length>1)review.after={verdict:'ambiguous',reason:`${qualified.length} 个候选端点都合格`};
  }
  reviews.push(review);
 }
 if(!reviews.some(r=>r.adopted))return reviews.length?{reviews}:null;
 return {bridges:bridgesNext,result:resultNext,order:orderNext,reversed:reversedNext,reviews};
}

// 最终候选逐处判定（补像素前的原生区域）：槽位两笔不像撇、竖 → insufficient（阻断）；
// 像撇、竖但无共边 → not_applicable（不阻断）；否则按撇区域两端转角判定。
export function shoulderChecks(result,bridges,instances){
 return instances.map(({kind,slot})=>{
  const rP=result.order?.[slot]??slot,rV=result.order?.[slot+1]??slot+1;
  const pie=result.raw?.[rP],shu=result.raw?.[rV];
  const strokes=[slot+1,slot+2];
  if(!pie||!shu)return {kind,slot,strokes,status:'insufficient',reason:'区域缺失'};
  if(!medianShape(result.medians?.[rP],result.medians?.[rV]))return {kind,slot,strokes,status:'insufficient',reason:'槽位两笔不像撇、竖，接缝证据不足'};
  const seam=currentSeam(bridges,pie,shu);
  if(!seam)return {kind,slot,strokes,status:'not_applicable',reason:'两笔无共边'};
  const angles=shoulderAngles([pie,shu],seam);
  const verdict=shoulderVerdict(angles);
  return {kind,slot,strokes,seam,angles:angles?{upper:angles.pie?.upper,lower:angles.pie?.lower}:null,...verdict};
 });
}

// ---- 缺轮廓证据的撇竖接缝（OpenSpec recover-supported-ren-shoulder-seams，僎 的亻）----
// 槽位两笔不像撇竖，多半是接缝那一刀缺失、却多了一刀把撇头连到邻笔（三区共顶点）。在槽位两区域的实际轮廓上枚举接点对（原生端点配对，
// 同轮廓、在墨内）与删现有桥的 1～3 元组合，重提后要求：笔数不变、提取无错、其余笔按引导线认领（≥90% 引导采样点落在同一新区），
// 剩下两个区域按 medianShape 认撇竖。预算 400 次试切；无解时返回缺哪一刀／哪一笔的证据。
const pathVerticesOf=path=>{const out=[];const re=/([MLQCZ])([^MLQCZ]*)/g;let m;while((m=re.exec(path))){const nums=(m[2].match(/-?\d+(?:\.\d+)?/g)||[]).map(Number),step=m[1]==='Q'?4:m[1]==='C'?6:2;if(m[1]==='Z')continue;for(let i=0;i+1<nums.length;i+=step)out.push(m[1]==='Q'?[nums[i+2],nums[i+3]]:m[1]==='C'?[nums[i+4],nums[i+5]]:[nums[i],nums[i+1]]);}return out.filter(p=>p.every(Number.isFinite));};
const polysOf=path=>tool.svg.convertSVGPathToPaths(path).map(r=>tool.svg.getPolygonApproximation(r,4));
const within=(polys,p)=>polys.filter(poly=>tool.svg.polygonContainsPoint(poly,p)).length%2===1;

export function recoverShoulderSeam(input,entry,state,instance,guide,{budget=400}={}){
 // instance.strokes 与 shoulderChecks 一样是 1 起的笔号；state.order 的槽位是 0 起。
 const i=instance.strokes[0]-1,j=instance.strokes[1]-1;
 const slotPaths=[state.result.raw[state.order[i]],state.result.raw[state.order[j]]];
 const verts=slotPaths.flatMap(pathVerticesOf);
 const box=[Math.min(...verts.map(p=>p[0]))-40,Math.min(...verts.map(p=>p[1]))-40,Math.max(...verts.map(p=>p[0]))+40,Math.max(...verts.map(p=>p[1]))+40];
 const ink=polysOf(input.path);
 const key=b=>b.map(p=>p.join(',')).sort().join('|');
 const existing=new Set(state.bridges.map(key));
 const nearOutline=(path,p)=>pathVerticesOf(path).some(q=>Math.hypot(q[0]-p[0],q[1]-p[1])<3);
 const touched=state.bridges.filter(b=>b.every(p=>slotPaths.some(path=>nearOutline(path,p))));
 const endpoints=endpointsFor(input).endpoints,adds=[];
 for(let a=0;a<endpoints.length;a++)for(let b=a+1;b<endpoints.length;b++){
  const A=endpoints[a],B=endpoints[b],bridge=[A.point,B.point],len=distance(...bridge);
  if(!(A.corner||B.corner)||A.index[0]!==B.index[0]||len<4||len>160||existing.has(key(bridge)))continue;
  if(!bridge.every(p=>p[0]>=box[0]&&p[0]<=box[2]&&p[1]>=box[1]&&p[1]<=box[3]))continue;
  if(![0.25,0.5,0.75].every(t=>within(ink,[bridge[0][0]+(bridge[1][0]-bridge[0][0])*t,bridge[0][1]+(bridge[1][1]-bridge[0][1])*t])))continue;
  adds.push({bridge,len});
 }
 adds.sort((a,b)=>a.len-b.len||key(a.bridge).localeCompare(key(b.bridge)));
 const top=adds.slice(0,18).map(x=>x.bridge);
 const removes=touched.map(r=>({remove:r})),add1=top.map(a=>({add:a}));
 const pairs2=[];
 for(let x=0;x<removes.length;x++)for(let y=x+1;y<removes.length;y++)pairs2.push({remove:removes[x].remove,remove2:removes[y].remove});
 for(let x=0;x<Math.min(10,top.length);x++)for(let y=x+1;y<Math.min(10,top.length);y++)pairs2.push({add:top[x],add2:top[y]});
 const swaps=removes.slice(0,10).flatMap(r=>top.slice(0,8).map(a=>({remove:r.remove,add:a})));
 const triples=[];
 for(let x=0;x<removes.length;x++)for(let y=x+1;y<removes.length;y++)for(const a of top.slice(0,8))triples.push({remove:removes[x].remove,remove2:removes[y].remove,add:a});
 for(const r of removes.slice(0,8))for(let x=0;x<Math.min(8,top.length);x++)for(let y=x+1;y<Math.min(8,top.length);y++)triples.push({remove:r.remove,add:top[x],add2:top[y]});
 const combos=[...add1,...removes,...swaps,...pairs2.slice(0,80),...triples.slice(0,220)];
 const apply=c=>{let bs=state.bridges;for(const r of [c.remove,c.remove2])if(r)bs=bs.filter(b=>key(b)!==key(r));for(const a of [c.add,c.add2])if(a)bs=[...bs,a];return bs;};
 // 其余笔按引导线认领：引导采样点（≥ 2 点）落在哪个新区最多，且覆盖率 ≥ 0.9。
 // 其余笔按旧中线认领（与 replaceCrossing 的重映射同口径：≥60% 采样点落在同一新区）；骨架引导太粗，不作身份依据。
 const polysCache=new Map();const polysCached=path=>{if(!polysCache.has(path))polysCache.set(path,polysOf(path));return polysCache.get(path);};
 const claim=(k,raw)=>{const line=state.result.medians[state.order[k]];if(!line||line.length<2)return -1;const hits=new Map();for(const p of line){const r=raw.findIndex(path=>within(polysCached(path),p));if(r>=0)hits.set(r,(hits.get(r)||0)+1);}const best=[...hits.entries()].sort((a,b)=>b[1]-a[1])[0];return best&&best[1]>=line.length*0.6?best[0]:-1;};
 const seen=new Set([key(state.bridges)]);let attempts=0;const failures={no_count:0,others_unclaimed:0,no_pie_shu:0};
 for(const c of combos){
  const bs=apply(c),sig=key(bs);if(seen.has(sig))continue;seen.add(sig);
  if(attempts>=budget)break;attempts++;
  let split;try{split=extract({...input,preserve_bridges:[]},bs);}catch{continue;}
  if(split.raw.length!==entry.count||split.log.some(l=>l.cls==='error')||split.medians.some(m=>!m)){failures.no_count++;continue;}
  const order=state.order.map(()=>-1);let othersOk=true;
  for(const k of state.order.keys()){if(k===i||k===j)continue;const r=claim(k,split.raw);if(r<0){othersOk=false;break;}order[k]=r;}
  if(!othersOk){failures.others_unclaimed++;continue;}
  const used=new Set(order.filter(r=>r>=0)),left=split.raw.map((_,k)=>k).filter(k=>!used.has(k));
  if(left.length!==2){failures.others_unclaimed++;continue;}
  const [r1,r2]=left;
  const hit=medianShape(split.medians[r1],split.medians[r2])?{pie:r1,shu:r2}:medianShape(split.medians[r2],split.medians[r1])?{pie:r2,shu:r1}:null;
  if(!hit){failures.no_pie_shu++;continue;}
  order[i]=hit.pie;order[j]=hit.shu;
  // 修后的接缝必须过专项判定（ok）：从 insufficient 变成 sharp_fold 之类不算修好。
  const verdict=shoulderChecks({raw:split.raw,order,medians:split.medians},bs,[{...instance,strokes:[i+1,j+1]}])[0];
  if(!verdict||verdict.status!=='ok'){failures.not_ok=(failures.not_ok||0)+1;continue;}
  const reversed=[];
  for(const k of state.order.keys()){const region=order[k];reversed[region]=k===i||k===j?defaultReversed(entry.sequence[k][0],split.medians[region],null):!!state.reversed[state.order[k]];}
  return {resolved:true,bridges:bs,result:split,order,reversed,attempts,edits:{removed:[c.remove,c.remove2].filter(Boolean),added:[c.add,c.add2].filter(Boolean)},failures};
 }
 return {resolved:false,attempts,failures,reason:'no_seam_restores_pie_shu',candidate_cuts:top.length,removable:touched.length};
}
