// 横折钩的横被相邻笔画穿过时（力、为 的撇），桥搜索可能只保留穿入处一侧的竖桥，
// 把横的外段并入穿过的笔画，横折钩只剩从交叉处起的一段。两条原生竖桥跨越同一横带时，
// 补回被删的一条，并沿横的上下边补齐交叉矩形，让两笔各自完整穿过交叉区
// （与人工确认的 助 相同：两笔区域在矩形内重叠，其余笔画不变）。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {extract,endpointsFor} from '../bridge-core.mjs';
import {defaultReversed,distance} from './shared.mjs';

const same=(a,b)=>distance(a,b)<0.05;
const sameBridge=(a,b)=>a.every(p=>b.some(q=>same(p,q)));
const polygons=path=>tool.svg.convertSVGPathToPaths(path).map(p=>tool.svg.getPolygonApproximation(p,4));
const within=(polys,point)=>polys.filter(poly=>tool.svg.polygonContainsPoint(poly,point)).length%2===1;
const onOutline=(path,point)=>tool.svg.convertSVGPathToPaths(path).flat().some(s=>same(s.start,point)||same(s.end,point));

function replaceCrossing(input,state,entry,slots,cuts,beyond,above,below){
 const split=extract(input,cuts);
 if(split.raw.length!==entry.count||split.log.some(l=>l.cls==='error')||split.medians.some(m=>!m))return null;
 const [i,j]=slots;
 const order=state.order.map((region,k)=>k===i||k===j?-1:split.raw.indexOf(state.result.raw[region]));
 if(order.some((r,k)=>r<0&&k!==i&&k!==j))return null;
 const used=new Set(order.filter(r=>r>=0));
 const regions=split.raw.flatMap((_,k)=>used.has(k)?[]:[k]);
 if(regions.length!==2)return null;
 const contains=(region,p)=>within(polygons(split.raw[region]),p);
 // 横的外段回到横折钩，穿过它的笔画在横带上下保持连续且不再携带横的外段。
 const hook=regions.find(k=>contains(k,beyond)),other=regions.find(k=>k!==hook);
 if(hook===undefined||other===undefined||contains(other,beyond)||!contains(other,above)||!contains(other,below))return null;
 const keep=[state.result.medians[state.order[i]][0],state.result.medians[state.order[i]].at(-1)];
 const ends=[state.result.medians[state.order[j]][0],state.result.medians[state.order[j]].at(-1)];
 if(!keep.every(p=>contains(hook,p))||!ends.every(p=>contains(other,p)))return null;
 order[i]=hook;order[j]=other;
 const reversed=[];
 for(const [k,region] of order.entries())if(k!==i&&k!==j)reversed[region]=state.reversed[state.order[k]];
 for(const [k,region] of [[i,hook],[j,other]]){
  const old=state.result.medians[state.order[k]];
  reversed[region]=defaultReversed(entry.sequence[k][0],split.medians[region],state.reversed[state.order[k]]?[...old].reverse():old);
 }
 return {bridges:cuts,result:split,order,reversed};
}

export function restoreHookBarCrossing(input,entry,state,locked){
 const slots=entry.sequence.flatMap(([f],i)=>f==='横折钩'&&!locked.has(i)?[i]:[]);
 if(!slots.length)return null;
 const ink=polygons(input.path);
 const native=endpointsFor(input).bridges.map(b=>{const [lo,hi]=[...b].sort((p,q)=>p[1]-q[1]);return {b,lo,hi,h:hi[1]-lo[1]};})
  .filter(v=>v.h>=14&&v.h<=64&&Math.abs(v.hi[0]-v.lo[0])<=v.h/2);
 const present=b=>state.bridges.some(c=>sameBridge(c,b));
 for(const i of slots){
  const oldHook=state.result.raw[state.order[i]];
  if(!state.result.medians[state.order[i]])continue;
  for(const kept of native)for(const missing of native){
   if(kept===missing||!present(kept.b)||present(missing.b))continue;
   const width=Math.abs(missing.lo[0]-kept.lo[0]);
   if(width<20||width>160||Math.abs(missing.h-kept.h)>Math.max(6,kept.h*.25))continue;
   // 横可略向右上倾斜：两侧竖桥端点的高度差随横向距离放宽。
   if(Math.abs(missing.lo[1]-kept.lo[1])>width*.45||Math.abs(missing.hi[1]-kept.hi[1])>width*.45)continue;
   if(![kept.lo,kept.hi].every(p=>onOutline(oldHook,p)))continue;
   const j=state.order.findIndex((region,k)=>k!==i&&!locked.has(k)&&[missing.lo,missing.hi].every(p=>onOutline(state.result.raw[region],p)));
   if(j<0||!state.result.medians[state.order[j]])continue;
   const oldOther=state.result.raw[state.order[j]];
   const outward=missing.lo[0]<kept.lo[0]?-1:1;
   const beyond=[missing.lo[0]+outward*12,(missing.lo[1]+missing.hi[1])/2];
   const top=Math.min(missing.hi[1],kept.hi[1]),bottom=Math.max(missing.lo[1],kept.lo[1]);
   const cx=(missing.lo[0]+kept.lo[0])/2;
   const above=[cx,top+12],below=[cx,bottom-12];
   if(top-bottom<8||!within(ink,[cx,(top+bottom)/2]))continue;
   if(!within(polygons(oldOther),beyond)||within(polygons(oldHook),beyond))continue;
   if(!within(polygons(oldOther),above)||!within(polygons(oldOther),below))continue;
   const cuts=[...state.bridges,missing.b,[missing.lo,kept.lo],[missing.hi,kept.hi]];
   const trial=replaceCrossing(input,state,entry,[i,j],cuts,beyond,above,below);
   if(trial)return trial;
  }
 }
 return null;
}
