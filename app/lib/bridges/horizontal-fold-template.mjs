import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {extract} from '../bridge-core.mjs';
import {refineScope} from './component-scope.mjs';
import {recoverBridge} from './recovery.mjs';
import {bounds, bridgeKey, cloudCost, fit, resample} from './shared.mjs';

export const isHorizontalFold = feature => feature.startsWith('横折');

// A closed group of three cuts at a fold can isolate or hide the head
// while leaving the overall stroke count unchanged.
export function refineHorizontalFolds(input, bridges, result, entry, reference, guide) {
 const folds=entry.sequence.flatMap(([feature],i)=>isHorizontalFold(feature)?[i]:[]);
 const fallingTurns=entry.sequence.flatMap(([feature],i)=>feature==='横撇'?[i]:[]);
 if((!folds.length&&!fallingTurns.length)||result.raw.length!==entry.count||result.medians.some(m=>!m))return null;
 const segments=tool.svg.convertSVGPathToPaths(input.path).flat();
 let lines=guide;
 if(reference?.medians.length===entry.count){
  const source=bounds(reference.medians.flat()),target=bounds(segments.flatMap(s=>[s.start,s.end]));
  lines=reference.medians.map(m=>fit(m,source,target));
 }
 if(lines.length!==entry.count)return null;
 const guides=lines.map(resample);
 function score(medians){
  const samples=medians.map(resample);
  const costs=guides.map(a=>samples.map(b=>cloudCost(a,b)));
  const order=new tool.Hungarian(costs.map(row=>row.map(c=>-c))).x_match;
  return {order,scores:order.map((region,i)=>costs[i][region])};
 }
 const {scores:original}=score(result.medians);
 const keys=new Set(bridges.map(bridgeKey)), tried=new Set();
 let best=null;
 for(const [i,[a,b]] of bridges.entries())for(const [c,d] of bridges.slice(i+1)){
  const end=samePoint(a,c)||samePoint(b,c)?d:samePoint(a,d)||samePoint(b,d)?c:null;
  if(!end||samePoint(end,a)||samePoint(end,b)||!keys.has(bridgeKey([a,end]))||!keys.has(bridgeKey([b,end])))continue;
  const triangle=new Set([[a,b],[a,end],[b,end]].map(bridgeKey));
  const signature=[...triangle].sort().join(";");
  if(tried.has(signature))continue;
  tried.add(signature);
  const remaining=bridges.filter(bridge=>!triangle.has(bridgeKey(bridge)));
  let candidate;
  try{candidate=extract(input,remaining);}catch{continue;}
  if(candidate.raw.length!==entry.count||candidate.medians.some(m=>!m)||candidate.log.some(l=>l.cls==='error'))continue;
  const {scores}=score(candidate.medians);
  const gain=original.reduce((sum,value,i)=>sum+value-scores[i],0);
  if(gain<6||!folds.some(i=>original[i]-scores[i]>=6)||scores.some((value,i)=>value>original[i]+3))continue;
  if(!best||gain>best.gain)best={bridges:remaining,result:candidate,gain,scores};
 }
 // A serif at the elbow can attract the native bridge to the wrong end of
 // the horizontal. Trace its two ink edges to locate the actual head.
 const rails=horizontalRails(segments,bridges);
 const contacts=foldContacts(rails);
 for(const proposal of contacts){
  const current=best?.bridges??bridges;
  const {head,elbow}=proposal;
  const nearElbow=p=>elbow.some(q=>samePoint(p,q));
  const removed=current.filter(b=>b.some(nearElbow)&&b.every(p=>
   Math.abs(p[0]-elbow[0][0])<=85&&Math.abs(p[1]-elbow[0][1])<=58));
  if(!removed.length||current.some(b=>bridgeKey(b)===bridgeKey(head)))continue;
  const cuts=[...current.filter(b=>!removed.includes(b)),head];
  let candidate;
  try{candidate=extract(input,cuts);}catch{continue;}
  if(candidate.raw.length===entry.count+1){
   // A cross inside the frame may still divide the middle horizontal in
   // two. Join its halves along both edges before checking stroke count.
   const joined=completeInnerCross(input,cuts,rails,head,elbow,entry.count);
   if(!joined)continue;
   cuts.push(...joined.edges);candidate=joined.result;
  }
  if(candidate.raw.length!==entry.count||candidate.medians.some(m=>!m)||candidate.log.some(l=>l.cls==='error'))continue;
  const {order,scores}=score(candidate.medians);
  const baseline=best?.scores??original;
  const gain=baseline.reduce((sum,v,i)=>sum+v-scores[i],0);
  const followsFold=line=>{
   const [x,y]=head[0],width=elbow[0][0]-x,thickness=head[1][1]-y;
   const atHead=p=>Math.abs(p[0]-x)<Math.min(width/3,thickness*1.5)&&Math.abs(p[1]-y)<thickness*1.5;
   const oriented=atHead(line[0])?line:atHead(line.at(-1))?[...line].reverse():null;
   if(!oriented)return false;
   const turn=oriented.findIndex(p=>p[0]>=elbow[0][0]-thickness&&Math.abs(p[1]-y)<thickness*1.5);
   return turn>0&&oriented.slice(turn+1).some(p=>p[1]<y-thickness*2);
  };
  const ownsHead=folds.some(i=>followsFold(candidate.medians[order[i]]))&&
   !(best?.result??result).medians.some(followsFold);
  const previous=best?.result??result;
  const changed=order.flatMap((region,i)=>previous.raw.includes(candidate.raw[region])?[]:[i]);
  const fallingHead=changed.length===2&&changed.some(i=>entry.sequence[i][0]==='撇')&&
   changed.some(i=>fallingTurns.includes(i)&&followsFallingTurn(candidate.medians[order[i]],head,elbow))&&
   !previous.medians.some(line=>followsFallingTurn(line,head,elbow));
  // For a 横撇, direct evidence of both arms can resolve a near tie
  // between fitted medians. Keep the fit of both affected strokes close.
  const tolerance=(head[1][1]-head[0][1])/4;
  if((gain>6&&ownsHead)||(fallingHead&&changed.every(i=>scores[i]<=baseline[i]+tolerance)))
   best={bridges:cuts,result:candidate,gain,scores};
 }
 for(const {head} of contacts){
  const current=best?.bridges??bridges;
  const corrected=separateFallingShoulder(segments,current,head);
  if(!corrected)continue;
  let candidate;
  try{candidate=extract(input,corrected);}catch{continue;}
  if(candidate.raw.length!==entry.count||candidate.medians.some(m=>!m)||candidate.log.some(l=>l.cls==='error'))continue;
  const {order,scores}=score(candidate.medians);
  const previous=best?.result??result;
  const changed=order.flatMap((region,i)=>previous.raw.includes(candidate.raw[region])?[]:[i]);
  const vertical=changed.find(i=>entry.sequence[i][0].startsWith('竖'));
  if(changed.length!==2||vertical===undefined||!changed.some(i=>entry.sequence[i][0]==='撇'))continue;
  const median=candidate.medians[order[vertical]];
  const start=median[0][1]>median.at(-1)[1]?median[0]:median.at(-1);
  if(Math.hypot(start[0]-head[1][0],start[1]-head[1][1])>=head[1][1]-head[0][1])continue;
  best={bridges:corrected,result:candidate,scores};
 }
 return best;
}

