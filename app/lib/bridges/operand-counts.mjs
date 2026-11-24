// Opposite component count errors can cancel. Keep both edits together and
// use the component's own coordinate box and normative slots for assignment.
import {extract,endpointsFor} from '../bridge-core.mjs';
import {bounds,fit,resample,bridgeKey} from './shared.mjs';
import {recoverContours} from './contour-recovery.mjs';
import {recoverBridge} from './recovery.mjs';
import {compareCorrespondence,undirectedTrajectory} from './local-cut-repair.mjs';
import {inkDifference} from './ink-coverage.mjs';

export function recoverOperandCounts(input,entry,current,scopes,atoms,guides,locked){
 if(!scopes?.every(Boolean)||!atoms||input.contours.some(p=>scopes.filter(s=>s.input.contours.includes(p)).length!==1))return null;
 const parts=scopes.map((scope,slot)=>{
  const slots=atoms.flatMap((a,i)=>a.path.includes(input.char+'['+slot+']')?[i]:[]);
  const points=new Set(endpointsFor(scope.input).endpoints.map(e=>String(e.point)));
  const cuts=current.bridges.filter(b=>b.every(p=>points.has(String(p))));
  return {scope,slots,cuts,split:extract(scope.input,cuts)};
 });
 if(parts.some(p=>!p.slots.length)||parts.reduce((n,p)=>n+p.cuts.length,0)!==current.bridges.length||
    parts.some(p=>p.split.raw.length===p.slots.length))return null;
 const allCuts=[],bySlot=new Map(),comparison=Array(entry.count);
 for(const {scope,slots,cuts} of parts){
  if(slots.some(i=>locked.has(i)))return null;
  const local=scope.input,sequence=slots.map(i=>entry.sequence[i]),count=slots.length;
  const source=slots.map(i=>guides[i]),box=bounds(source.flat());
  const guide=source.map(m=>resample(fit(m,box,scope.box)));
  slots.forEach((i,k)=>{comparison[i]=guide[k];});
  const tried=new Set();
  let best=null;
  function consider(plan){
   if(!plan)return;
   const split=plan.result??extract(local,plan.bridges);
   if(split.raw.length!==count||split.log.some(e=>e.cls==='error')||split.medians.some(m=>!m))return;
   const assigned=compareCorrespondence({sequence},split,guide,new Map());
   const cost=assigned.scores.reduce((s,v)=>s+v,0)+Math.max(...assigned.scores);
   if(!best||cost<best.cost)best={cost,bridges:plan.bridges,paths:assigned.order.map(j=>split.raw[j])};
  }
  for(const seed of [cuts,endpointsFor(local).bridges]){
   const key=seed.map(bridgeKey).sort().join(';');
   if(tried.has(key))continue;
   tried.add(key);
   consider(recoverContours(local,seed,count,guide,null,new Map(),null,undirectedTrajectory));
   const found=recoverBridge(local,seed,null,count,[],guide);
   if(found?.resolved)consider(found);
   consider(recoverContours(local,seed,count,guide,null));
  }
  if(!best)return null;
  allCuts.push(...best.bridges);
  slots.forEach((i,k)=>bySlot.set(i,best.paths[k]));
 }
 const result=extract(input,allCuts);
 if(result.raw.length!==entry.count||result.log.some(e=>e.cls==='error')||result.medians.some(m=>!m)||
    inkDifference(input.path,result.raw)>inkDifference(input.path,current.result.raw)+2)return null;
 const assigned=compareCorrespondence(entry,result,comparison,bySlot);
 if(assigned.scores.some(v=>v>=1e5))return null;
 const previous=compareCorrespondence(entry,current.result,comparison,new Map(),current);
 const gain=assigned.scores.reduce((s,v,i)=>s+previous.scores[i]-v,0);
 if(gain<50||Math.max(...assigned.scores)>Math.max(...previous.scores))return null;
 return {...assigned,result,bridges:allCuts,guide:comparison};
}
