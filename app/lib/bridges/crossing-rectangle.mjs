// 横被另一笔穿过时（力、为 的撇，戋 的斜钩，也 的竖、竖弯钩……），原生切分给出跨越横带的两条竖桥，
// 桥搜索常只保留一条，把横的外段并入穿过的笔画。这里在最终切分上按几何补回缺失的竖桥，
// 并沿横的上下边补齐交叉矩形，让横与穿过的笔画各自完整穿过交叉区（两区域在矩形内重叠），
// 其余笔画逐字不变；一处以上交叉循环处理。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {extract,endpointsFor} from '../bridge-core.mjs';
import {defaultReversed,distance} from './shared.mjs';
import {hasMisassignedCrossing} from './crossing-ownership.mjs';

const same=(a,b)=>distance(a,b)<0.05;
const sameBridge=(a,b)=>a.every(p=>b.some(q=>same(p,q)));
const polygons=path=>tool.svg.convertSVGPathToPaths(path).map(p=>tool.svg.getPolygonApproximation(p,4));
const within=(polys,point)=>polys.filter(poly=>tool.svg.polygonContainsPoint(poly,point)).length%2===1;
const onOutline=(path,point)=>tool.svg.convertSVGPathToPaths(path).flat().some(s=>same(s.start,point)||same(s.end,point));

function replaceCrossing(input,state,entry,slots,cuts,beyond,above,below,center){
 const split=extract(input,cuts);
 if(split.raw.length!==entry.count||split.log.some(l=>l.cls==='error')||split.medians.some(m=>!m))return null;
 const [i,j]=slots;
 const order=state.order.map((region,k)=>k===i||k===j?-1:split.raw.indexOf(state.result.raw[region]));
 if(order.some((r,k)=>r<0&&k!==i&&k!==j))return null;
 const used=new Set(order.filter(r=>r>=0));
 const regions=split.raw.flatMap((_,k)=>used.has(k)?[]:[k]);
 if(regions.length!==2)return null;
 const contains=(region,p)=>within(polygons(split.raw[region]),p);
 // 横的外段回到横主人，穿过它的笔画在横带上下保持连续且不再携带横的外段，两区域都在交叉区内重叠。
 const bar=regions.find(k=>contains(k,beyond)&&contains(k,center)),crossing=regions.find(k=>k!==bar);
 if(bar===undefined||crossing===undefined||contains(crossing,beyond)||!contains(crossing,above)||!contains(crossing,below)||!contains(crossing,center))return null;
 const keep=[state.result.medians[state.order[i]][0],state.result.medians[state.order[i]].at(-1)];
 // 穿过笔画被并入横外段时，旧中线会沿横段延伸；只核对离横带中心最远的采样点（笔画真正的另一端）仍属于它。
 const line=state.result.medians[state.order[j]];
 const far=line.reduce((a,p)=>distance(p,center)>distance(a,center)?p:a,line[0]);
 if(!keep.every(p=>contains(bar,p))||!contains(crossing,far))return null;
 order[i]=bar;order[j]=crossing;
 const reversed=[];
 for(const [k,region] of order.entries())if(k!==i&&k!==j)reversed[region]=state.reversed[state.order[k]];
 for(const [k,region] of [[i,bar],[j,crossing]]){
  const old=state.result.medians[state.order[k]];
  reversed[region]=defaultReversed(entry.sequence[k][0],split.medians[region],state.reversed[state.order[k]]?[...old].reverse():old);
 }
 return {bridges:cuts,result:split,order,reversed};
}

