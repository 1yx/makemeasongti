// 横被另一笔穿过时（力、为 的撇，戋 的斜钩，也 的竖、竖弯钩……），原生切分给出跨越横带的两条竖桥，
// 桥搜索常只保留一条，把横的外段并入穿过的笔画。这里在最终切分上按几何补回缺失的竖桥，
// 并沿横的上下边补齐交叉矩形，让横与穿过的笔画各自完整穿过交叉区（两区域在矩形内重叠），
// 其余笔画逐字不变；一处以上交叉循环处理。
// 竖被斜笔穿过时同理（化 的匕撇穿过竖弯钩），只是两条竖桥贴在竖的左右两缘、连接桥沿斜笔的两侧边缘。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {extract,endpointsFor} from '../bridge-core.mjs';
import {defaultReversed,distance,bounds} from './shared.mjs';
import {hasMisassignedCrossing} from './crossing-ownership.mjs';

// 返回给调用方的「已检测到错切、留给后续 crossing 修复」标记：后续修复若因中线后处理而没再检测到，调用方据此仍补一次。
export const DEFERRED=Symbol('deferred');
const same=(a,b)=>distance(a,b)<0.05;
const sameBridge=(a,b)=>a.every(p=>b.some(q=>same(p,q)));
const polygons=path=>tool.svg.convertSVGPathToPaths(path).map(p=>tool.svg.getPolygonApproximation(p,4));
const within=(polys,point)=>polys.filter(poly=>tool.svg.polygonContainsPoint(poly,point)).length%2===1;
const onOutline=(path,point)=>tool.svg.convertSVGPathToPaths(path).flat().some(s=>same(s.start,point)||same(s.end,point));
// 接口面会改写区域轮廓的顶点，原生切刀端点未必还是顶点：落在区域轮廓某条边附近（<2.5px）即算在轮廓上。
const nearOutline=(path,point)=>tool.svg.convertSVGPathToPaths(path).flat().some(s=>{const dx=s.end[0]-s.start[0],dy=s.end[1]-s.start[1],L=dx*dx+dy*dy||1;const t=Math.max(0,Math.min(1,((point[0]-s.start[0])*dx+(point[1]-s.start[1])*dy)/L));return Math.hypot(point[0]-s.start[0]-t*dx,point[1]-s.start[1]-t*dy)<2.5;});

// 交叉带的探测点：中心取两桥中点，上下探测点沿穿过笔画的轴线（两桥对应端点连线的方向）放到横带外 12px；
// 斜笔（拷 的撇穿考的长横，两条竖桥沿撇的两缘倾斜）时若仍在中心正上下方取点，会落到窄笔画之外。
function bandProbes(a,b){
 const lo=[(a.lo[0]+b.lo[0])/2,(a.lo[1]+b.lo[1])/2],hi=[(a.hi[0]+b.hi[0])/2,(a.hi[1]+b.hi[1])/2];
 let dx=hi[0]-lo[0],dy=hi[1]-lo[1];const n=Math.hypot(dx,dy)||1;dx/=n;dy/=n;
 if(dy<0){dx=-dx;dy=-dy;}
 const top=Math.min(a.hi[1],b.hi[1]),bottom=Math.max(a.lo[1],b.lo[1]);
 const cx=(lo[0]+hi[0])/2,cy=(top+bottom)/2;
 const along=y=>dy>1e-6?[cx+dx*(y-cy)/dy,y]:[cx,y];
 return {top,bottom,cx,cy,above:along(top+12),below:along(bottom-12)};
}

// 横主人自己的那一段须贴着交叉带：旧中线在横带高度上（上下各放宽 16）有采样点落在交叉带附近（横向 1.5 倍带宽内）。
const barTouchesBand=(line,cx,cy,width,top,bottom)=>!!line&&line.some(p=>p[1]>bottom-16&&p[1]<top+16&&Math.abs(p[0]-cx)<=width*1.5);

