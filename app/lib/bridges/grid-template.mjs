// 井字格桥模板：检测竖×横交叉点，在交叉区四角生成围栏桥，
// 防止 Voronoi 中线被相邻笔画墨迹污染（干/于/土 三字手动修复的共同模式）。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {extract,endpointsFor} from '../bridge-core.mjs';
import {cloudCost,resample,bridgeKey,bounds} from './shared.mjs';

function findCrossings(medians,sequence,guide){
 const crossings=[];
 const lines=guide.length===sequence.length?guide:medians;
 for(let i=0;i<lines.length;i++){
  for(let j=0;j<lines.length;j++){
   if(i===j||!lines[i]||!lines[j])continue;
   const vFeat=sequence[i]?.[0]||'',hFeat=sequence[j]?.[0]||'';
   if((!vFeat.startsWith('竖')&&vFeat!=='撇')||hFeat!=='横')continue;
   const v=lines[i],h=lines[j];
   const vxs=v.map(p=>p[0]),vys=v.map(p=>p[1]),hxs=h.map(p=>p[0]),hys=h.map(p=>p[1]);
   if(vFeat==='撇'&&Math.max(...vys)-Math.min(...vys)<=2*(Math.max(...vxs)-Math.min(...vxs)))continue;
   const hyc=(Math.min(...hys)+Math.max(...hys))/2;
   const segment=v.slice(1).map((point,k)=>[v[k],point]).find(([a,b])=>
    Math.min(a[1],b[1])<=hyc&&Math.max(a[1],b[1])>=hyc&&Math.abs(a[1]-b[1])>Math.abs(a[0]-b[0]));
   if(!segment)continue;
   const [a,b]=segment;
   const vxc=a[0]+(b[0]-a[0])*(hyc-a[1])/(b[1]-a[1]);
   if(vxc>=Math.min(...hxs)+10&&vxc<=Math.max(...hxs)-10&&hyc>=Math.min(...vys)+10&&hyc<=Math.max(...vys)-10)
    crossings.push({x:vxc,y:hyc,vertical:i,horizontal:j});
  }
 }
 return crossings;
}
function findBoxCorners(endpoints,cx,cy){
 const near=endpoints.filter(e=>e.corner&&Math.abs(e.point[0]-cx)<90&&Math.abs(e.point[1]-cy)<100);
 if(near.length<4)return null;
 const left=near.filter(e=>e.point[0]<cx).sort((a,b)=>b.point[1]-a.point[1]);
 const right=near.filter(e=>e.point[0]>cx).sort((a,b)=>b.point[1]-a.point[1]);
 if(left.length<2||right.length<2)return null;
 const TL=left[0].point,BL=left.at(-1).point,TR=right[0].point,BR=right.at(-1).point;
 if(TL[1]-BL[1]<10||TR[1]-BR[1]<10)return null;
 if(Math.abs(TL[1]-TR[1])>30||Math.abs(BL[1]-BR[1])>30)return null;
 return [[TL,BL],[TR,BR],[TL,TR],[BL,BR]];
}
// 组合切分的准备阶段可暂缓笔数检查，由三叉模板对最终整组方案重新校验。
export function apply(input,bridges,entry,result,guide,allowIncomplete=false){
 if(result.medians.some(m=>!m))return null; // 允许笔数不符时尝试加桥，最终须正确
 const hasVert=entry.sequence.some(([f])=>f.startsWith('竖'));
 const hasHoriz=entry.sequence.some(([f])=>f==='横');
 if(!hasVert||!hasHoriz)return null;
 if(!guide||guide.length!==entry.count)return null;
 const crossings=findCrossings(result.medians,entry.sequence,guide);
 if(!crossings.length)return null;
 const {endpoints,bridges:nativeBridges}=endpointsFor(input);
 const key=bridgeKey;
 const existing=new Set(bridges.map(key));
 const grid=[];
 const verifiedLocal=new Set();
 const points=new Set(endpoints.map(e=>e.point.join(',')));
 const cuts=nativeBridges.filter(([a,b])=>points.has(a.join(','))&&points.has(b.join(','))&&
  Math.abs(a[0]-b[0])<8&&Math.abs(a[1]-b[1])>=10&&Math.abs(a[1]-b[1])<=75);
 for(const c of crossings){
  let box;
  if(cuts.length>=2){
   const {x,y}=c;
   // Native vertical cuts locate the join more precisely than the fitted skeleton.
   let nativePair, best=Infinity;
   for(const [i,a] of cuts.entries())for(const b of cuts.slice(i+1)){
    const [ab,bb]=[bounds(a),bounds(b)];
    const width=Math.abs(ab[0]-bb[0]);
    if(width<15||width>150||Math.abs(ab[1]-bb[1])>20||Math.abs(ab[3]-bb[3])>20)continue;
    const cx=(ab[0]+bb[0])/2,cy=(ab[1]+ab[3]+bb[1]+bb[3])/4;
    const score=Math.hypot(cx-x,cy-y);
    if(Math.abs(cx-x)<90&&Math.abs(cy-y)<100&&score<best){best=score;nativePair=[a,b];}
   }
   if(nativePair){
    const [[bottomA,topA],[bottomB,topB]]=nativePair.map(cut=>[...cut].sort((a,b)=>a[1]-b[1]));
    const proposal=[...nativePair,[topA,topB],[bottomA,bottomB]];
    try{
     const localBridges=entry.count===2?proposal:[...new Map([...bridges,...proposal].map(b=>[key(b),b])).values()];
     const split=extract({...input,cut_style:'straight'},localBridges);
     if(split.medians.every(Boolean)&&!split.log.some(l=>l.cls==='error')){
      box=proposal;
      if(split.raw.length===entry.count)for(const bridge of proposal)verifiedLocal.add(key(bridge));
     }
    }catch{}
   }
  }
  box??=findBoxCorners(endpoints,c.x,c.y);
  if(box)for(const b of box)if(!existing.has(key(b))){grid.push(b);existing.add(key(b));}
 }
 if(!grid.length)return null;
 const combined=[...bridges,...grid];
 const isGridBridge=b=>grid.some(g=>key(g)===key(b));
 const isDiagonal=b=>Math.abs(b[0][0]-b[1][0])>10&&Math.abs(b[0][1]-b[1][1])>10;
 // 清除连接非斜桥端点的斜桥（如 才/团 的对角线桥）
 // wallEndpts 攙大到 combined 中所有非斜桥的端点（井字格墙 + 正向自动桥）
 const wallEndpts=new Set(combined.filter(b=>!isDiagonal(b)).flatMap(b=>b.map(p=>p.join(','))));
 const cleaned=combined.filter(b=>isGridBridge(b)||!isDiagonal(b)||!b.every(p=>wallEndpts.has(p.join(','))));
 try{
  const refined=extract({...input,preserve_bridges:[]},cleaned);
  if(refined.medians.some(m=>!m)||refined.log.some(l=>l.cls==='error'))return null;
  if(refined.raw.length!==entry.count)return allowIncomplete||grid.every(b=>verifiedLocal.has(key(b)))?{bridges:cleaned,result:refined}:null;
  const cost=guide.map(a=>refined.medians.map(b=>cloudCost(a,resample(b))));
  const order=[...new tool.Hungarian(cost.map(r=>r.map(v=>-v))).x_match];
  const scores=order.map((j,i)=>cost[i][j]);
  return {bridges:cleaned,result:refined,order,scores};
 }catch{return null;}
}

