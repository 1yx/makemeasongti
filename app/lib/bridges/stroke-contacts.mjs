// At a branch, extend a native stroke edge through the contact. A diagonal
// that leads into the next junction can give part of a hook or stem to its
// neighbour without changing either the count or the combined outline.
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {extract,endpointsFor} from '../bridge-core.mjs';
import {bounds,bridgeKey,defaultReversed,distance} from './shared.mjs';

const equal=(a,b)=>a[0]===b[0]&&a[1]===b[1];
function replaceContact(input,state,entry,slots,cuts,match){
 const split=extract(input,cuts);
 if(split.raw.length!==entry.count||split.log.some(l=>l.cls==='error')||split.medians.some(m=>!m))return null;
 const order=state.order.map(j=>split.raw.indexOf(state.result.raw[j]));
 if(order.some((j,i)=>j<0&&!slots.includes(i)))return null;
 const used=new Set(order.filter((_,i)=>!slots.includes(i)));
 const regions=split.raw.flatMap((_,j)=>used.has(j)?[]:[j]);
 if(regions.length!==slots.length)return null;
 const assigned=match(regions,split);
 if(!assigned||assigned.includes(undefined)||new Set(assigned).size!==slots.length)return null;
 const reversed=[];
 for(const [i,j] of order.entries())if(!slots.includes(i))reversed[j]=state.reversed[state.order[i]];
 for(const [k,i] of slots.entries()){
  const j=assigned[k],old=state.result.medians[state.order[i]];
  order[i]=j;reversed[j]=defaultReversed(entry.sequence[i][0],split.medians[j],state.reversed[state.order[i]]?[...old].reverse():old);
 }
 return {bridges:cuts,result:split,order,reversed};
}

export function restoreBranchContact(input,entry,state,locked){
 const begins=entry.sequence.flatMap(([f],i)=>f==='横'&&['竖','竖钩'].includes(entry.sequence[i+1]?.[0])&&
  entry.sequence[i+2]?.[0]==='撇'&&[i,i+1,i+2].every(k=>!locked.has(k))?[i]:[]);
 if(!begins.length)return null;
 const vertices=endpointsFor(input).endpoints.filter(e=>e.corner).map(e=>e.point);
 const keys=new Set(state.bridges.map(bridgeKey));
 for(const wall of state.bridges){
  const [top,bottom]=[...wall].sort((a,b)=>b[1]-a[1]),h=top[1]-bottom[1];
  if(top[0]!==bottom[0]||h<14||h>55)continue;
  for(const tl of vertices.filter(p=>p[1]===top[1]&&top[0]-p[0]>20&&top[0]-p[0]<115)){
   const leg=state.bridges.find(c=>c.some(p=>equal(p,tl))&&c.some(p=>p[0]===tl[0]&&p[1]<bottom[1]-h));
   if(!leg)continue;
   for(const branch of vertices.filter(p=>p[1]===bottom[1]&&p[0]<tl[0]-5&&p[0]>tl[0]-2*h)){
    const required=[wall,leg,[tl,top],[branch,bottom]],keep=new Set(required.map(bridgeKey));
    const ends=new Set([...wall,...leg,branch].map(String));
    const cuts=state.bridges.filter(c=>!c.every(p=>ends.has(String(p)))||keep.has(bridgeKey(c)));
    cuts.push(...required.filter(c=>!keys.has(bridgeKey(c))));
    if(cuts.length===state.bridges.length&&cuts.every(c=>keys.has(bridgeKey(c))))continue;
    for(const start of begins){
     const slots=[start,start+1,start+2];
     const trial=replaceContact(input,state,entry,slots,cuts,(regions,r)=>{
      const horizontal=regions.find(j=>{const [l,b,x,t]=bounds(r.medians[j]);return l<branch[0]-25&&x>top[0]+25&&b>=bottom[1]-h/2&&t<=top[1]+h/2;});
      const stem=regions.find(j=>{const [l,b,x,t]=bounds(r.medians[j]);return b<bottom[1]-2*h&&t>top[1]+h&&l>branch[0]&&x<top[0]+2*h;});
      const falling=regions.find(j=>j!==stem&&j!==horizontal&&r.medians[j].some(p=>p[0]<branch[0]-h&&p[1]<bottom[1]-h));
      return [horizontal,stem,falling];
     });
     if(trial)return trial;
    }
   }
  }
 }
 return null;
}