function replaceCrossing(input,state,entry,slots,cuts,beyond,above,below,center){
 // 两条桥在穿过笔画的收尖处共用一个端点时（获 的撇尖落在横的上缘），沿边缘的连接桥会缩成零长：零长切刀不围面积，
 // 留着却让上游 getStrokes 的断言抛出，整字 generation_failed。只在两端点完全相同时去掉；差一点的连接桥仍要留着闭合回路。
 cuts=cuts.filter(b=>b[0][0]!==b[1][0]||b[0][1]!==b[1][1]);
 const split=extract(input,cuts);
 if(split.raw.length!==entry.count||split.log.some(l=>l.cls==='error')||split.medians.some(m=>!m)){if(process.env.XG_DEBUG)console.error("[rc] replace fail 1");return null;}
 const probes=Array.isArray(beyond[0])?beyond:[beyond];
 const [i,j]=slots;
 const order=state.order.map((region,k)=>k===i||k===j?-1:split.raw.indexOf(state.result.raw[region]));
 // 交叉带补桥后，横的外侧一段可能从邻近笔画的区域里回到横（燃 的犬横左段曾并进夕的横撇）：
 // 路径对不上的槽位按其旧中线采样点在新切分里的归属重新对应，要求绝大多数点落在同一个新区。
 for(const k of order.keys()){
  if(order[k]>=0||k===i||k===j)continue;
  const line=state.result.medians[state.order[k]];
  if(!line){if(process.env.XG_DEBUG)console.error("[rc] replace fail 2");return null;}
  const hits=new Map();
  for(const point of line){const r=split.raw.findIndex(path=>within(polygons(path),point));if(r>=0)hits.set(r,(hits.get(r)||0)+1);}
  const best=[...hits.entries()].sort((a,b)=>b[1]-a[1])[0];
  if(process.env.XG_DEBUG)console.error("[rc] remap slot",k,entry.sequence[k][0],JSON.stringify(best),"of",line.length);
  if(!best||best[1]<line.length*.6){if(process.env.XG_DEBUG)console.error("[rc] replace fail 3");return null;}
  order[k]=best[0];
 }
 if(new Set(order.filter(r=>r>=0)).size!==order.length-2){if(process.env.XG_DEBUG)console.error("[rc] replace fail 4");return null;}
 const used=new Set(order.filter(r=>r>=0));
 const regions=split.raw.flatMap((_,k)=>used.has(k)?[]:[k]);
 if(regions.length!==2){if(process.env.XG_DEBUG)console.error("[rc] replace fail 5");return null;}
 const contains=(region,p)=>within(polygons(split.raw[region]),p);
 // 横的外段回到横主人，穿过它的笔画在横带上下保持连续且不再携带横的外段，两区域都在交叉区内重叠。
 const bar=regions.find(k=>probes.every(p=>contains(k,p))&&contains(k,center)),crossing=regions.find(k=>k!==bar);
 if(bar===undefined||crossing===undefined||probes.some(p=>contains(crossing,p))||!contains(crossing,above)||!contains(crossing,below)||!contains(crossing,center)){if(process.env.XG_DEBUG)console.error('[rc] replace fail 6',JSON.stringify({regions,bar,crossing,probes:probes.map(p=>regions.map(r=>contains(r,p))),above:regions.map(r=>contains(r,above)),below:regions.map(r=>contains(r,below)),center:regions.map(r=>contains(r,center))}));return null;}
 const keep=[state.result.medians[state.order[i]][0],state.result.medians[state.order[i]].at(-1)];
 // 穿过笔画被并入横外段时，旧中线会沿横段延伸；只核对离横带中心最远的采样点（笔画真正的另一端）仍属于它。
 const line=state.result.medians[state.order[j]];
 const far=line.reduce((a,p)=>distance(p,center)>distance(a,center)?p:a,line[0]);
 // 横被切成两段时，旧中线的内侧端点是切口而非笔端，只要求真正的外侧笔端落回横里。
 // 穿过笔画的旧中线沿横外段延伸时，离中心最远的采样点可能是横的尾端（诿 的竖并进了横右段）：此时以它的一个笔端落在穿过笔画里为准。
 const ends=[line[0],line.at(-1)];
 if(!keep.some(p=>contains(bar,p))||!(contains(crossing,far)||ends.some(p=>contains(crossing,p)))){if(process.env.XG_DEBUG)console.error("[rc] replace fail 7");return null;}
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
 if(!afterCrossingRepair&&hasMisassignedCrossing(glyph,entry.sequence))return DEFERRED;
 const ink=polygons(input.path);
 const native=endpointsFor(input).bridges.map(b=>{const [lo,hi]=[...b].sort((p,q)=>p[1]-q[1]);return {b,lo,hi,h:hi[1]-lo[1]};})
  // 竖桥可随笔画收笔略斜（想 的木竖左缘 24px／31px），上限放宽到 26px；斜笔穿过横时两条桥沿斜笔两缘倾斜（拷 的撇穿考的长横，31px／29px），放宽到 1.25 倍高度。
  .filter(v=>v.h>=14&&v.h<=64&&Math.abs(v.hi[0]-v.lo[0])<=Math.max(v.h*1.25,26));
 let current=state,applied=0;
 for(let round=0;round<8;round++){
  const present=b=>current.bridges.some(c=>sameBridge(c,b));
  let trial=null;
  search:for(const [i,[feature]] of entry.sequence.entries()){
   if(locked.has(i)||!current.result.medians[current.order[i]])continue;
   const oldBar=current.result.raw[current.order[i]];
   // 竖被斜笔穿过（化 的匕撇穿过竖弯钩）：原生切刀是竖左右两缘上的两条竖桥，桥搜索只保留一条时斜笔的另一段并进了竖。
   // 补回缺的那条，并沿斜笔的两侧边缘连起两桥的端点围成交叉矩形，竖与斜笔各自完整穿过交叉区；其余同横的情形。
   if(feature.startsWith('竖')){
    for(const kept of native)for(const missing of native){
     if(kept===missing||!present(kept.b)||present(missing.b))continue;
     const width=Math.abs(missing.lo[0]-kept.lo[0]);
     if(width<20||width>160||Math.abs(missing.h-kept.h)>Math.max(6,kept.h*.25))continue;
     // 斜笔可向左下倾斜：两桥端点的高度差随横向距离放宽。
     if(Math.abs(missing.lo[1]-kept.lo[1])>width||Math.abs(missing.hi[1]-kept.hi[1])>width)continue;
     if(![kept.lo,kept.hi].every(p=>onOutline(oldBar,p))||![missing.lo,missing.hi].every(p=>nearOutline(oldBar,p)))continue;
     // 斜笔贴着保留桥一侧的段落仍自成一区，另一段并进了竖。
     const j=current.order.findIndex((region,k)=>k!==i&&!locked.has(k)&&current.result.medians[current.order[k]]&&[kept.lo,kept.hi].every(p=>onOutline(current.result.raw[region],p)));
     if(j<0)continue;
     // 竖不可能穿过竖：贴着保留桥的是另一条竖时，说明对应已错，不在这里补。
     if(entry.sequence[j][0].startsWith('竖'))continue;
     const oldOther=current.result.raw[current.order[j]];
     const cx=(kept.lo[0]+missing.lo[0])/2,cy=(kept.lo[1]+kept.hi[1]+missing.lo[1]+missing.hi[1])/4;
     const top=Math.max(kept.hi[1],missing.hi[1]),bottom=Math.min(kept.lo[1],missing.lo[1]);
     if(top-bottom<8||!within(ink,[cx,cy]))continue;
     const beyond=[[cx,top+12],[cx,bottom-12]];
     const side=b=>[b.lo[0]+(b.lo[0]>cx?12:-12),(b.lo[1]+b.hi[1])/2];
     const near=side(kept),far=side(missing);
     if(!within(ink,far))continue;
     if(!within(polygons(oldOther),near)||within(polygons(oldBar),near))continue;
     if(!within(polygons(oldBar),far)||!beyond.every(p=>within(polygons(oldBar),p)))continue;
     const cuts=[...current.bridges,missing.b,[kept.lo,missing.lo],[kept.hi,missing.hi]];
     const next=replaceCrossing(input,current,entry,[i,j],cuts,beyond,near,far,[cx,cy]);
     if(next){
      if(process.env.XG_DEBUG)console.error('[rc] vertical bar',input.char,entry.sequence[i][0],entry.sequence[j][0],JSON.stringify(cuts.slice(current.bridges.length).map(b=>b.map(p=>p.map(Math.round)))));
      trial=next;break search;
     }
    }
    continue;
   }
   if(!feature.startsWith('横'))continue;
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
    const {top,bottom,cx,cy,above,below}=bandProbes(kept,missing);
    const beyond=[missing.lo[0]+outward*12,(missing.lo[1]+missing.hi[1])/2];
    if(top-bottom<8||!within(ink,[cx,cy]))continue;
    if(!within(polygons(oldOther),beyond)||within(polygons(oldBar),beyond))continue;
    if(!within(polygons(oldOther),above)||!within(polygons(oldOther),below))continue;
    // 交叉带此刻须归穿过的笔画，且横自己的那段贴着交叉带（旧中线在横带高度上有采样点落在交叉带附近）：
    // 那 的两条横被搜成残段、右段并进横折钩时，横折钩虽贴着切刀，它的中线不沿横带走，不能把它当横的主人。
    if(within(polygons(oldBar),[cx,cy])||!barTouchesBand(current.result.medians[current.order[i]],cx,cy,width,top,bottom))continue;
    const cuts=[...current.bridges,missing.b,[missing.lo,kept.lo],[missing.hi,kept.hi]];
    const next=replaceCrossing(input,current,entry,[i,j],cuts,beyond,above,below,[cx,cy],{x0:Math.min(missing.lo[0],kept.lo[0]),x1:Math.max(missing.lo[0],kept.lo[0]),cy:(top+bottom)/2,h:Math.max(missing.h,kept.h)});
    if(next){trial=next;break search;}
   }
   // 交叉两侧的切刀都在、但缺上下连接桥时，横带归穿过的笔画，横被切成左右两段（燃 的犬横被撇穿过）：
   // 左侧一条竖桥，右侧是斜笔边缘的一到两条桥；按高度最近的端点补连接桥，让横与穿过的笔画在交叉带内重叠、各自完整。
   for(const kept of native){
    if(!present(kept.b))continue;
    const side=native.filter(b=>b!==kept&&present(b.b)&&b.b.every(p=>p[0]>=kept.lo[0]+20&&p[0]<=kept.lo[0]+160&&Math.abs(p[1]-(kept.lo[1]+kept.hi[1])/2)<=70));
    if(!side.length)continue;
    const points=side.flatMap(b=>b.b);
    const nearest=p=>points.reduce((best,q)=>Math.abs(q[1]-p[1])<Math.abs(best[1]-p[1])?q:best,points[0]);
    const connectors=[[kept.lo,nearest(kept.lo)],[kept.hi,nearest(kept.hi)]].filter(c=>Math.abs(c[0][1]-c[1][1])<=40&&c[0][0]<c[1][0]).map(c=>[...c].sort((a,b)=>a[0]-b[0]));
    const fresh=connectors.filter(c=>!present(c));
    // 左侧切刀此刻在横的外侧一段上（那段可能并进了别的笔画），所以不要求它落在横自己的区域轮廓上。
    if(!fresh.length||![kept.lo,kept.hi].every(p=>nearOutline(oldBar,p)||current.result.raw.some(path=>nearOutline(path,p))))continue;
    const j=current.order.findIndex((region,k)=>k!==i&&!locked.has(k)&&current.result.medians[current.order[k]]&&points.some(p=>onOutline(current.result.raw[region],p)));
    if(j<0)continue;
    if(j<0)continue;
    const oldOther=current.result.raw[current.order[j]];
    const far=Math.max(...points.map(p=>p[0]));
    const cx=(kept.lo[0]+far)/2,cy=(kept.lo[1]+kept.hi[1])/2;
    const top=Math.max(kept.hi[1],...points.map(p=>p[1])),bottom=Math.min(kept.lo[1],...points.map(p=>p[1]));
    if(top-bottom<8||!within(ink,[cx,cy]))continue;
    const beyond=[far+12,cy],above=[cx,top+12],below=[cx,bottom-12];
    // 横带此刻归穿过它的笔画（横的区域不含交叉带中心）；横的另一段在别的区域里。
    if(within(polygons(oldBar),[cx,cy]))continue;
    if(!within(polygons(oldOther),above)||!within(polygons(oldOther),below))continue;
    let cuts=[...current.bridges,...fresh];
    // 补桥后横的两段经横带合并，区域少一个：横的外侧端头原与邻近笔画（燃 的犬横左端挨着夕的横撇尾）连在一起，
    // 从追踪器给出而未采用的切刀里找回那一刀，按离横外侧最近、能恢复笔数的先试。
    const joined=extract(input,cuts);
    if(joined.raw.length===entry.count-1){
     // 候选切刀：横带两端外侧、两端点都在横带高度范围内的原生桥——外侧端头与邻笔相连的那一刀（燃 的犬横左端），
     // 或横外侧一段并进了它所终止的竖（那 的下横右段并进横折钩的竖钩：竖钩左缘上的 T 口切刀）。
     const half=(top-bottom)/2+8,outer=kept.lo[0]<cx?Math.min(kept.lo[0],far)-20:Math.max(kept.lo[0],far)+20;
     const ends=[[Math.min(kept.lo[0],far)-12,cy],[Math.max(kept.lo[0],far)+12,cy]];
     const spare=endpointsFor(input).bridges.filter(b=>!cuts.some(c=>sameBridge(c,b)))
      .filter(b=>b.every(p=>Math.abs(p[1]-cy)<=half))
      .filter(b=>{const xs=b.map(p=>p[0]);return Math.max(...xs)<ends[0][0]+12||Math.min(...xs)>ends[1][0]-12;})
      .sort((a,b)=>Math.min(...a.map(p=>distance(p,ends[0])),...a.map(p=>distance(p,ends[1])))-Math.min(...b.map(p=>distance(p,ends[0])),...b.map(p=>distance(p,ends[1]))));
     for(const b of spare){
      const s=extract(input,[...cuts,b]);
      if(s.raw.length===entry.count&&!s.log.some(e=>e.cls==='error')&&s.medians.every(Boolean)){cuts=[...cuts,b];break;}
     }
    }
    const next=replaceCrossing(input,current,entry,[i,j],cuts,beyond,above,below,[cx,cy]);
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
    const {top,bottom,cx,cy,above,below}=bandProbes(a,b);
    if(top-bottom<8||!within(ink,[cx,cy]))continue;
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
   // 两条竖桥都不在、横的外段反而并进了穿过它的笔画（咖 的力撇吞了横折钩的横左段，拷 的撇吞了考的长横左段）时：
   // 横自己只剩内侧一段，贴着其中一条桥；另一条桥的端点在穿过它的笔画区域上。按同样的交叉矩形补回两条桥和连接桥。
   for(const a of native)for(const b of native){
    if(a===b||present(a.b)||present(b.b))continue;
    const width=Math.abs(a.lo[0]-b.lo[0]);
    if(width<20||width>160||Math.abs(a.h-b.h)>Math.max(6,a.h*.25))continue;
    if(Math.abs(a.lo[1]-b.lo[1])>width*.45||Math.abs(a.hi[1]-b.hi[1])>width*.45)continue;
    // 两条桥的端点此刻都在穿过它的笔画区域轮廓上（横的外段与交叉带都在它那里）；横自己的那段在交叉带另一侧，按横区域中心定外段方向。
    const j=current.order.findIndex((region,k)=>k!==i&&!locked.has(k)&&current.result.medians[current.order[k]]&&[a.lo,a.hi,b.lo,b.hi].every(p=>onOutline(current.result.raw[region],p)));
    if(j<0)continue;
    const oldOther=current.result.raw[current.order[j]];
    const {top,bottom,cx,cy,above,below}=bandProbes(a,b);
    if(top-bottom<8||!within(ink,[cx,cy]))continue;
    const barBox=bounds(tool.svg.convertSVGPathToPaths(oldBar).flat().flatMap(s=>[s.start,s.end]));
    const outward=(barBox[0]+barBox[2])/2>cx?-1:1,barSide=-outward;
    const beyond=[cx+outward*(width/2+12),cy];
    // 外段此刻在穿过它的笔画里，交叉带中心也在它那里（横自己只剩内侧一段），穿过的笔画在横带上下连续。
    if(within(polygons(oldBar),beyond)||!within(polygons(oldOther),beyond))continue;
    if(within(polygons(oldBar),[cx,cy]))continue;
    // 横自己的那段须贴着交叉带的外侧一缘（旧中线有一个端点落在横带高度上、越过另一条桥）：
    // 那 的底横两侧切刀都不在时，横折钩的区域也含着横带左段，不能把它当横的主人。
    // 横自己的那段须贴着交叉带的外侧一缘：旧中线在横带高度上（上下放宽 16）有采样点落在横的一侧、替代切刀以内。
    const line=current.result.medians[current.order[i]],barFar0=barSide>0?barBox[2]:barBox[0];
    if(!line||!line.some(p=>p[1]>bottom-16&&p[1]<top+16&&barSide*(p[0]-cx)>0&&barSide*(barFar0-p[0])>=-16))continue;
    if(!within(polygons(oldOther),above)||!within(polygons(oldOther),below))continue;
    const cuts=[...current.bridges,a.b,b.b,[a.lo,b.lo],[a.hi,b.hi]];
    // 桥搜索为凑笔数在横带里补的替代切刀（咖 的横折钩与撇之间的斜切）会把横的中段隔成单独一区，逐条试去掉。
    const barFar=barSide>0?barBox[2]:barBox[0];
    const substitutes=current.bridges.filter(c=>c.every(p=>p[1]>bottom-16&&p[1]<top+16&&barSide*(p[0]-cx)>0&&barSide*(barFar-p[0])>=-12));
    let next=replaceCrossing(input,current,entry,[i,j],cuts,beyond,above,below,[cx,cy]);
    for(const c of substitutes){if(next)break;next=replaceCrossing(input,current,entry,[i,j],cuts.filter(x=>x!==c),beyond,above,below,[cx,cy]);}
    if(next){trial=next;break search;}
   }
  }
  if(!trial)break;
  current=trial;applied++;
 }
 return applied?current:null;
}

