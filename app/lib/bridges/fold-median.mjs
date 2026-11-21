import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {bounds} from './shared.mjs';

// Recover a thin horizontal head that was missed while tracing the stem.
export function recoverFoldMedian(outline, median) {
 const polygons=tool.svg.convertSVGPathToPaths(outline).map(path=>tool.svg.getPolygonApproximation(path,4));
 const [left,bottom,right,top]=bounds(polygons.flat());
 const vertical=median.slice(1).map((p,i)=>[median[i],p])
  .filter(([a,b])=>Math.abs(a[1]-b[1])>4*Math.abs(a[0]-b[0]))
  .sort(([a,b],[c,d])=>Math.abs(d[1]-c[1])-Math.abs(b[1]-a[1]))[0];
 if(!vertical||Math.abs(vertical[0][1]-vertical[1][1])<(top-bottom)*.35)return null;
 const stem=(vertical[0][0]+vertical[1][0])/2;
 if(stem-left<(right-left)*.45)return null;
 const inside=point=>polygons.filter(poly=>tool.svg.polygonContainsPoint(poly,point)).length%2===1;
 const tail=[...median].sort((a,b)=>a[1]-b[1])[0];
 const rows=x=>{
  const ys=[];
  for(const poly of polygons)for(let i=0;i<poly.length;i++){
   const a=poly[i],b=poly[(i+1)%poly.length];
   if((a[0]>x)===(b[0]>x))continue;
   ys.push(a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]));
  }
  ys.sort((a,b)=>a-b);
  return ys.flatMap((y,i)=>i%2===0&&ys[i+1]-y>2?[(y+ys[i+1])/2]:[]);
 };
 function segmentInside(a,b){
  const steps=Math.max(1,Math.ceil(Math.hypot(a[0]-b[0],a[1]-b[1])/2));
  for(let i=0;i<=steps;i++)if(!inside(a.map((x,d)=>x+(b[d]-x)*i/steps)))return false;
  return true;
 }
 const head=[];
 const steps=Math.ceil((stem-left)/3);
 for(let i=0;i<=steps;i++){
  const x=left+(stem-left)*(.035+.965*i/steps);
  const previous=head.at(-1);
  const y=rows(x).filter(y=>y>bottom+(top-bottom)*.65&&(!previous||segmentInside(previous,[x,y])))
   .sort((a,b)=>Math.abs(a-(previous?.[1]??top))-Math.abs(b-(previous?.[1]??top)))[0]??
   (previous&&segmentInside(previous,[x,previous[1]])?previous[1]:undefined);
  if(y===undefined)break;
  head.push([x,y]);
 }
 const end=head.at(-1), shoulder=[stem,Math.max(...vertical.map(p=>p[1]))];
 while(shoulder[1]+2<top&&inside([stem,shoulder[1]+2]))shoulder[1]+=2;
 if(!end||end[0]<left+(stem-left)*.8||!inside(shoulder))return null;
 // The actual fold can wrap around a narrow cut. Join the head to the
 // traced stem through ink, including around that cut if needed.
 const step=2, queue=[[0,0]], previous=new Map([['0,0',null]]);
 const offsets=[[1,0],[-1,0],[0,1],[0,-1]];
 for(let i=0;i<queue.length;i++){
  const point=([x,y])=>[end[0]+x*step,end[1]+y*step];
  const cell=queue[i],p=point(cell);
  if(segmentInside(p,shoulder)){
   const turn=[shoulder];
   for(let q=cell;q;q=previous.get(q.join(',')))turn.unshift(point(q));
   const points=[...head.slice(0,-1),...turn];
   const simplified=[points[0]];
   for(let a=0;a<points.length-1;){
    let b=a<head.length-1?head.length-1:points.length-1;
    while(b>a+1&&!segmentInside(points[a],points[b]))b--;
    simplified.push(points[b]);a=b;
   }
   const foot=[stem,Math.min(...vertical.map(p=>p[1]))];
   if(!segmentInside(shoulder,foot))return null;
   return [...simplified,foot,...(segmentInside(foot,tail)?[tail]:[])];
  }
  for(const [dx,dy] of offsets){
   const next=[cell[0]+dx,cell[1]+dy],key=next.join(','),q=point(next);
   if(q[0]<end[0]||q[0]>right||q[1]<shoulder[1]-8||q[1]>top||previous.has(key)||!segmentInside(p,q))continue;
   previous.set(key,cell);queue.push(next);
  }
 }
 return null;
}
