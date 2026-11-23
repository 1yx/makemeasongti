import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {endpointsFor, extract} from '../bridge-core.mjs';
import {refineScope} from './component-scope.mjs';
import {recoverBridge} from './recovery.mjs';
import {bounds, bridgeKey, distance, cloudCost, fit, resample} from './shared.mjs';

export const isHorizontalFold = feature => feature.startsWith('横折');
export const isHorizontalTurn = feature => isHorizontalFold(feature)||feature==='横撇';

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
  const ownsHead=folds.some(i=>followsFold(candidate.medians[order[i]],head,elbow))&&
   !(best?.result??result).medians.some(line=>followsFold(line,head,elbow));
  const previous=best?.result??result;
  const changed=order.flatMap((region,i)=>previous.raw.includes(candidate.raw[region])?[]:[i]);
  const fallingHead=changed.length===2&&changed.some(i=>entry.sequence[i][0]==='撇')&&
   changed.some(i=>fallingTurns.includes(i)&&followsFallingTurn(candidate.medians[order[i]],head,elbow))&&
   !previous.medians.some(line=>followsFallingTurn(line,head,elbow));
  // For a 横撇, direct evidence of both arms can resolve a near tie
  // between fitted medians. Keep the fit of both affected strokes close.
  const tolerance=(head[1][1]-head[0][1])/4;
  const fallingHook=ownsHead&&changed.length===2&&changed.some(i=>entry.sequence[i][0]==='撇')&&
   changed.some(i=>entry.sequence[i][0]==='横折钩'&&followsFold(candidate.medians[order[i]],head,elbow));
  if((gain>6&&ownsHead)||(fallingHook&&gain>=-tolerance)||(fallingHead&&changed.every(i=>scores[i]<=baseline[i]+tolerance)))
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
 // A count repair may have discarded a native contact elsewhere in the
 // same contour. Rebuild the contour as a unit and verify the full hook.
 if(entry.sequence.some(([feature])=>feature==='横折钩')){
  for(const path of input.contours??[]){
   const current=best?.bridges??bridges;
   for(const proposal of nativeHookProposals(path,current)){
    let candidate;
    try{candidate=extract(input,proposal.cuts);}catch{continue;}
    if(candidate.raw.length!==entry.count||candidate.medians.some(m=>!m)||candidate.log.some(l=>l.cls==='error'))continue;
    const {order,scores}=score(candidate.medians);
    const previous=best?.result??result;
    const ownsHook=line=>[line,[...line].reverse()].some(points=>{
     const first=points[0];
     const turn=points.findIndex(([x,y])=>Math.abs(x-proposal.end[0])<55&&Math.abs(y-proposal.end[1])<48);
     return turn>0&&Math.abs(first[0]-proposal.start[0])<45&&proposal.end[0]-first[0]>80&&Math.abs(first[1]-proposal.end[1]-
       proposal.slope*(first[0]-proposal.end[0]))<42&&points.slice(turn+1).some(p=>p[1]<proposal.end[1]-80);
    });
    if(previous.medians.some(ownsHook)||!folds.some(i=>entry.sequence[i][0]==='横折钩'&&ownsHook(candidate.medians[order[i]])))continue;
    const baseline=best?.scores??original;
    if(!proposal.restoresCap&&scores.reduce((sum,v,i)=>sum+v-baseline[i],0)>8)continue;
    best={bridges:proposal.cuts,result:candidate,scores};
    break;
   }
  }
 }
 return best;
}

