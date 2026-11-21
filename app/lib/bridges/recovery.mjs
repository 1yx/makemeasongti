// 桥搜索恢复：笔数不符时用参考中线或骨架引导，beam=3，最多 256 次尝试。
// 找到首个方案后继续搜索 64 次以探索更优桥组合（如井字格）。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {endpointsFor,mediansFor} from '../bridge-core.mjs';
import {distance,bounds,fit,cloudCost,resample,bridgeKey} from './shared.mjs';

export function recoverBridge(input,bridges,reference,count,preserved=[],skeletonGuide=null,protectedPoints=null,preferredCuts=[]){
 const paths=tool.svg.convertSVGPathToPaths(input.path),polygons=paths.map(p=>tool.svg.getPolygonApproximation(p,8));
 const box=bounds(paths.flatMap(p=>p.flatMap(s=>[s.start,s.end])));
 const guide=reference&&reference.medians.length===count
  ?reference.medians.map(m=>resample(fit(m,bounds(reference.medians.flat()),box)))
  :skeletonGuide?.map(resample);
 if(!guide)return null;
 const endpoints=endpointsFor(input).endpoints,key=bridgeKey;
 const touchesProtected=bridge=>protectedPoints?.size&&bridge.some(point=>protectedPoints.has(point.join(',')));
 const existing=new Set([...bridges.map(key),...paths.flatMap(p=>p.map(s=>key([s.start,s.end])))]),options=[];
 for(let i=0;i<endpoints.length;i++)for(let j=i+1;j<endpoints.length;j++){
  const a=endpoints[i],b=endpoints[j],bridge=[a.point,b.point],length=distance(...bridge);
  if(touchesProtected(bridge)||!(a.corner||b.corner)||a.index[0]!==b.index[0]||length<4||length>160||existing.has(key(bridge)))continue;
  const inside=Array.from({length:7},(_,k)=>bridge[0].map((v,d)=>v+(bridge[1][d]-v)*(k+1)/8)).every(p=>polygons.filter(poly=>tool.svg.polygonContainsPoint(poly,p)).length%2===1);
  if(inside)options.push({bridge,length});
 }
 const cutDistance=bridge=>Math.min(...preferredCuts.map(([a,b])=>Math.min(
  distance(bridge[0],a)+distance(bridge[1],b),distance(bridge[0],b)+distance(bridge[1],a))));
 if(preferredCuts.length)for(const option of options)option.preference=cutDistance(option.bridge);
 const byPriority=(a,b)=>(a.preference??a.length)-(b.preference??b.length);
 const local=options.sort(byPriority).slice(0,64).map(x=>x.bridge);
 const signature=bs=>bs.map(key).sort().join(';'),seen=new Set([signature(bridges)]);
 const medianCache=new Map();
 let attempts=0,best=null,frontier=[{bridges,preserve_bridges:preserved,n:tool.stroke_extractor.getStrokes(input.path,bridges).strokes.length}],foundAt=0;
 while(frontier.length&&attempts<256){
  const next=[];
  for(const state of frontier){
   const active=new Set(state.bridges.map(key));
   const rank=[...state.bridges.keys()].filter(i=>!touchesProtected(state.bridges[i])).sort((a,b)=>distance(...state.bridges[a])-distance(...state.bridges[b]));
   const removes=rank.map(i=>state.bridges.filter((_,j)=>j!==i));
   const adds=local.filter(b=>!active.has(key(b))).slice(0,16).map(b=>[...state.bridges,b]);
   const pairs=[];for(let i=0;i<rank.length;i++)for(let j=i+1;j<rank.length;j++)pairs.push([rank[i],rank[j]]);
   pairs.sort((p,q)=>distance(...state.bridges[p[0]])+distance(...state.bridges[p[1]])-distance(...state.bridges[q[0]])-distance(...state.bridges[q[1]]));
   const pairRemoves=state.n-count>=2?pairs.slice(0,24).map(([i,j])=>state.bridges.filter((_,k)=>k!==i&&k!==j)):[];
   const pairAdds=count-state.n>=2?adds.slice(0,6).flatMap((a,i)=>adds.slice(i+1,6).map(b=>[...state.bridges,a.at(-1),b.at(-1)])):[];
   const swaps=removes.slice(0,8).flatMap(r=>adds.slice(0,4).map(a=>[...r,a.at(-1)])).slice(0,16);
   const swapSigs=new Set(swaps.map(s=>signature(s)));
   const edits=[...(state.n>count?removes:adds).slice(0,24),...pairRemoves,...pairAdds,...swaps];
   for(const bs of edits){
    const sig=signature(bs);if(seen.has(sig))continue;if(attempts>=256)break;seen.add(sig);attempts++;
    try{
     const cuts=new Set(bs.map(key)),preserve_bridges=[...state.preserve_bridges.filter(b=>cuts.has(key(b))),...bs.filter(b=>!active.has(key(b)))];
     const extracted=tool.stroke_extractor.getStrokes(input.path,bs),n=extracted.strokes.length;
     if(!n||extracted.log.some(l=>l.cls==='error')||Math.abs(n-count)>=Math.abs(state.n-count)&&!swapSigs.has(sig))continue;
     const medians=mediansFor(extracted.strokes,medianCache);if(medians.some(m=>!m))continue;
     const cost=guide.map(a=>medians.map(b=>cloudCost(a,resample(b))));
     if(n===count){
      const order=[...new tool.Hungarian(cost.map(r=>r.map(v=>-v))).x_match],scores=order.map((j,i)=>cost[i][j]);
      const added=bs.filter(b=>!existing.has(key(b))),score=scores.reduce((a,b)=>a+b,0)/count+added.reduce((s,b)=>s+distance(...b)*.05,0);
      if(Math.max(...scores)<=128&&(!best||score<best.score))best={bridges:bs,preserve_bridges,guide,order,scores,score};
     }else{
      const score=cost.reduce((s,row)=>s+Math.min(...row),0)/count+medians.reduce((sum,_,j)=>sum+Math.min(...cost.map(row=>row[j])),0)/n;
      next.push({bridges:bs,preserve_bridges,n,score});
     }
    }catch{}
   }
  }
  if(best){
   if(!foundAt)foundAt=attempts;
   if(attempts-foundAt>=64)break;
  }
  frontier=next.sort((a,b)=>Math.abs(a.n-count)-Math.abs(b.n-count)||a.score-b.score).slice(0,3);
 }
 return best?{...best,attempts,resolved:true}:{attempts,resolved:false,reason:attempts>=256?'search_budget_exhausted':'no_reliable_bridge_candidate'};
}