// ---- 缺原生角点的交叉矩形（OpenSpec repair-crossing-stroke-ownership，诿 的横右段并进竖）----
// 区域轮廓的直线段在 convertSVGPathToPaths 里没有 start／end，onOutline 对纯直线区域恒假；这里按路径命令读精确顶点，
// 用横带上下缘与竖缘的实际轮廓交点构造端点：横自己那段轮廓上同 x、贴横带上下缘的两个顶点当保留侧（已被现有桥盖住即可），
// 穿过笔画的轮廓上同 x、分别贴横带上／下缘的两个顶点当缺失侧；沿横带上下边的连接桥只补现有桥没盖住的段。
// 只在最终状态上调用：重提后笔数、其余笔不变、不再错切才采用，否则原桥不动。
const pathVertices=path=>{
 const out=[];const re=/([MLQCZ])([^MLQCZ]*)/g;let m;
 while((m=re.exec(path))){
  const nums=(m[2].match(/-?\d+(?:\.\d+)?/g)||[]).map(Number),step=m[1]==='Q'?4:m[1]==='C'?6:2;
  if(m[1]==='Z')continue;
  for(let i=0;i+1<nums.length;i+=step)out.push(m[1]==='Q'?[nums[i+2],nums[i+3]]:m[1]==='C'?[nums[i+4],nums[i+5]]:[nums[i],nums[i+1]]);
 }
 return out.filter(p=>p.every(Number.isFinite));
};
const pairsOfSameX=verts=>{const out=[];for(let i=0;i<verts.length;i++)for(let j=i+1;j<verts.length;j++){if(Math.abs(verts[i][0]-verts[j][0])>0.5)continue;const [top,bottom]=verts[i][1]<verts[j][1]?[verts[j],verts[i]]:[verts[i],verts[j]];if(top[1]-bottom[1]>=14&&top[1]-bottom[1]<=64)out.push([top,bottom]);}return out;};
// 现有桥是否已沿同一条边盖住 a→b：两端点到 ab 所在直线的距离 ≤6，且投影覆盖 a、b。
export const coveredBy=(bridges,a,b)=>{
 const dx=b[0]-a[0],dy=b[1]-a[1],L=Math.hypot(dx,dy)||1;
 const dist=p=>Math.abs((p[0]-a[0])*dy-(p[1]-a[1])*dx)/L,proj=p=>((p[0]-a[0])*dx+(p[1]-a[1])*dy)/L;
 return bridges.some(c=>c.every(p=>p&&dist(p)<=6)&&(()=>{const lo=Math.min(proj(c[0]),proj(c[1])),hi=Math.max(proj(c[0]),proj(c[1]));return lo<=2&&hi>=L-2;})());
};
export function repairCrossingFromOutline(input,entry,state){
 const ink=polygons(input.path);
 if(process.env.XG_DEBUG)for(const [region,k] of state.order.entries()){const v=pathVertices(state.result.raw[region]).filter(p=>p[0]>590&&p[0]<700&&p[1]>560&&p[1]<680);console.error('[rc] outline slot',k,entry.sequence[k][0],'region',region,'near',v.map(p=>p.map(Math.round).join(',')).join(' '));}
 const present=b=>state.bridges.some(c=>sameBridge(c,b));
 for(const [i,[feature]] of entry.sequence.entries()){
  if(!feature.startsWith('横')||!state.result.medians[state.order[i]])continue;
  const oldBar=state.result.raw[state.order[i]];
  const barPairs=pairsOfSameX(pathVertices(oldBar));
  let tries=0;
  for(const [topK,bottomK] of barPairs){
   const kept={lo:bottomK,hi:topK,h:topK[1]-bottomK[1]};
   for(const [region,k] of state.order.entries()){
    if(k===i||!state.result.medians[region]||entry.sequence[k][0].startsWith('横'))continue;
    const oldOther=state.result.raw[region];
    for(const [top,bottom] of pairsOfSameX(pathVertices(oldOther))){
     const width=top[0]-kept.lo[0];
     if(width<20||width>160)continue;
     const h=top[1]-bottom[1];
     if(Math.abs(h-kept.h)>Math.max(6,kept.h*.25))continue;
     if(Math.abs(top[1]-kept.hi[1])>width*.45||Math.abs(bottom[1]-kept.lo[1])>width*.45)continue;
     if(++tries>96)return null;
     if(process.env.XG_DEBUG)console.error('[rc] outline pair',entry.sequence[i][0],entry.sequence[k][0],'w',Math.round(width),'h',Math.round(h),'keptH',Math.round(kept.h));
     const missing={lo:bottom,hi:top,h};
     if(present([bottom,top]))continue;
     const outward=missing.lo[0]<kept.lo[0]?-1:1;
     const {top:bt,bottom:bb,cx,cy,above,below}=bandProbes(kept,missing);
     const beyond=[missing.lo[0]+outward*12,(missing.lo[1]+missing.hi[1])/2];
     if(process.env.XG_DEBUG)console.error('[rc] outline checks','bt-bb',Math.round(bt-bb),'ink',within(ink,[cx,cy]),'beyond',within(polygons(oldOther),beyond),within(polygons(oldBar),beyond),'ab',within(polygons(oldOther),above),within(polygons(oldOther),below),'ctr',within(polygons(oldBar),[cx,cy]),'touch',barTouchesBand(state.result.medians[state.order[i]],cx,cy,width,bt,bb));
     if(bt-bb<8||!within(ink,[cx,cy]))continue;
     if(!within(polygons(oldOther),beyond)||within(polygons(oldBar),beyond))continue;
     if(!within(polygons(oldOther),above)||!within(polygons(oldOther),below))continue;
     if(within(polygons(oldBar),[cx,cy])||!barTouchesBand(state.result.medians[state.order[i]],cx,cy,width,bt,bb))continue;
     const connectors=[[kept.hi,missing.hi],[kept.lo,missing.lo]].filter(c=>Math.abs(c[0][1]-c[1][1])<=Math.max(12,width*.3)&&!coveredBy(state.bridges,...c));
     if(!connectors.length)continue;
     let next=null;
     if(process.env.XG_DEBUG)console.error('[rc] outline try',input.char,entry.sequence[i][0],entry.sequence[k][0],JSON.stringify([kept.lo,kept.hi,bottom,top].map(p=>p.map(Math.round))),'connectors',connectors.length);
     try{next=replaceCrossing(input,state,entry,[i,k],[...state.bridges,...connectors,[bottom,top]],beyond,above,below,[cx,cy],{x0:Math.min(missing.lo[0],kept.lo[0]),x1:Math.max(missing.lo[0],kept.lo[0]),cy:(bt+bb)/2,h:Math.max(missing.h,kept.h)});}catch(e){if(process.env.XG_DEBUG)console.error('[rc] outline throw',e.message);next=null;}
     if(process.env.XG_DEBUG)console.error('[rc] outline →',!!next);
     if(next)return {...next,slot_pair:[i,k],added:[...connectors,[bottom,top]]};
    }
   }
  }
 }
 return null;
}
