// Resolve a native rectangular counter using the three consecutive strokes
// of 口. Keep its right elbow on the fold and its bottom edge on the horizontal.
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {extract,endpointsFor} from '../bridge-core.mjs';
import {bounds,bridgeKey,defaultReversed} from './shared.mjs';

export function repairRectangularCounters(input,entry,current,locked){
 const starts=entry.sequence.flatMap(([f],i)=>f==='竖'&&entry.sequence[i+1]?.[0]==='横折'&&
  entry.sequence[i+2]?.[0]==='横'&&[i,i+1,i+2].every(k=>!locked.has(k))?[i]:[]);
 if(!starts.length)return null;
 const contours=tool.svg.convertSVGPathToPaths(input.path);
 const ends=endpointsFor(input).endpoints.map(e=>e.point);
 let state=current;
 for(const path of contours){
  if(path.length!==4||path.some(s=>s.control||s.start[0]!==s.end[0]&&s.start[1]!==s.end[1]))continue;
  const [l,b,r,t]=bounds(path.map(s=>s.start));
  if(r-l<36||t-b<36)continue;
  const bottom=contours.flat().find(s=>!s.control&&s.start[1]===s.end[1]&&s.start[1]<b-12&&s.start[1]>b-54&&
   Math.min(s.start[0],s.end[0])===l&&Math.max(s.start[0],s.end[0])===r);
  if(!bottom)continue;
  const low=bottom.start[1],width=b-low;
  const shoulder=ends.filter(([x,y])=>Math.abs(x-l)<width/2&&Math.abs(y-t-width)<5)
   .sort((a,b)=>Math.abs(a[0]-l)-Math.abs(b[0]-l))[0];
  if(!shoulder)continue;
  const points=path.map(s=>s.start).concat([bottom.start,bottom.end,shoulder]);
  const attached=new Set(points.map(String));
  const cuts=state.bridges.filter(c=>!c.some(p=>attached.has(String(p))));
  cuts.push([[l,t],shoulder],[[l,b],[l,low]],[[r,b],[r,low]]);
  const keys=new Set(state.bridges.map(bridgeKey));
  if(cuts.length===keys.size&&cuts.every(c=>keys.has(bridgeKey(c))))continue;
  const split=extract(input,cuts);
  if(split.raw.length!==entry.count||split.log.some(e=>e.cls==='error')||!split.medians.every(Boolean))continue;
  for(const first of starts){
   const order=state.order.map(j=>split.raw.indexOf(state.result.raw[j]));
   if(order.some((j,i)=>j<0&&(i<first||i>first+2)))continue;
   const available=split.raw.flatMap((_,j)=>order.some((k,i)=>k===j&&(i<first||i>first+2))?[]:[j]);
   if(available.length!==3)continue;
   const horizontal=available.find(j=>{
    const [x0,y0,x1,y1]=bounds(split.medians[j]);
    return Math.abs(x0-l)<width&&Math.abs(x1-r)<width&&y0>=low-3&&y1<=b+3;
   });
   const vertical=available.find(j=>{
    const [x0,y0,x1,y1]=bounds(split.medians[j]);
    return x0>l-4*width&&x1<l+width/2&&y0<b+width&&y1>t-width;
   });
   const fold=available.find(j=>j!==horizontal&&j!==vertical);
   if(new Set([horizontal,vertical,fold]).size!==3||horizontal===undefined||vertical===undefined||fold===undefined)continue;
   const line=split.medians[fold];
   const oriented=defaultReversed('横折',line,[[l,t],[r,b]])?[...line].reverse():line;
   if(Math.abs(oriented[0][0]-l)>width||Math.abs(oriented[0][1]-t)>2*width||
      !oriented.some(p=>p[0]>r-width&&p[1]>t-width)||oriented.at(-1)[1]>b+width/2)continue;
   order.splice(first,3,vertical,fold,horizontal);
   const reversed=Array(order.length);
   order.forEach((j,i)=>{reversed[j]=i>=first&&i<=first+2
    ?defaultReversed(entry.sequence[i][0],split.medians[j],[[l,t],[r,b]])
    :state.reversed[state.order[i]];});
   state={result:split,bridges:cuts,order,reversed};break;
  }
 }
 return state===current?null:state;
}