// A horizontal inside a frame can cross several verticals. Its visible
// spans have two continuous ink edges; the gaps between spans are crossings.
// Restore the two frame contacts and all crossing walls as a single proposal.
export function restoreHorizontalRow(input,bridges,native,entry){
 if(!entry.sequence.some(([f])=>f==='横')||entry.sequence.filter(([f])=>f==='竖').length<2)return null;
 const rows=new Map();
 for(const cut of native){
  const [low,high]=[...cut].sort((a,b)=>a[1]-b[1]);
  if(low[0]!==high[0]||high[1]-low[1]<10||high[1]-low[1]>75)continue;
  const key=[low[1],high[1]].join(',');
  if(!rows.has(key))rows.set(key,[]);
  rows.get(key).push([low,high]);
 }
 const eligible=[...rows.values()].filter(row=>row.length>=6);
 if(!eligible.length)return null;
 const rails=new Set(tool.svg.convertSVGPathToPaths(input.path).flat()
  .filter(s=>!s.control&&s.start[1]===s.end[1]).map(s=>bridgeKey([s.start,s.end])));
 let best=null;
 for(const row of eligible){
  row.sort((a,b)=>a[0][0]-b[0][0]);
  const groups=[];
  for(let i=1;i<row.length;i++){
   const left=row[i-1],right=row[i];
   if(!left.every((p,k)=>rails.has(bridgeKey([p,right[k]]))))continue;
   const previous=groups.at(-1)?.at(-1);
   if(!previous||previous.endIndex!==i-2||left[0][0]-previous.right[0][0]>100)groups.push([]);
   groups.at(-1).push({left,right,endIndex:i});
  }
  for(const spans of groups){
   if(spans.length<3)continue;
   const additions=spans.flatMap(s=>[s.left,s.right]);
   for(let j=1;j<spans.length;j++){
    const left=spans[j-1].right,right=spans[j].left;
    for(const k of [0,1])additions.push([left[k],right[k]]);
   }
   const current=best?.bridges??bridges;
   const combined=[...new Map([...current,...additions].map(cut=>[bridgeKey(cut),cut])).values()];
   if(combined.length===current.length)continue;
   const start=spans[0].left,end=spans.at(-1).right;
   try{
    const result=extract(input,combined);
    if(result.raw.length!==entry.count||result.medians.some(m=>!m)||result.log.some(e=>e.cls==='error'))continue;
    const thickness=start[1][1]-start[0][1];
    const complete=result.medians.some(line=>{
     const [x0,y0,x1,y1]=bounds(line);
     return y0>=start[0][1]&&y1<=start[1][1]&&x0<=start[0][0]+thickness&&x1>=end[0][0]-thickness;
    });
    if(!complete)continue;
    const midY=(start[0][1]+start[1][1])/2;
    const verticals=new Set();
    for(let j=1;j<spans.length;j++){
     const x0=spans[j-1].right[0][0],x1=spans[j].left[0][0];
     const index=result.medians.findIndex(line=>line.slice(1).some(([x,y],k)=>{
      const [px,py]=line[k];
      if((py-midY)*(y-midY)>0||Math.abs(y-py)<=Math.abs(x-px))return false;
      const crossingX=px+(x-px)*(midY-py)/(y-py);
      return x0<crossingX&&crossingX<x1;
     }));
     if(index>=0)verticals.add(index);
    }
    if(verticals.size===spans.length-1)best={bridges:combined,result};
   }catch{}
  }
 }
 return best;
}

