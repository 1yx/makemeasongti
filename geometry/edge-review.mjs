// Use both original boundaries, before the median algorithm repairs width gaps.
import {measure, makeInside, gapsOf} from './outer-edge-median.mjs';
import {pathToRings} from './outline-median.mjs';
import {dist} from './edge-measure.mjs';

import {hasStem} from './ti-median.mjs';
import {bounds} from './shared.mjs';
const supported=new Set(['横','竖','竖钩','撇','竖撇','平撇','捺','提','斜钩']);
const degrees=(x,y,u,v)=>Math.atan2(x*v-y*u,x*u+y*v)*180/Math.PI;

// A straight stroke cannot go out and return to the same neighbourhood.
// Keep this separate from outline continuity: a smooth silhouette may hide a loop.
function loop(line){
 for(let i=0;i<line.length-2;i++){
  let arc=0;
  for(let j=i+1;j<line.length;j++){
   arc+=dist(line[j-1],line[j]);
   if(arc>=48&&dist(line[i],line[j])<15)return Math.round(arc);
  }
 }
}

function boundaries(ring,name,line){
 let [x,y]=line[0], [X,Y]=line.at(-1);
 let dx=X-x,dy=Y-y;
 if(name==='竖钩'||name==='竖'){dx=0;dy=-1}
 if(name==='斜钩'){
   [X,Y]=line.reduce((a,b)=>a[1]<b[1]?a:b);
   dx=X-x;dy=Y-y;
 }
 const len=Math.hypot(dx,dy);
 if(!len)return [];
 const axis=([a,b])=>(a*dx+b*dy)/len;
 const proj=ring.map(axis),lo=Math.min(...proj),hi=Math.max(...proj),span=hi-lo;
 if(span<100)return [];
 const start=proj.indexOf(lo),end=proj.indexOf(hi);
 const [l,b,r,t]=bounds(ring);
 // A vertical rising stroke has a deliberate left spur at the stem junction.
 const stem=name==='提' && t-b>(r-l)*1.35 && hasStem(ring,l,b,r-l,t-b);
 const spur=stem?ring.find(([x])=>x===l):null;
 const protectedPart=p=>spur && p[1]<spur[1]+65 && p[0]<l+0.52*(r-l);
 return [1,-1].map(step=>{
  const chain=[ring[start]];
  for(let i=start;i!==end;){i=(i+step+ring.length)%ring.length;chain.push(ring[i])}
  return {chain,protectedPart,position:p=>axis(p)-lo,span}
 });
}

function inspect(ring,inside,{chain,protectedPart,position,span},name){
 const {raw}=measure(ring,chain,inside);
 const {headSerif,tailSerif,rBody}=gapsOf(raw);
 if(!rBody)return;
 const head=name==='横'?36:name==='提'?145:84;
 const tail=name==='横'?146:name==='斜钩'?245:name==='竖钩'?130:name==='捺'?155:58;
 const at=i=>position(raw[i].p);
 const start=headSerif?.[1]??0,end=tailSerif?.[0]??raw.length-1;
 // Compare tangents over 16 units on either side. A gradual turn has
 // similar curvature on the adjacent windows, unlike a corner or notch.
 for(let i=6;i+6<raw.length;i++){
  const s=at(i);
  if(s<head||s>span-tail||protectedPart(raw[i].p))continue;
  if(i<=start||i>=end)continue;
  const turn=j=>degrees(raw[j-2].tx,raw[j-2].ty,raw[j+2].tx,raw[j+2].ty);
  const angle=Math.abs(turn(i)),change=Math.max(Math.abs(turn(i)-turn(i-4)),Math.abs(turn(i)-turn(i+4)));
  if(angle<52||change<42)continue;
  // A turn of the normal alone can inflate the width. Require actual
  // displacement of the raw edge on a longer chord as well.
  const a=raw[i-6].p,b=raw[i+6].p,p=raw[i].p;
  const depth=Math.abs((p[0]-a[0])*(b[1]-a[1])-(p[1]-a[1])*(b[0]-a[0]))/Math.max(dist(a,b),1);
  if(depth<12)continue;
  const widths=raw.slice(i-4,i+5).map(t=>2*t.rayR).filter(x=>x>0);
  if(widths.length<3)continue;
  const delta=Math.max(...widths)-Math.min(...widths);
  if(delta<Math.max(9,.35*rBody)&&angle<75)continue;
  return {rule:'笔缘不连续',detail:'笔身 ('+raw[i].p.map(Math.round).join(', ')+') 附近切线转角 '+Math.round(angle)+'°，相邻转角差 '+Math.round(change)+'°，宽度变化 '+Math.round(delta)+' 单位',point:raw[i].p};
 }
}
export function medianLoopReview(name,line){
 if(!supported.has(name)||!line?.length)return;
 if(name==='竖'||name==='横'){
  const back=loop(line);
  if(back)return {rule:'直笔中线回绕',detail:'中线行进 '+back+' 单位后又回到原位附近'};
 }
}
export function edgeReview(path,name,line){
 const loopHit=medianLoopReview(name,line);
 if(loopHit)return loopHit;
 if(!path||!supported.has(name)||!line?.length)return;
 const rings=pathToRings(path);
 if(rings.length!==1)return;
 const ring=rings[0],inside=makeInside(ring);
 for(const side of boundaries(ring,name,line)){
  const hit=inspect(ring,inside,side,name);
  if(hit)return hit;
 }
}
