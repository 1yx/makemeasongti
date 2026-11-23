// Three cuts can bound a triangular face inside a solid junction. The
// extractor traces each outer arm and leaves the face out of every stroke.
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {bridgeKey} from './shared.mjs';

const key=p=>p.join(',');
const unit=(from,to)=>{
 const dx=to[0]-from[0],dy=to[1]-from[1],n=Math.hypot(dx,dy)||1;
 return [dx/n,dy/n];
};
const turn=(a,b,c)=>{
 const u=unit(a,b),v=unit(b,c);
 return 1-u[0]*v[0]-u[1]*v[1];
};

export function fillJunctionFaces(input,bridges,strokes){
 const edges=new Set(bridges.map(bridgeKey)),neighbors=new Map(),triangles=[];
 for(const [a,b] of bridges){
  for(const [from,to] of [[a,b],[b,a]]){
   const k=key(from);
   if(!neighbors.has(k))neighbors.set(k,[]);
   neighbors.get(k).push(to);
  }
 }
 for(const [a,b] of bridges)for(const c of neighbors.get(key(a))){
  if(key(c)>key(a)&&key(c)>key(b)&&edges.has(bridgeKey([b,c])))triangles.push([a,b,c]);
 }
 if(!triangles.length)return strokes;
 const {svg}=tool;
 const polygon=p=>svg.getPolygonApproximation(p,4);
 const original=svg.convertSVGPathToPaths(input.path).map(polygon);
 const outlines=strokes.map(p=>svg.convertSVGPathToPaths(p));
 const masks=outlines.map(paths=>paths.map(polygon));
 const contains=(polys,p)=>polys.filter(poly=>svg.polygonContainsPoint(poly,p)).length%2===1;
 const fixed=[...strokes];
 for(const t of triangles){
  const center=[0,1].map(d=>(t[0][d]+t[1][d]+t[2][d])/3);
  const probes=[center,...t.map(p=>p.map((v,d)=>(center[d]+3*v)/4))];
  if(!probes.every(p=>contains(original,p)&&!masks.some(mask=>contains(mask,p))))continue;
  let best=null;
  const sides=t.map((a,j)=>[a,t[(j+1)%3]]);
  for(const [i,paths] of outlines.entries()){
   if(paths.length!==1)continue;
   const path=paths[0];
   const matches=sides.map(edge=>path.find(s=>!s.control&&bridgeKey([s.start,s.end])===bridgeKey(edge)));
   const count=matches.filter(Boolean).length;
   if(!count)continue;
   // Symmetric difference of this stroke boundary and the empty triangle:
   // cancel common seams, then join the remaining original curve segments.
   const remaining=path.filter(s=>!matches.includes(s));
   const j=matches.findIndex(Boolean);
   const forward=key(matches[j].start)!==key(sides[j][0]);
   for(const [k,[a,b]] of sides.entries())if(!matches[k])remaining.push(forward?{start:a,end:b}:{start:b,end:a});
   const byStart=new Map(remaining.map(s=>[key(s.start),s]));
   if(byStart.size!==remaining.length||!remaining.length)continue;
   const cycle=[];
   let segment=remaining[0];
   while(segment&&byStart.delete(key(segment.start))){
    cycle.push(segment);segment=byStart.get(key(segment.end));
   }
   if(byStart.size||key(cycle.at(-1).end)!==key(cycle[0].start))continue;
   const bends=cycle.reduce((cost,s,k)=>{
    if(!t.some(p=>key(p)===key(s.start)))return cost;
    const prev=cycle[(k+cycle.length-1)%cycle.length];
    return cost+turn(prev.control??prev.start,s.start,s.control??s.end);
   },0);
   if(!best||count>best.count||count===best.count&&bends<best.bends)best={i,path:cycle,count,bends};
  }
  if(!best)continue;
  const {i,path}=best;
  outlines[i]=[path];
  masks[i]=[polygon(path)];
  fixed[i]=svg.convertPathsToSVGPath([path]);
 }
 return fixed;
}

// When all three cuts appear on the same stroke they can excise its own
// corner. Remove the cycle only if re-extraction preserves every other pen.
export function singleStrokeTriangles(bridges,strokes){
 const edges=new Map(bridges.map(b=>[bridgeKey(b),b]));
 const cycles=[];
 for(const [i,path] of strokes.entries()){
  const cuts=tool.svg.convertSVGPathToPaths(path).flat()
   .filter(s=>!s.control).map(s=>edges.get(bridgeKey([s.start,s.end]))).filter(Boolean);
  for(const [n,[a,b]] of cuts.entries())for(const side of cuts.slice(n+1)){
   const shared=side.find(p=>key(p)===key(a)||key(p)===key(b));
   if(!shared)continue;
   const third=side.find(p=>key(p)!==key(shared));
   if(!third)continue;
   const last=edges.get(bridgeKey([key(shared)===key(a)?b:a,third]));
   if(last&&cuts.includes(last)){
    const cycle=[cuts[n],side,last];
    if(!cycles.some(c=>c.i===i&&cycle.every(b=>c.cuts.includes(b))))cycles.push({i,cuts:cycle});
   }
  }
 }
 return cycles;
}