// Restore the four sides of an actual junction in the target outline.
// A correction must recover both pens and reproduce every other native region.
export function repairCrossing(input, result, bridges, order, crossing){
 const {x,y,horizontal,vertical}=crossing;
 const points=endpointsFor(input).endpoints.filter(e=>e.corner).map(e=>e.point);
 const quadrant=(dx,dy)=>points.filter(p=>(p[0]-x)*dx>0&&(p[1]-y)*dy>0&&Math.abs(p[0]-x)<96&&Math.abs(p[1]-y)<64)
  .sort((a,b)=>Math.hypot(a[0]-x,a[1]-y)-Math.hypot(b[0]-x,b[1]-y)).slice(0,4);
 const rectangles=[];
 for(const tl of quadrant(-1,1))for(const tr of quadrant(1,1))
  for(const bl of quadrant(-1,-1))for(const br of quadrant(1,-1)){
   const skew=Math.abs(tl[1]-tr[1])+Math.abs(bl[1]-br[1])+Math.abs(tl[0]-bl[0])+Math.abs(tr[0]-br[0]);
   if(skew>48||tr[0]-tl[0]<10||tl[1]-bl[1]<8)continue;
   rectangles.push({cuts:[[tl,bl],[tr,br],[tl,tr],[bl,br]],skew});
  }
 const signature=cuts=>cuts.map(bridgeKey).sort().join(';');
 const seen=new Set([signature(bridges)]);
 const lineBounds=line=>bounds(line);
 for(const {cuts} of rectangles.sort((a,b)=>a.skew-b.skew)){
  const keys=new Set(cuts.flat().map(p=>p.join(',')));
  for(const retained of [bridges,bridges.filter(b=>!b.every(p=>keys.has(p.join(',')))),bridges.filter(b=>!b.some(p=>keys.has(p.join(','))))]){
   const amended=[...new Map([...retained,...cuts].map(b=>[bridgeKey(b),b])).values()];
   const key=signature(amended);
   if(seen.has(key))continue;
   seen.add(key);
   const next=extract(input,amended);
   if(next.raw.length!==result.raw.length||next.medians.some(m=>!m)||next.log.some(e=>e.cls==='error'))continue;
   const nextOrder=order.map((j,i)=>i===horizontal||i===vertical?-1:next.raw.indexOf(result.raw[j]));
   if(nextOrder.filter(i=>i<0).length!==2)continue;
   const changed=next.raw.map((_,i)=>i).filter(i=>!nextOrder.includes(i));
   const h=changed.find(i=>{
    const [l,b,r,t]=lineBounds(next.medians[i]);
    if(l>=x-42||r<=x+42)return false;
    if(b>=y-44&&t<=y+44)return true;
    return crossing.sharedCut&&next.medians[i].some((p,k,line)=>k>0&&
      Math.min(line[k-1][0],p[0])<x-42&&Math.max(line[k-1][0],p[0])>x+42&&
      Math.abs(line[k-1][1]-y)<32&&Math.abs(p[1]-y)<32);
   });
   if(h===undefined)continue;
   const v=changed.find(i=>i!==h),vb=lineBounds(next.medians[v]);
   if(vb[1]>=y-32||vb[3]<=y+32)continue;
   nextOrder[horizontal]=h;nextOrder[vertical]=v;
   return {bridges:amended,result:next,order:nextOrder};
  }
 }
 return null;
}