export function restoreHookContact(input,entry,state,locked){
 const slots=entry.sequence.flatMap(([f],i)=>f==='横撇'&&entry.sequence[i+1]?.[0]==='竖钩'&&
  !locked.has(i)&&!locked.has(i+1)?[i]:[]);
 if(!slots.length)return null;
 const paths=tool.svg.convertSVGPathToPaths(input.path),edges=paths.flat();
 const vertices=endpointsFor(input).endpoints.map(e=>e.point);
 const polygons=paths.map(path=>tool.svg.getPolygonApproximation(path,4));
 for(const bridge of state.bridges){
  const [a,far]=[...bridge].sort((p,q)=>q[1]-p[1]);
  // A previous split can end at the first corner below the contact.
  // Compare with the local edge continuation, independent of glyph scale.
  const drop=a[1]-far[1];
  if(drop<=0||Math.abs(a[0]-far[0])>drop*.45)continue;
  for(const s of edges){
   if(s.control||!equal(s.start,a)&&!equal(s.end,a))continue;
   const origin=equal(s.start,a)?s.end:s.start,dx=a[0]-origin[0],dy=a[1]-origin[1];
   if(dx<16||Math.abs(dy)>dx*.35)continue;
   for(const b of vertices){
    const length=b[0]-a[0];
    if(length<8||length>dx||length>drop||Math.abs(b[1]-a[1]-length*dy/dx)>2)continue;
    if(![.2,.5,.8].every(t=>polygons.filter(p=>tool.svg.polygonContainsPoint(p,a.map((v,k)=>v+t*(b[k]-v)))).length%2))continue;
    const cuts=[...state.bridges.filter(c=>c!==bridge),[a,b]];
    for(const i of slots){
     const trial=replaceContact(input,state,entry,[i,i+1],cuts,(regions,r)=>{
      const falling=regions.find(j=>{const [l,y,x,h]=bounds(r.medians[j]);return l<a[0]-dx&&x>b[0]+length&&h>a[1]+length&&Math.abs(y-a[1])<length/2;});
      const hook=regions.find(j=>j!==falling&&r.medians[j].some(p=>p[1]<far[1]-dx)&&
       r.medians[j].some(p=>distance(p,b)<length));
      return [falling,hook];
     });
     if(trial)return trial;
    }
   }
  }
 }
 return null;
}

function rectangularHoles(paths){
 return paths.filter(path=>path.length===4&&path.every(edge=>!edge.control&&
  (edge.start[0]===edge.end[0]||edge.start[1]===edge.end[1])))
  .map(path=>bounds(path.map(edge=>edge.start)));
}

// A 日 or 皿 frame has an uninterrupted elbow and a separately written
// closing horizontal. Rewire only a misplaced cut on that same frame.
export function restoreDividedFrame(input,entry,state,locked){
 const layouts=[
  {names:['竖','横折','横','横'],vertical:false},
  {names:['竖','横折','竖','竖','横'],vertical:true},
 ];
 const starts=layouts.flatMap(layout=>entry.sequence.flatMap((_,i)=>
  layout.names.every((name,k)=>entry.sequence[i+k]?.[0]===name&&!locked.has(i+k))?[{...layout,i}]:[]));
 if(!starts.length)return null;
 const paths=tool.svg.convertSVGPathToPaths(input.path);
 const holes=rectangularHoles(paths);
 const edges=paths.flat().filter(s=>!s.control&&s.start[1]===s.end[1]).map(s=>[s.start,s.end].sort((a,b)=>a[0]-b[0]));
 for(const {names,vertical,i} of starts)for(const [l,b,r,t] of holes){
  const row=holes.filter(h=>h[1]===b&&h[3]===t&&h[0]>=l).sort((a,b)=>a[0]-b[0]);
  const upper=holes.find(h=>h[0]===l&&h[2]===r&&h[1]>t+10&&h[1]<t+50);
  if(vertical?(row.length!==3||row.some((h,k)=>k&&h[0]-row[k-1][2]>105)):!upper)continue;
  const right=vertical?row[2][2]:r,top=vertical?t:upper[3];
  const edge=edges.find(([a,z])=>vertical?a[1]>top+10&&a[1]<top+50&&Math.abs(a[0]-l)<20&&z[0]>right-40:
   a[0]===l&&z[0]===r&&a[1]<b-10&&a[1]>b-50);
  if(!edge)continue;
  const h=Math.abs(edge[0][1]-(vertical?top:b));
  const add=vertical?[[l,top],edge[0]]:[[right,b],edge[1]];
  if(state.bridges.some(c=>bridgeKey(c)===bridgeKey(add)))continue;
  const bad=state.bridges.filter(c=>vertical?
   c.some(p=>equal(p,[right,top]))&&c.some(([x,y])=>x>right+h&&x<right+4*h&&Math.abs(y-top)<h):
   c.some(p=>equal(p,edge[0]))&&c.some(([x,y])=>x<l&&x>l-2*h&&y<edge[0][1]&&y>edge[0][1]-2*h));
  if(bad.length!==1)continue;
  const cuts=[...state.bridges.filter(c=>c!==bad[0]),add];
  const slots=names.map((_,k)=>i+k);
  const trial=replaceContact(input,state,entry,slots,cuts,(regions,result)=>{
   const boxes=new Map(regions.map(j=>[j,bounds(result.medians[j])]));
   const find=predicate=>regions.find(j=>predicate(...boxes.get(j)));
   const stem=x=>find((a,y,z,v)=>a>x-4*h&&z<x+h&&y<b+h&&v>top-h);
   const fold=find((a,y,z,v)=>Math.abs(a-l)<1.5*h&&z>=right-h&&v>=top-h&&y<=b+h);
   if(fold===undefined)return null;
   const line=result.medians[fold];
   if(!line.some(([x,y])=>x>=right-h&&y>top-h)||!line.some(([x,y])=>x>=right-h&&y<b+h))return null;
   const horizontal=y=>find((a,lo,z,hi)=>a<l+1.5*h&&z>right-1.5*h&&hi-lo<2*h&&Math.abs((hi+lo)/2-y)<1.5*h);
   return vertical?[stem(l),fold,stem(row[1][0]),stem(row[2][0]),horizontal(b-h/2)]:
    [stem(l),fold,horizontal(t+h/2),horizontal(b-h/2)];
  });
  if(trial)return trial;
 }
 return null;
}

