import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';

// Integrate symmetric differences across horizontal sections of the native
// vector outlines. Browser measurement remains authoritative at 1024 pixels.
function sections(path){
 const rows=new Map();
 for(const loop of tool.svg.convertSVGPathToPaths(path)){
  const poly=tool.svg.getPolygonApproximation(loop,4);
  for(let i=0;i<poly.length;i++){
   const a=poly[i],b=poly[(i+1)%poly.length];
   for(let row=Math.ceil((Math.min(a[1],b[1])-.5)/4);4*row+.5<Math.max(a[1],b[1]);row++){
    const x=a[0]+(4*row+.5-a[1])*(b[0]-a[0])/(b[1]-a[1]);
    if(!rows.has(row))rows.set(row,[]);
    rows.get(row).push(x);
   }
  }
 }
 for(const hits of rows.values())hits.sort((a,b)=>a-b);
 return rows;
}
// A seam traced in both directions joins two faces at zero width.
export function hasRetracedSeam(path){
 return tool.svg.convertSVGPathToPaths(path).some(loop=>{
  const edges=new Set();
  for(const {start,end,control} of loop){
   if(control)continue;
   if(edges.has(end+'|'+start))return true;
   edges.add(start+'|'+end);
  }
  return false;
 });
}

// A cut running almost tangent to a curve can leave a long sliver that
// rasterizes into detached islands. Natural pointed tips narrow only briefly.
export function hasThinTail(path,cache){
 if(!cache.has(path))cache.set(path,sections(path));
 let previous=[],lastRow;
 for(const [row,hits] of [...cache.get(path)].sort((a,b)=>a[0]-b[0])){
  const next=[];
  for(let i=0;i+1<hits.length;i+=2){
   if(hits[i+1]-hits[i]>=2)continue;
   const x=(hits[i+1]+hits[i])/2;
   const run=1+(lastRow===row-1?Math.max(0,...previous.filter(p=>Math.abs(p.x-x)<=10).map(p=>p.run)):0);
   if(run>=6)return true;
   next.push({x,run});
  }
  previous=next;lastRow=row;
 }
 return false;
}

export function inkDifference(path,strokes,cache=new Map()){
 const scan=path=>{
  if(!cache.has(path))cache.set(path,sections(path));
  return cache.get(path);
 };
 const original=scan(path),union=new Map();
 for(const stroke of strokes)for(const [y,hits] of scan(stroke)){
  if(!union.has(y))union.set(y,[]);
  for(let i=0;i+1<hits.length;i+=2)union.get(y).push([hits[i],1],[hits[i+1],-1]);
 }
 let difference=0;
 for(const y of new Set([...original.keys(),...union.keys()])){
  const events=union.get(y)??[];
  for(const x of original.get(y)??[])events.push([x,0]);
  events.sort((a,b)=>a[0]-b[0]);
  let previous=0,depth=0,inside=false;
  for(const [x,change] of events){
   if(inside!==(depth>0))difference+=4*(x-previous);
   if(change)depth+=change;else inside=!inside;
   previous=x;
  }
 }
 return difference;
}