const samePoint=(a,b)=>a[0]===b[0]&&a[1]===b[1];
// 横撇 runs right along both horizontal edges, then descends to the left.
function followsFallingTurn(line,head,elbow){
 const oriented=line[0][1]>line.at(-1)[1]?line:[...line].reverse();
 const [x,y]=head[0],width=elbow[0][0]-x,thickness=head[1][1]-y;
 if(Math.abs(oriented[0][0]-x)>thickness||Math.abs(oriented[0][1]-y)>thickness)return false;
 const turn=oriented.findIndex(p=>p[0]>=elbow[0][0]-thickness/2&&Math.abs(p[1]-y)<=thickness);
 const end=oriented.at(-1);
 return turn>0&&end[0]<oriented[turn][0]-width/3&&end[1]<y-2*thickness;
}

// A falling stroke meets the outer shoulder of a vertical while a fold
// starts at its inner wall. Continue the falling edge across the contact.
function separateFallingShoulder(segments,cuts,head){
 if(!cuts.some(b=>bridgeKey(b)===bridgeKey(head)))return null;
 const [inner,top]=head,thickness=top[1]-inner[1];
 const neighbors=p=>segments.filter(s=>!s.control&&(samePoint(s.start,p)||samePoint(s.end,p)))
  .map(s=>samePoint(s.start,p)?s.end:s.start);
 const descends=p=>neighbors(p).some(end=>end[0]===p[0]&&end[1]<p[1]-2*thickness);
 if(!descends(inner))return null;
 const across=cuts.find(b=>b.some(p=>samePoint(p,inner))&&b.some(p=>p[0]<inner[0]&&p[1]===inner[1]&&descends(p)));
 if(!across)return null;
 const outer=across.find(p=>!samePoint(p,inner));
 const shoulder=neighbors(top).find(p=>p[0]>outer[0]&&p[0]<inner[0]&&p[1]>top[1]&&p[1]-top[1]<thickness);
 return shoulder?[...cuts.filter(b=>b!==across),[outer,shoulder]]:null;
}