// Four concave corners, ink along all four arms and empty outer quadrants
// distinguish a solid crossing from a rectangular hole or two nearby stems.
export function nativeCrossingGrid(input,bridges,slanted=false){
 const paths=tool.svg.convertSVGPathToPaths(input.path),ends=endpointsFor(input).endpoints;
 const vertices=ends.filter(e=>e.corner).map(e=>e.point),corners=new Set(vertices.map(p=>p.join(',')));
 const outlines=paths.map(path=>tool.svg.getPolygonApproximation(path,4));
 const contains=p=>outlines.filter(poly=>tool.svg.polygonContainsPoint(poly,p)).length%2===1;
 let cuts=[...bridges];
 for(const tl of vertices)for(const tr of vertices){
  const w=tr[0]-tl[0];if(tl[1]!==tr[1]||w<10||w>120)continue;
  for(const bl of vertices){
   const h=tl[1]-bl[1],shift=bl[0]-tl[0];
   if(h<8||h>65||Math.abs(shift)>(slanted?h*.45:0))continue;
   let br=[tr[0]+shift,bl[1]];
   if(!corners.has(br.join(','))){
    if(!slanted)continue;
    const matches=vertices.filter(p=>p[1]===bl[1]&&Math.abs(p[0]-br[0])<=3);
    if(matches.length!==1)continue;
    br=matches[0];
   }
   const cx=(tl[0]+tr[0])/2,cy=(tl[1]+br[1])/2;
   if(![[cx,cy],[(tl[0]+bl[0])/2-4,cy],[(tr[0]+br[0])/2+4,cy],[cx,tl[1]+4],[cx,bl[1]-4]].every(contains))continue;
   if([[tl,-1,1],[tr,1,1],[bl,-1,-1],[br,1,-1]].some(([p,x,y])=>contains([p[0]+3*x,p[1]+3*y])))continue;
   const walls=[[tl,bl],[tr,br],[tl,tr],[bl,br]],keys=new Set([tl,tr,br,bl].map(p=>p.join(',')));
   cuts=[...new Map([...cuts.filter(b=>!b.every(p=>keys.has(p.join(',')))),...walls].map(b=>[bridgeKey(b),b])).values()];
  }
 }
 const original=new Set(bridges.map(bridgeKey));
 return cuts.length===original.size&&cuts.every(b=>original.has(bridgeKey(b)))?null:cuts;
}

