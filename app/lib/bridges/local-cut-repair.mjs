// Compare neighbouring cut configurations when the count is already right.
// Unchanged regions retain their slots and confirmed component cuts are locked.
import {nativeCrossingGrid} from './grid-template.mjs';
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {endpointsFor,extract,mediansFor} from '../bridge-core.mjs';
import {bounds,bridgeKey,defaultReversed,distance,fit,resample} from './shared.mjs';
import {hasRetracedSeam,hasThinTail,inkDifference} from './ink-coverage.mjs';
import {enclosureCornerCandidates,hasFoldedEnclosure,cornerOwned} from './enclosure-corner-cuts.mjs';
import {foldPenalty} from './stroke-geometry.mjs';
import {matchRegions, pathKey} from './region-identity.mjs';

function alternatives(input,cuts,{cornerOnly=false,corners:enclosures=[]}={}){
 if(cornerOnly){
  // 只试包围角部的换刀：补角刀 P–Q，同时去掉现有的一条刀（拆开折笔的那种），区数不变。
  const trials=[];
  for(const c of enclosures)for(const bridge of cuts)trials.push([...cuts.filter(b=>b!==bridge),c.cut]);
  return trials;
 }
 const paths=tool.svg.convertSVGPathToPaths(input.path);
 const edges=new Set(paths.flat().map(s=>bridgeKey([s.start,s.end])));
 const polygons=paths.map(p=>tool.svg.getPolygonApproximation(p,4));
 const corners=endpointsFor(input).endpoints.filter(e=>e.corner);
 const active=new Set(cuts.map(bridgeKey)),options=[];
 for(const [i,a] of corners.entries())for(const b of corners.slice(i+1)){
  const cut=[a.point,b.point],key=bridgeKey(cut),length=distance(...cut);
  if(length<5||length>125||active.has(key)||edges.has(key))continue;
  if(![.15,.5,.85].every(t=>{
   const p=cut[0].map((v,k)=>v+t*(cut[1][k]-v));
   return polygons.filter(poly=>tool.svg.polygonContainsPoint(poly,p)).length%2===1;
  }))continue;
  options.push(cut);
 }
 const trials=cuts.map((_,i)=>cuts.filter((_,j)=>j!==i));
 // Completing a four-sided crossing can return the entire stem to its
 // stroke, even when its middle was previously joined to a horizontal.
 const grid=nativeCrossingGrid(input,cuts,true);
 if(grid){
  trials.push(grid);
  const delta=grid.filter(b=>!active.has(bridgeKey(b)));
  while(delta.length){
   const group=[delta.pop()],points=new Set(group[0].map(String));
   for(let i=0;i<group.length;i++)for(let j=delta.length-1;j>=0;j--){
    if(delta[j].some(p=>points.has(String(p)))){
     const [b]=delta.splice(j,1);group.push(b);b.forEach(p=>points.add(String(p)));
    }
   }
   const keys=new Set(grid.map(bridgeKey));
   trials.push([...cuts.filter(b=>keys.has(bridgeKey(b))||!b.every(p=>points.has(String(p)))),...group]);
  }
 }
 for(const cut of options){
  const ends=cut.map(String);
  trials.push([...cuts,cut]);
  for(const bridge of cuts.filter(b=>b.some(p=>ends.includes(String(p)))))
   trials.push([...cuts.filter(b=>b!==bridge),cut]);
 }
 // 包围角部（厂·广·尸·疒·户 顶横与撇头连成一面）：角刀的两端没有现有刀，补刀后须去掉任意一条拆开折笔的刀才能保持区数。
 for(const c of enclosureCornerCandidates(input,cuts))for(const bridge of cuts)trials.push([...cuts.filter(b=>b!==bridge),c.cut]);
 return trials;
}

function trajectoryCost(expected,points){
 const errors=expected.map((p,i)=>distance(p,points[i]));
 return errors.reduce((s,v)=>s+v,0)/errors.length+(errors[0]+errors.at(-1))/3;
}
// 两个区域是否同一块：轮廓键相同，或按轮廓身份近似匹配（边界顶点挪动几个单位以内）。
const sameRegion=(a,b)=>a===b||pathKey(a)===pathKey(b)||matchRegions([a],[b]).map[0]===0;