// Trace both sides of a rising horizontal across vertical stems. A gap
// is internal only when both rails continue collinearly on the far side.
function nativeHookProposals(path,current){
 const {bridges:native,endpoints}=endpointsFor({path});
 const points=new Set(endpoints.map(e=>e.point.join(',')));
 if(current.some(b=>b.filter(p=>points.has(p.join(','))).length===1))return [];
 const local=current.filter(b=>points.has(b[0].join(',')));
 const rails=tool.svg.convertSVGPathToPaths(path).flat().filter(s=>!s.control)
  .map(s=>[s.start,s.end].sort((a,b)=>a[0]-b[0]))
  .filter(([a,b])=>b[0]-a[0]>30&&Math.abs(b[1]-a[1])<(b[0]-a[0])*.55);
 const slope=([a,b])=>(b[1]-a[1])/(b[0]-a[0]);
 const walls=native.filter(([a,b])=>a[0]===b[0]&&Math.abs(a[1]-b[1])>=16&&Math.abs(a[1]-b[1])<=50)
  .map(b=>[...b].sort((a,b)=>a[1]-b[1]));
 const joins=[];
 for(const left of walls)for(const right of walls){
  const width=right[0][0]-left[0][0];
  if(width<20||width>100)continue;
  const edges=left.map((p,i)=>[p,right[i]]);
  if(edges.every(edge=>rails.some(r=>samePoint(r[1],edge[0])&&Math.abs(slope(r)-slope(edge))<.025)&&
   rails.some(r=>samePoint(r[0],edge[1])&&Math.abs(slope(r)-slope(edge))<.025)))joins.push(...edges);
 }
 const proposals=[];
 for(const elbow of native){
  if(!joins.length&&!local.some(b=>bridgeKey(b)===bridgeKey(elbow)))continue;
  const rail=rails.find(r=>elbow.some(p=>samePoint(p,r[1]))&&elbow.every(p=>p[0]>=r[1][0])&&
   Math.abs(elbow[1][0]-elbow[0][0])>=30);
  if(!rail)continue;
  // Require evidence for an interior crossing or an existing cut at the head.
  if(!joins.length&&!local.some(b=>b.some(p=>samePoint(p,rail[0]))))continue;
  let start=rail[0];
  for(let edge; (edge=joins.find(e=>samePoint(e[1],start))); ){
   const preceding=rails.find(r=>samePoint(r[1],edge[0])&&Math.abs(slope(r)-slope(rail))<.025);
   if(!preceding)break;
   start=preceding[0];
  }
  const cap=native.find(([a,b])=>{
   const [left,right]=[a,b].sort((p,q)=>p[0]-q[0]);
   return left[1]===right[1]&&left[1]>start[1]&&left[0]<start[0]&&right[0]>start[0]&&
    !local.some(c=>bridgeKey(c)===bridgeKey([a,b]))&&
    rails.some(r=>samePoint(r[1],left)&&Math.abs(slope(r))<.025)&&
    rails.some(r=>samePoint(r[0],right)&&Math.abs(slope(r))<.025);
  });
  const crossed=joins.filter(edge=>edge[0][0]>=start[0]&&edge[1][0]<=rail[1][0]&&
   Math.abs(slope(edge)-slope(rail))<.025&&Math.abs(edge[0][1]-start[1]-slope(rail)*(edge[0][0]-start[0]))<=50);
  const corners=new Set(crossed.flat().map(p=>p.join(',')));
  const additions=[...crossed,...walls.filter(b=>b.every(p=>corners.has(p.join(','))))];
  if(cap)additions.push(cap);
  if(!additions.length)continue;
  const remaining=current.filter(b=>bridgeKey(b)!==bridgeKey(elbow));
  const cuts=[...new Map([...remaining,...additions].map(b=>[bridgeKey(b),b])).values()];
  proposals.push({cuts,start,end:rail[1],slope:slope(rail),restoresCap:!!cap});
 }
 return proposals;
}