// In a frame pierced by a vertical stroke, finish the crossing at the
// top edge together with the cut that frees the left wall from the elbow.
export function restorePiercedFrame(input,entry,state,locked){
 const names=['竖','横折','横','竖'];
 const starts=entry.sequence.flatMap((_,i)=>names.every((f,k)=>entry.sequence[i+k]?.[0]===f&&!locked.has(i+k))?[i]:[]);
 if(!starts.length)return null;
 const paths=tool.svg.convertSVGPathToPaths(input.path);
 const holes=rectangularHoles(paths);
 const vertices=endpointsFor(input).endpoints.map(e=>e.point);
 const has=p=>vertices.some(q=>equal(p,q));
 const old=new Set(state.bridges.map(bridgeKey));
 for(const [l,b,x,t] of holes)for(const [z,b2,r,t2] of holes){
  if(b!==b2||t!==t2||z<x+12||z>x+108||t-b<65)continue;
  for(const [,y] of vertices.filter(p=>p[0]===x&&p[1]>t+10&&p[1]<t+52)){
   if(!has([z,y])||!old.has(bridgeKey([[x,y],[x,t]]))||!old.has(bridgeKey([[z,y],[z,t]])))continue;
   const h=y-t,shoulder=vertices.filter(([u,v])=>v===y&&Math.abs(u-l)<h/2);
   if(shoulder.length!==1)continue;
   const add=[[[l,t],shoulder[0]],[[x,y],[z,y]],[[x,t],[z,t]]].filter(c=>!old.has(bridgeKey(c)));
   if(!add.length)continue;
   const cuts=[...state.bridges,...add];
   for(const i of starts){
    const trial=replaceContact(input,state,entry,[i,i+1,i+2,i+3],cuts,(regions,result)=>{
     const find=fn=>regions.find(j=>fn(...bounds(result.medians[j])));
     const side=find((a,lo,end,hi)=>a>l-4*h&&end<l+h/2&&lo<b&&hi>t);
     const fold=find((a,lo,end,hi)=>Math.abs(a-l)<h&&lo<b&&end>=r&&hi>=t);
     const base=find((a,lo,end,hi)=>Math.abs(a-l)<h&&end>r-h&&hi-lo<h&&Math.abs(hi-b)<2*h);
     const upright=find((a,lo,end,hi)=>a>x-h&&end<z+2*h&&lo<b-2*h&&hi>t+2*h);
     if(fold===undefined||!result.medians[fold].some(([u,v])=>u>=r&&v>t))return null;
     return [side,fold,base,upright];
    });
    if(trial)return trial;
   }
  }
 }
 return null;
}