function horizontalRails(segments,bridges){
 const rails=segments.filter(s=>!s.control&&Math.abs(s.start[1]-s.end[1])<=2&&Math.abs(s.start[0]-s.end[0])>=18)
  .map(s=>[s.start,s.end].sort((a,b)=>a[0]-b[0]));
 // Reconnect collinear edges across cuts already present at a crossing.
 const keys=new Set(bridges.map(bridgeKey));
 const joined=[...rails];
 for(const rail of rails){
  let end=rail[1];
  while(true){
   const next=rails.find(([p])=>p[0]>end[0]&&Math.abs(p[1]-end[1])<=2&&keys.has(bridgeKey([p,end])));
   if(!next)break;
   end=next[1];joined.push([rail[0],end]);
  }
 }
 return joined;
}

function foldContacts(rails){
 const pairs=[];
 for(const [left,right] of rails)for(const [topLeft,topRight] of rails){
  const thickness=topLeft[1]-left[1];
  if(thickness<16||thickness>50||Math.abs(topLeft[0]-left[0])>thickness*.8||
     Math.abs(topRight[0]-right[0])>thickness*.8||right[0]-left[0]<2*thickness)continue;
  pairs.push({head:[left,topLeft],elbow:[right,topRight]});
 }
 return pairs.sort((a,b)=>(b.elbow[0][0]-b.head[0][0])-(a.elbow[0][0]-a.head[0][0]));
}

function completeInnerCross(input,cuts,rails,head,elbow,count){
 const walls=cuts.filter(([a,b])=>Math.abs(a[0]-b[0])<=Math.abs(a[1]-b[1])*.5&&
  (!head||a[0]>head[0][0]&&a[0]<elbow[0][0]&&Math.max(a[1],b[1])<head[0][1])&&Math.abs(a[1]-b[1])<=50).map(b=>[...b].sort((a,b)=>a[1]-b[1]));
 for(const left of walls)for(const right of walls){
  const width=right[0][0]-left[0][0];
  if(width<15||width>100||left.some((p,i)=>Math.abs(p[1]-right[i][1])>2))continue;
  if(!left.every(p=>rails.some(r=>samePoint(r[1],p)))||!right.every(p=>rails.some(r=>samePoint(r[0],p))))continue;
  const edges=left.map((p,i)=>[p,right[i]]);
  if(edges.some(e=>cuts.some(c=>bridgeKey(c)===bridgeKey(e))))continue;
  try{
   const result=extract(input,[...cuts,...edges]);
   if(result.raw.length===count&&result.medians.every(Boolean)&&!result.log.some(l=>l.cls==='error'))return {edges,result};
  }catch{}
 }
 return null;
}

// The other component can also have a horizontal split in two. Resolve
// that local overcount before assigning the whole character's stroke order.
function reconnectSplitHorizontal(input,bridges,result,entry){
 if(result.raw.length!==entry.count+1||!entry.sequence.some(([feature])=>feature==='横'))return null;
 const segments=tool.svg.convertSVGPathToPaths(input.path).flat();
 const joined=completeInnerCross(input,bridges,horizontalRails(segments,bridges),null,null,entry.count);
 return joined?{...joined.result,bridges:[...bridges,...joined.edges]}:null;
}

// Commit both local corrections together. Keeping just one can turn a
// correct whole-character count into an overcount or undercount.
export function recoverFoldComponents(input,bridges,entry,scopes,atoms,guide,reference){
 let trial=null;
 for(const [slot,scope] of scopes.entries()){
  const slots=atoms.flatMap((atom,i)=>atom.path.includes(`${input.char}[${slot}]`)?[i]:[]);
  if(!slots.length)continue;
  const updated=refineScope(input,scope,trial?.bridges??bridges,slots.map(i=>entry.sequence[i]),slots.map(i=>guide[i]),
   (local,cuts,localEntry,current,localGuide)=>{
    if(current.raw.length!==localEntry.count){
     const joined=reconnectSplitHorizontal(local,cuts,current,localEntry);
     if(joined)return joined;
     const ref=reference?.medians.length===entry.count?{medians:slots.map(i=>reference.medians[i])}:null;
     const repair=recoverBridge(local,cuts,ref,localEntry.count,current.preserve_bridges,ref?null:localGuide);
     if(repair?.resolved)return {...extract(local,repair.bridges),bridges:repair.bridges};
    }
    return {...current,bridges:cuts};
   });
  if(updated)trial=updated;
 }
 if(trial?.raw.length===entry.count&&trial.medians.every(Boolean)&&!trial.log.some(l=>l.cls==='error'))return trial;
 return null;
}
