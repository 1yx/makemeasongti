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