export function refineLocalCuts(input,entry,initial,reference,guide,locked,{cornerOnly=false}={}){
 const source=reference?.medians?.length===entry.count?reference.medians:guide;
 if(source?.length!==entry.count||source.some(m=>m.length<2))return null;
 const box=bounds(tool.svg.convertSVGPathToPaths(input.path).flat().map(s=>s.start));
 const from=bounds(source.flat()),guides=source.map(line=>resample(fit(line,from,box)));
 const nameCost=(slot,line)=>{
  if(!cornerOnly)return 0;
  const feature=entry.sequence[slot][0];
  if(feature==='横折钩'){
   // 撇头的小钩同样有转折，但横折钩必须有从左向右的上横臂。
   const [x0,y0,x1,y1]=bounds(line);
   const upper=line.filter(p=>p[1]>=y1-(y1-y0)*0.2);
   const span=upper.length?bounds(upper):null;
   if(span&&span[2]-span[0]<(x1-x0)*0.4)return 180;
  }
  return foldPenalty(feature,line);
 };
 const cache=new Map(),sections=new Map(),seen=new Set();
 const native=cuts=>tool.stroke_extractor.getStrokes(input.path,cuts);
 let state=initial;
 for(let pass=0;pass<3;pass++){
  const base=native(state.bridges).strokes;
  if(base.length!==entry.count)break;
  const current=state.order.map((j,i)=>{
   const m=state.result.medians[j],line=resample(state.reversed[j]?[...m].reverse():m);
   return line.length===guides[i].length?trajectoryCost(guides[i],line)+nameCost(i,m):Infinity;
  });
  const corners=cornerOnly?enclosureCornerCandidates(input,state.bridges,{terminal:hasFoldedEnclosure(entry)}):[];
  const proposals=[];
  for(const cuts of alternatives(input,state.bridges,{cornerOnly,corners})){
   const key=cuts.map(bridgeKey).sort().join(';');
   if(seen.has(key))continue;
   seen.add(key);
   const candidate=native(cuts),paths=candidate.strokes;
   if(paths.length!==base.length||candidate.log.some(e=>e.cls==='error'))continue;
   const corner=corners.find(c=>cuts.includes(c.cut));
   if(corner&&!cornerOwned(paths,corner).ok)continue;
   // 旧区域到新区域的对应按轮廓身份（键精确匹配，边界顶点挪动时按质心／包围盒近似），不再按路径字符串原样查找。
   const identity=matchRegions(base,paths).map;
   const order=state.order.map(j=>identity[j]);
   // 重切可改变折段的归属；旧横折若只拿到直线，保留它的槽位会锁死错误对应。
   if(cornerOnly)for(const [slot,region] of state.order.entries()){
    if(!locked.has(slot)&&nameCost(slot,state.result.medians[region]))order[slot]=-1;
   }
   // 被分到横折槽的长竖可能带有衬尖，单靠折角罚分认不出来。
   // 换角刀已使原竖槽失去区域时，把这个缺少上横臂的折槽一起交给重排。
   if(corner&&order.some((j,i)=>j<0&&entry.sequence[i][0]==='竖')){
    for(const [slot,j] of order.entries()){
     if(j<0||locked.has(slot)||entry.sequence[slot][0]!=='横折')continue;
     const line=state.result.medians[state.order[slot]], [left,bottom,right,top]=bounds(line);
     const upper=line.filter(p=>p[1]>top-(top-bottom)*.2), arm=bounds(upper);
     if(right-left<(top-bottom)*.35&&arm[2]-arm[0]<(top-bottom)*.25)order[slot]=-1;
    }
   }
   const slots=order.flatMap((j,i)=>j<0?[i]:[]);
   if(!slots.length||slots.length>4||slots.some(i=>locked.has(i))||slots.every(i=>current[i]<52))continue;
   const regions=paths.flatMap((_,j)=>order.includes(j)?[]:[j]);
   if(regions.length!==slots.length)continue;
   const lines=mediansFor(regions.map(j=>paths[j]),cache);
   if(lines.some(m=>!m||m.length<2))continue;
   const directions=slots.map(i=>lines.map(m=>defaultReversed(entry.sequence[i][0],m,guides[i])));
   const costs=slots.map((i,k)=>lines.map((m,t)=>{
    const samples=resample(directions[k][t]?[...m].reverse():m);
    return samples.length===guides[i].length?trajectoryCost(guides[i],samples)+nameCost(i,m):1e5;
   }));
   const match=new tool.Hungarian(costs.map(row=>row.map(v=>-v))).x_match;
   const gains=slots.map((i,k)=>current[i]-costs[k][match[k]]);
   // 参考字形的折段长度可以不同；只有横臂、撇身和角块归属正确，
   // 且每个受影响槽位都大幅改善时，才放宽绝对距离上限。
   const confirmedCorner=corner&&Math.min(...gains)>100;
   const reliableCosts=slots.every((slot,k)=>{
    const cost=costs[k][match[k]];
    return cost<=180||(confirmedCorner&&(cost<=220||cost<=current[slot]*0.55));
   });
   // 折钩与同部件相邻撇互占时，允许撇回到原属笔身；须以消除
   // 折笔名形矛盾、两笔合计改善及横臂归属验证来佐证。
   const correctedFold=slots.find((slot,k)=>corner&&nameCost(slot,state.result.medians[state.order[slot]])>0&&
    nameCost(slot,lines[match[k]])===0&&gains[k]>100);
   const paired=correctedFold!==undefined&&slots.every((slot,k)=>{
    const peer=Math.abs(slot-correctedFold)===1&&entry.sequence[slot][1]===entry.sequence[correctedFold][1];
    return costs[k][match[k]]<=200&&(gains[k]>=-6||(peer&&gains[k]>=-40));
   });
   if(Math.max(...gains)<30||(!paired&&(gains.some(v=>v< -6)||!reliableCosts)))continue;
   const gain=gains.reduce((s,v)=>s+v,0);
   const reversed=Array(order.length);
   for(const [i,j] of order.entries())if(j>=0)reversed[j]=state.reversed[state.order[i]];
   slots.forEach((i,k)=>{order[i]=regions[match[k]];reversed[order[i]]=directions[k][match[k]];});
   proposals.push({bridges:cuts,order,reversed,gain,slots});
  }
  const loss=inkDifference(input.path,state.result.raw,sections);
  let chosen=null;
  for(const proposal of proposals.sort((a,b)=>b.gain-a.gain)){
   const result=extract(input,proposal.bridges);
   if(result.raw.length!==entry.count||result.log.some(e=>e.cls==='error')||result.medians.some(m=>!m)||
    proposal.slots.some(i=>hasRetracedSeam(result.raw[proposal.order[i]])||hasThinTail(result.raw[proposal.order[i]],sections))||
    state.order.some((j,i)=>!proposal.slots.includes(i)&&!sameRegion(state.result.raw[j],result.raw[proposal.order[i]]))||
    inkDifference(input.path,result.raw,sections)>loss+1)continue;
   chosen={...proposal,result};break;
  }
  if(!chosen)break;
  state=chosen;
 }
 return state===initial?null:state;
}

// On a human-rejected candidate correct counts can hide two compensating
// split errors on different ink islands. Reconstruct islands jointly, then
// compare their assigned, directed strokes against the incumbent.
export function compareCorrespondence(entry,result,guide,locked,previous=null){
 const lines=result.medians.map(resample);
 const costs=guide.map((g,i)=>lines.map((line,j)=>{
  if(locked.has(i)&&locked.get(i)!==result.raw[j])return 1e5;
  if(line.length!==g.length)return 1e5;
  const reverse=previous?previous.reversed[j]:defaultReversed(entry.sequence[i][0],result.medians[j],g);
  return trajectoryCost(g,reverse?[...line].reverse():line);
 }));
 const order=previous?.order??new tool.Hungarian(costs.map(row=>row.map(v=>-v))).x_match;
 const scores=order.map((j,i)=>costs[i][j]);
 const reversed=Array(order.length);
 order.forEach((j,i)=>{reversed[j]=defaultReversed(entry.sequence[i][0],result.medians[j],guide[i]);});
 return {order,reversed,scores};
}

export function undirectedTrajectory(a,b){
 if(a.length!==b.length)return 1e5;
 return Math.min(trajectoryCost(b,a),trajectoryCost(b,[...a].reverse()))*.65;
}