const samePoint=(a,b)=>a[0]===b[0]&&a[1]===b[1];
// 横撇 runs right along both horizontal edges, then descends to the left.
function followsFallingTurn(line,head,elbow){
 const oriented=line[0][1]>line.at(-1)[1]?line:[...line].reverse();
 const [x,y]=head[0],width=elbow[0][0]-x,thickness=head[1][1]-y;
 if(Math.abs(oriented[0][0]-x)>thickness||Math.abs(oriented[0][1]-y)>thickness)return false;
 const turn=oriented.reduce((best,p,i)=>Math.abs(p[1]-y)<=thickness*1.5&&
  (best<0||p[0]>oriented[best][0])?i:best,-1);
 if(turn<1||oriented[turn][0]<elbow[0][0]-thickness/2)return false;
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

// A slanted hook shares its horizontal head with the neighbouring falling
// stroke. Move the cut from the elbow to the head nearest the reference start.
export function slantedHookCuts(input,cuts,line){
 const segments=tool.svg.convertSVGPathToPaths(input.path).flat();
 const edges=new Set(segments.map(s=>bridgeKey([s.start,s.end])));
 const contacts=foldContacts(horizontalRails(segments,cuts))
  .sort((a,b)=>distance(a.head[0],line[0])-distance(b.head[0],line[0]));
 for(const {head,elbow} of contacts){
  const thickness=head[1][1]-head[0][1];
  if(distance(head[0],line[0])>3*thickness||edges.has(bridgeKey(head))||
     cuts.some(b=>bridgeKey(b)===bridgeKey(head)))continue;
  const cap=cuts.find(b=>b.some(p=>samePoint(p,elbow[0]))&&
   b.some(p=>p[0]>elbow[0][0]+thickness&&Math.abs(p[1]-elbow[0][1])<thickness));
  if(cap)return [...cuts.filter(b=>b!==cap),head];
 }
 return cuts;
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

function followsFold(line,head,elbow){
   const [x,y]=head[0],width=elbow[0][0]-x,thickness=head[1][1]-y;
   const atHead=p=>Math.abs(p[0]-x)<Math.min(width/3,thickness*1.5)&&Math.abs(p[1]-y)<thickness*1.5;
   const oriented=atHead(line[0])?line:atHead(line.at(-1))?[...line].reverse():null;
   if(!oriented)return false;
   const turn=oriented.findIndex(p=>p[0]>=elbow[0][0]-thickness&&Math.abs(p[1]-y)<thickness*1.5);
   return turn>0&&oriented.slice(turn+1).some(p=>p[1]<y-thickness*2);
}

// Multiple disconnected elbows can each have a valid local repair even
// though none of the individual repairs reaches the whole glyph count.
export function recoverMultipleFolds(input,bridges,entry,guide){
 const segments=tool.svg.convertSVGPathToPaths(input.path).flat();
 const edges=new Set(segments.filter(s=>!s.control).map(s=>bridgeKey([s.start,s.end])));
 const repaired=[];
 let current=bridges,result;
 for(const {head,elbow} of foldContacts(horizontalRails(segments,bridges))){
  const adjacent=current.filter(b=>b.some(p=>elbow.some(q=>samePoint(p,q)))&&
   b.every(p=>Math.abs(p[0]-elbow[0][0])<=85&&Math.abs(p[1]-elbow[0][1])<=58));
  if(!adjacent.length)continue;
  const cuts=current.filter(b=>!adjacent.includes(b));
  if(!edges.has(bridgeKey(head))&&!cuts.some(b=>bridgeKey(b)===bridgeKey(head)))cuts.push(head);
  let trial;
  try{trial=extract(input,cuts);}catch{continue;}
  if(trial.medians.some(m=>!m)||trial.log.some(l=>l.cls==='error'))continue;
  const owns=(m,f)=>f==='横撇'?followsFallingTurn(m,head,elbow):isHorizontalFold(f)&&followsFold(m,head,elbow);
  if(!trial.medians.some(m=>owns(m,'横折')||owns(m,'横撇')))continue;
  current=cuts;result=trial;repaired.push(owns);
 }
 if(repaired.length<2||result.raw.length!==entry.count||guide.length!==entry.count)return null;
 const samples=result.medians.map(resample);
 const costs=guide.map(line=>samples.map(m=>-cloudCost(resample(line),m)));
 const order=new tool.Hungarian(costs).x_match;
 if(!repaired.every(owns=>entry.sequence.some(([feature],i)=>owns(result.medians[order[i]],feature))))return null;
 return {bridges:current,result};
}

// Group connected contours by their native cuts so a frame and its hole
// are replayed together, without replacing bridges on neighbouring strokes.
function nativeGroups(input,native){
 const paths=tool.svg.convertSVGPathToPaths(input.path);
 const owner=new Map(paths.flatMap((segments,i)=>segments.map(s=>[s.start.join(','),i])));
 const groups=paths.map((_,i)=>i);
 for(const [a,b] of native){
  const from=groups[owner.get(a.join(','))],to=groups[owner.get(b.join(','))];
  if(from!==to)groups.forEach((g,i)=>{if(g===from)groups[i]=to;});
 }
 return [...new Set(groups)].map(g=>paths.filter((_,i)=>groups[i]===g));
}

function crossWalls(segments,cuts){
 const rails=horizontalRails(segments,[]);
 const upright=cuts.filter(([a,b])=>Math.abs(a[0]-b[0])<=3&&Math.abs(a[1]-b[1])>=16)
  .map(b=>[...b].sort((a,b)=>a[1]-b[1]));
 for(const left of upright)for(const right of upright){
  const width=right[0][0]-left[0][0];
  if(width<20||width>110||left.some((p,i)=>Math.abs(p[1]-right[i][1])>3))continue;
  if(left.every(p=>rails.some(r=>samePoint(r[1],p)))&&right.every(p=>rails.some(r=>samePoint(r[0],p))))
   return left.map((p,i)=>[p,right[i]]);
 }
 return [];
}

// Restore a whole turn at once: a free horizontal start stays on its
// original contour, while a start attached to another stroke needs a cut.
function nativeTurnGroup(segments,native,features){
 const grid=crossWalls(segments,native);
 const gridHook=grid.length&&features.some((f,i)=>f==='横折钩'&&features[i-1]==='竖'&&features[i+1]==='竖');
 // Follow the two horizontal edges through the crossing before locating
 // the head and elbow. Starting at the far wall loses half of the hook.
 const contacts=foldContacts(horizontalRails(segments,gridHook?[...native,...grid]:native));
 const has=f=>features.includes(f);
 const key=bridgeKey,active=new Map(native.map(b=>[key(b),b]));
 const remove=b=>active.delete(key(b)),add=b=>active.set(key(b),b);
 const touches=(b,p)=>b.some(q=>samePoint(q,p));
 const edgeKeys=new Set(segments.map(s=>key([s.start,s.end])));
 const forms=[];
 for(const {head,elbow} of contacts){
  const [inner,top]=head,free=edgeKeys.has(key(head));
  const thickness=top[1]-inner[1];
  const cap=native.find(b=>touches(b,elbow[0])&&
   b.every(p=>Math.abs(p[1]-elbow[0][1])<thickness*1.2)&&!touches(b,elbow[1]));
  if(!cap||!active.has(key(cap)))continue;
  const shoulder=native.find(b=>touches(b,top)&&b.some(p=>p[0]<top[0]-thickness&&Math.abs(p[1]-top[1])<thickness));
  if(shoulder&&has('竖折折钩')){
   remove(shoulder);remove(cap);forms.push({kind:'弓',head,elbow});
  }else if(!free&&(has('横折')||has('横折钩'))&&!native.some(b=>key(b)===key(head))){
   remove(cap);add(head);forms.push({kind:'横折',head,elbow});
  }else if(free&&(has('竖折折钩')||has('横撇'))){
   remove(cap);forms.push({kind:'free',head,elbow});
  }
 }
 if(has('竖折折钩')&&forms.some(f=>f.kind==='弓')){
  // The middle horizontal touches the descending leg at its left end.
  for(const {head,elbow} of contacts)if(native.some(b=>key(b)===key(elbow))&&!edgeKeys.has(key(head)))add(head);
 }
 if(has('横撇')&&has('竖钩')){
  // At the tip of 横撇 three native cuts form a small triangle above
  // the hook's stem. Keep the upper edge shared by the two strokes.
  for(const {head,elbow} of contacts){
   if(!edgeKeys.has(key(head)))continue;
   const cap=native.find(b=>key(b)===key(elbow));
   if(!cap)continue;
   for(const base of native){
    const [a,b]=base,thickness=head[1][1]-head[0][1];
    if(Math.abs(a[1]-b[1])>thickness/3||Math.abs(a[0]-b[0])>thickness*2||
      a[0]<=head[0][0]||a[0]>=elbow[0][0]||a[1]>=head[0][1]-thickness)continue;
    const leg=native.find(c=>touches(c,a)&&c.some(p=>p[1]<Math.min(a[1],b[1])-thickness/2&&
       p[0]>=Math.min(a[0],b[0])-thickness/2&&p[0]<=Math.max(a[0],b[0])+thickness/2));
    const tip=leg?.find(p=>!samePoint(p,a));
    const other=tip&&native.find(c=>touches(c,b)&&touches(c,tip));
    if(leg&&other){remove(cap);remove(leg);remove(other);forms.push({kind:'横撇',head,elbow});}
   }
  }
 }
 if(grid.length&&(forms.length||has('竖弯钩')||has('横钩'))){
  grid.forEach(add);
  if(has('横钩'))for(const {elbow} of contacts){
   // A short downward hook at the far right of the rain cover.
   for(const b of native)if(touches(b,elbow[0])&&b.every(p=>Math.abs(p[1]-elbow[0][1])<20)&&
      elbow[0][0]>grid[0][1][0])remove(b);
  }
 }
 if(!forms.length&&!grid.length)return null;
 if(active.size===native.length&&native.every(b=>active.has(key(b))))return null;
 return {cuts:[...active.values()],forms,grid};
}

export function refineNativeTurnGroups(input,bridges,entry){
 const features=entry.sequence.map(([f])=>f);
 const sequence=features.join('/');
 // These compound joins have independent evidence in the normative
 // sequence. A simple three-stroke frame already has its own template.
 const compoundJoin=['横撇/竖钩','横折/横/竖折折钩','竖/横折/横/竖钩','竖/横折钩/竖/竖'].some(pattern=>sequence.includes(pattern));
 if(!compoundJoin&&!sequence.includes('竖/横折钩/竖'))return null;
 const native=endpointsFor(input).bridges;
 let current=bridges;
 for(const paths of nativeGroups(input,native)){
  const segments=paths.flat(),points=new Set(segments.map(s=>s.start.join(',')));
  const belongs=b=>b.every(p=>points.has(p.join(',')));
  const local=native.filter(belongs);
  if(local.length<2)continue;
  const plan=nativeTurnGroup(segments,local,features);
  if(!plan||current.some(b=>!belongs(b)&&b.some(p=>points.has(p.join(',')))))continue;
  if(!compoundJoin&&!plan.forms.some(({head,elbow})=>plan.grid.some(([a,b])=>
    head[0][0]<a[0]&&b[0]<elbow[0][0]&&Math.abs(a[1]-head[0][1])<3)))continue;
  const old=current.filter(belongs),keys=new Set(old.map(bridgeKey));
  if(keys.size===plan.cuts.length&&plan.cuts.every(b=>keys.has(bridgeKey(b))))continue;
  const outline={path:tool.svg.convertPathsToSVGPath(paths)};
  const split=extract(outline,plan.cuts);
  if(split.log.some(e=>e.cls==='error')||split.medians.some(m=>!m))continue;
  if(!plan.forms.every(({kind,head,elbow})=>split.medians.some(line=>kind==='横撇'?followsFallingTurn(line,head,elbow):
    kind==='弓'?line.some(p=>p[1]>head[1][1]+60)&&line.some(p=>p[1]<head[0][1]-60)&&line.some(p=>p[0]>=elbow[0][0]-15&&Math.abs(p[1]-head[0][1])<50):
    followsFold(line,head,elbow))))continue;
  current=[...current.filter(b=>!belongs(b)),...plan.cuts];
 }
 if(current===bridges)return null;
 const next=extract(input,current);
 return next.raw.length===entry.count&&next.medians.every(Boolean)&&!next.log.some(e=>e.cls==='error')?{bridges:current,result:next}:null;
}