// Two stacked counters can share the vertical arm of one 横折. Complete
// the crossing on that arm together with the terminal cut of the bottom row.
export function repairStackedCounters(input,entry,state,locked){
 const starts=entry.sequence.flatMap(([f],i)=>f==='横折'&&entry.sequence[i+1]?.[0]==='横'&&entry.sequence[i+2]?.[0]==='横'&&
  [i,i+1,i+2].every(k=>!locked.has(k))?[i]:[]);
 if(!starts.length)return null;
 const paths=tool.svg.convertSVGPathToPaths(input.path),edges=paths.flat();
 const holes=paths.filter(p=>p.length===4&&p.every(s=>!s.control&&(s.start[0]===s.end[0]||s.start[1]===s.end[1])))
  .map(p=>bounds(p.map(s=>s.start)));
 const ends=endpointsFor(input).endpoints.map(e=>e.point);
 for(const [left,bottom,x,lower] of holes)for(const [l,upper,right,top] of holes){
  const h=upper-lower;
  if(left!==l||right!==x||h<12||h>50||lower-bottom<h||top-upper<h)continue;
  const wall=ends.find(([u,v])=>v===lower&&u>x+12&&u<x+110&&ends.some(([a,b])=>a===u&&b===upper));
  const foot=ends.find(([u,v])=>u===x&&Math.abs(bottom-v-h)<5&&
   edges.some(s=>s.start[1]===v&&s.end[1]===v&&[s.start[0],s.end[0]].includes(x)&&Math.min(s.start[0],s.end[0])<=l));
  if(!wall||!foot)continue;
  const w=wall[0],additions=[[[x,upper],[x,lower]],[[w,upper],wall],[[x,upper],[w,upper]],[[x,lower],wall],[[x,bottom],foot]];
  const cuts=[...new Map([...state.bridges,...additions].map(c=>[bridgeKey(c),c])).values()];
  if(cuts.length===state.bridges.length)continue;
  const split=extract(input,cuts);
  if(split.raw.length!==entry.count||split.log.some(e=>e.cls==='error')||split.medians.some(m=>!m))continue;
  for(const first of starts){
   const order=state.order.map(j=>split.raw.indexOf(state.result.raw[j]));
   if(order.some((j,i)=>j<0&&(i<first||i>first+2)))continue;
   const regions=split.medians.flatMap((_,j)=>order.some((n,i)=>n===j&&(i<first||i>first+2))?[]:[j]);
   const assigned=[];
   for(const [b,t] of [[lower,upper],[foot[1],bottom]]){
    assigned.push(regions.find(j=>{const [a,y,z,v]=bounds(split.medians[j]);return a<left&&z>=x-h&&y>b-h/2&&v<t+h/2;}));
   }
   const fold=regions.find(j=>!assigned.includes(j)),line=split.medians[fold];
   if(!line||assigned.includes(undefined)||new Set(assigned).size!==2)continue;
   const guide=[[left,top],[x,bottom]],rev=defaultReversed('横折',line,guide),m=rev?[...line].reverse():line;
   if(m[0][0]>left||m[0][1]<top-h||m.at(-1)[1]>bottom+h||m.at(-1)[0]<x-h)continue;
   order.splice(first,3,fold,...assigned);
   const reversed=[];
   order.forEach((j,i)=>{reversed[j]=i>=first&&i<=first+2?defaultReversed(entry.sequence[i][0],split.medians[j],guide):state.reversed[state.order[i]];});
   return {bridges:cuts,result:split,order,reversed};
  }
 }
 return null;
}