// Two rows across the same frame can both have split horizontals. Closing
// just one row can change the region count until its neighbour is closed.
export function restoreFramedRows(input,bridges,entry){
 if(!entry.sequence.some(([f])=>f==='横折')||entry.sequence.filter(([f])=>f==='横').length<2)return null;
 const edges=tool.svg.convertSVGPathToPaths(input.path).flat()
  .filter(s=>!s.control&&s.start[1]===s.end[1]&&Math.abs(s.start[0]-s.end[0])>=28)
  .map(s=>[s.start,s.end].sort((a,b)=>a[0]-b[0]));
 const groups=new Map();
 for(const [left,right] of edges)for(const [upperLeft,upperRight] of edges){
  const height=upperLeft[1]-left[1];
  if(height<12||height>52||Math.abs(upperLeft[0]-left[0])>height*.45||Math.abs(upperRight[0]-right[0])>height*.45)continue;
  for(const [next,end] of edges){
   if(next[1]!==left[1]||next[0]-right[0]<12||next[0]-right[0]>110)continue;
   const upper=edges.find(([a,b])=>a[1]===upperLeft[1]&&Math.abs(a[0]-next[0])<=height*.45&&b[0]===end[0]);
   if(!upper||upperLeft[0]!==left[0]||Math.abs((upper[0][0]-upperRight[0])-(next[0]-right[0]))>4)continue;
   const key=left[0]+','+end[0];
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push({left,end,height,cuts:[[left,upperLeft],[right,upperRight],[next,upper[0]],[end,upper[1]],[right,next],[upperRight,upper[0]]]});
  }
 }
 let best=null;
 for(const rows of groups.values()){
  if(rows.length<2)continue;
  const active=best?.bridges??bridges;
  const cuts=[...new Map([...active,...rows.flatMap(r=>r.cuts)].map(c=>[bridgeKey(c),c])).values()];
  if(cuts.length===active.length)continue;
  const result=extract(input,cuts);
  if(result.raw.length!==entry.count||result.log.some(l=>l.cls==='error')||!result.medians.every(Boolean))continue;
  if(rows.every(({left,end,height})=>result.medians.some(line=>{
   const [x,y,r,t]=bounds(line);
   return Math.abs(x-left[0])<=height&&Math.abs(r-end[0])<=height&&y>=left[1]-2&&t<=left[1]+height+2;
  })))best={bridges:cuts,result};
 }
 return best;
}

// A crossing can lose the horizontal head of a fold while the intersecting
// upright's median remains intact. Require exactly those two outlines to move.
export function restoreFoldHead(input,entry,state,locked){
 const cuts=nativeCrossingGrid(input,state.bridges,true);
 if(!cuts)return null;
 const split=extract(input,cuts);
 if(split.raw.length!==entry.count||split.log.some(e=>e.cls==='error')||!split.medians.every(Boolean))return null;
 const order=state.order.map(j=>split.raw.indexOf(state.result.raw[j]));
 const changed=order.flatMap((j,i)=>j<0?[i]:[]);
 if(changed.length!==2||changed.some(i=>locked.has(i)))return null;
 const fold=changed.find(i=>entry.sequence[i][0].startsWith('横折')),stem=changed.find(i=>['竖','撇','竖钩'].includes(entry.sequence[i][0]));
 if(fold===undefined||stem===undefined)return null;
 const available=split.raw.flatMap((_,i)=>order.includes(i)?[]:[i]);
 const oriented=i=>state.reversed[state.order[i]]?[...state.result.medians[state.order[i]]].reverse():state.result.medians[state.order[i]];
 const original=oriented(fold),line=oriented(stem);
 const same=(a,b)=>a.length===b.length&&a.every((p,k)=>String(p)===String(b[k]));
 const upright=available.find(j=>same(split.medians[j],line)||same([...split.medians[j]].reverse(),line));
 if(upright===undefined)return null;
 const turn=available.find(j=>j!==upright),m=split.medians[turn],tip=original.at(-1);
 const next=String(m.at(-1))===String(tip)?m:[...m].reverse();
 if(String(next.at(-1))!==String(tip)||next[0][0]>=original[0][0]-48||Math.abs(next[0][1]-original[0][1])>32)return null;
 const crossed=line.some((p,k)=>k>0&&(p[1]-next[0][1])*(line[k-1][1]-next[0][1])<=0&&
  p[0]>next[0][0]&&p[0]<original[0][0]);
 if(!crossed)return null;
 order[fold]=turn;order[stem]=upright;
 const reversed=[];
 order.forEach((j,i)=>{reversed[j]=i===fold?next!==m:i===stem?!same(split.medians[j],line):state.reversed[state.order[i]];});
 return {result:split,bridges:cuts,order,reversed};
}
