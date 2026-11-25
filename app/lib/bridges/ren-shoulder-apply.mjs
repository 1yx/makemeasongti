// 单人旁撇竖接缝在整字生成中的复核与试切：按骨架定位每处普通亻与隹肩实例，在当前切分上找撇、竖区域的共边，
// 量撇区域两端的转折角；出现尖折或歧义时枚举共边上端的候选端点试切，只采纳唯一合格且相邻区域保持不变的方案。
// 最终候选的逐处判定写入 shoulder_checks，供版本化验收判据阻止 automatic_pass。
import {endpointsFor} from '../bridge-core.mjs';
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