export function restoreCrossingRectangles(input,entry,state,locked,afterCrossingRepair=false){
 // 横竖交叉错切先交给后续 crossing 修复（结果相同，只是路径不同）；只有在它未能修好时（afterCrossingRepair）才在这里补。
 const glyph={char:input.char,strokes:state.order.map(i=>state.result.strokes[i]),medians:state.order.map(i=>state.result.medians[i]&&(state.reversed[i]?[...state.result.medians[i]].reverse():state.result.medians[i]))};
 if(!afterCrossingRepair&&hasMisassignedCrossing(glyph,entry.sequence))return null;
 const ink=polygons(input.path);
 const native=endpointsFor(input).bridges.map(b=>{const [lo,hi]=[...b].sort((p,q)=>p[1]-q[1]);return {b,lo,hi,h:hi[1]-lo[1]};})
  // 竖桥可随笔画收笔略斜（想 的木竖左缘 24px／31px），上限放宽到 26px。
  .filter(v=>v.h>=14&&v.h<=64&&Math.abs(v.hi[0]-v.lo[0])<=Math.max(v.h/2,26));
 let current=state,applied=0;
 for(let round=0;round<8;round++){
  const present=b=>current.bridges.some(c=>sameBridge(c,b));
  let trial=null;
  search:for(const [i,[feature]] of entry.sequence.entries()){
   if(!feature.startsWith('横')||locked.has(i)||!current.result.medians[current.order[i]])continue;
   const oldBar=current.result.raw[current.order[i]];
   for(const kept of native)for(const missing of native){
    if(kept===missing||!present(kept.b)||present(missing.b))continue;
    const width=Math.abs(missing.lo[0]-kept.lo[0]);
    if(width<20||width>160||Math.abs(missing.h-kept.h)>Math.max(6,kept.h*.25))continue;
    // 横可略向右上倾斜：两侧竖桥端点的高度差随横向距离放宽。
    if(Math.abs(missing.lo[1]-kept.lo[1])>width*.45||Math.abs(missing.hi[1]-kept.hi[1])>width*.45)continue;
    if(![kept.lo,kept.hi].every(p=>onOutline(oldBar,p)))continue;
    const j=current.order.findIndex((region,k)=>k!==i&&!locked.has(k)&&current.result.medians[current.order[k]]&&[missing.lo,missing.hi].every(p=>onOutline(current.result.raw[region],p)));
    if(j<0)continue;
    const oldOther=current.result.raw[current.order[j]];
    const outward=missing.lo[0]<kept.lo[0]?-1:1;
    const top=Math.min(missing.hi[1],kept.hi[1]),bottom=Math.max(missing.lo[1],kept.lo[1]);
    const cx=(missing.lo[0]+kept.lo[0])/2,cy=(top+bottom)/2;
    const beyond=[missing.lo[0]+outward*12,(missing.lo[1]+missing.hi[1])/2];
    const above=[cx,top+12],below=[cx,bottom-12];
    if(top-bottom<8||!within(ink,[cx,cy]))continue;
    if(!within(polygons(oldOther),beyond)||within(polygons(oldBar),beyond))continue;
    if(!within(polygons(oldOther),above)||!within(polygons(oldOther),below))continue;
    const cuts=[...current.bridges,missing.b,[missing.lo,kept.lo],[missing.hi,kept.hi]];
    const next=replaceCrossing(input,current,entry,[i,j],cuts,beyond,above,below,[cx,cy],{x0:Math.min(missing.lo[0],kept.lo[0]),x1:Math.max(missing.lo[0],kept.lo[0]),cy:(top+bottom)/2,h:Math.max(missing.h,kept.h)});
    if(next){trial=next;break search;}
   }
   // 穿过横的笔画只剩横带一侧的段落，另一侧的笔头并进了横（想、犬、蠢 的木竖笔头）时，原生两条竖桥都不在最终桥集里：
   // 竖桥上端在横的轮廓、下端在那一笔的轮廓，按同样的交叉矩形补回，让这一笔带着笔头穿过横带，横保持完整。
   for(const a of native)for(const b of native){
    if(a===b||present(a.b)||present(b.b))continue;
    const width=Math.abs(a.lo[0]-b.lo[0]);
    if(width<20||width>160||Math.abs(a.h-b.h)>Math.max(6,a.h*.25))continue;
    if(Math.abs(a.lo[1]-b.lo[1])>width*.45||Math.abs(a.hi[1]-b.hi[1])>width*.45)continue;
    if(![a.hi,b.hi].every(p=>onOutline(oldBar,p)))continue;
    const j=current.order.findIndex((region,k)=>k!==i&&!locked.has(k)&&current.result.medians[current.order[k]]&&[a.lo,b.lo].every(p=>onOutline(current.result.raw[region],p)));
    if(j<0)continue;
    const oldOther=current.result.raw[current.order[j]];
    const top=Math.min(a.hi[1],b.hi[1]),bottom=Math.max(a.lo[1],b.lo[1]);
    const cx=(a.lo[0]+b.lo[0])/2,cy=(top+bottom)/2;
    if(top-bottom<8||!within(ink,[cx,cy]))continue;
    const above=[cx,top+12],below=[cx,bottom-12];
    // 笔头此刻在横的区域里，横带以下的一段在那穿过它的笔画里；横本身完整，取横中线延伸较长的一侧作 beyond。
    if(!within(polygons(oldBar),above)||!within(polygons(oldOther),below))continue;
    const line=current.result.medians[current.order[i]];
    const outward=!line||Math.abs(line[0][0]-cx)>=Math.abs(line.at(-1)[0]-cx)?(line&&line[0][0]<cx?-1:1):(line.at(-1)[0]<cx?-1:1);
    const beyond=[cx+outward*(width/2+12),cy];
    if(!within(polygons(oldBar),beyond)||within(polygons(oldOther),beyond))continue;
    const extra=[[a.hi,b.hi],[a.lo,b.lo]].filter(c=>!present(c));
    const cuts=[...current.bridges,a.b,b.b,...extra];
    const next=replaceCrossing(input,current,entry,[i,j],cuts,beyond,above,below,[cx,cy]);
    if(next){trial=next;break search;}
   }
  }
  if(!trial)break;
  current=trial;applied++;
 }
 return applied?current:null;
}
