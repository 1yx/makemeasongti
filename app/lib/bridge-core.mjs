import {tool,fixStrokes} from '../../scripts/upstream-vector-validation/tool.mjs';
import {fillJunctionFaces} from './bridges/junction-faces.mjs';
export function mediansFor(raw,medianCache=null){
 return raw.map(path=>{if(medianCache?.has(path))return medianCache.get(path);let median;try{median=tool.median_util.findStrokeMedian(path);}catch{median=null;}medianCache?.set(path,median);return median;});
}
// The upstream tracer can exit early when two cuts cross inside ink.
// Close a single unvisited run along its two existing cuts to their intersection.
function recoverMissedRun(input, bridges, result){
 const errors=result.log.filter(e=>e.cls==='error');
 if(errors.length!==1||errors[0].message!=='Stroke extraction missed some path segments.')return result;
 const svg=tool.svg, key=s=>bridgeKey([s.start,s.end])+'|'+String(s.control??'');
 const used=new Set(result.strokes.flatMap(path=>svg.convertSVGPathToPaths(path).flat().map(key)));
 let run;
 for(const path of svg.convertSVGPathToPaths(input.path)){
  const starts=path.flatMap((s,i)=>!used.has(key(s))&&used.has(key(path[(i+path.length-1)%path.length]))?[i]:[]);
  if(path.every(s=>!used.has(key(s)))||starts.length>1||(run&&starts.length))return result;
  if(!starts.length)continue;
  run=[];
  for(let i=starts[0];!used.has(key(path[i]));i=(i+1)%path.length)run.push(path[i]);
 }
 if(!run)return result;
 const start=run[0].start,end=run.at(-1).end;
 const arms=p=>bridges.filter(b=>b.some(q=>String(q)===String(p))).map(b=>b.find(q=>String(q)!==String(p)));
 const cross=(a,b)=>a[0]*b[1]-a[1]*b[0],sub=(a,b)=>[a[0]-b[0],a[1]-b[1]];
 const corners=[];
 for(const a of arms(start))for(const b of arms(end)){
  const u=sub(a,start),v=sub(b,end),den=cross(u,v);
  if(!den)continue;
  const delta=sub(end,start),t=cross(delta,v)/den,h=cross(delta,u)/den;
  if(t>0&&t<1&&h>0&&h<1)corners.push(start.map((x,i)=>x+t*u[i]));
 }
 if(corners.length!==1)return result;
 const corner=corners[0],path=svg.convertPathsToSVGPath([[...run,{start:end,end:corner},{start:corner,end:start}]]);
 if(!mediansFor([path])[0])return result;
 return {strokes:[...result.strokes,path],log:result.log.filter(e=>e!==errors[0])};
}
export function extract(input,bridges){
 const extracted=recoverMissedRun(input,bridges,extractRegions(input,bridges));
 const raw=input.recover_junctions?fillJunctionFaces(input,bridges,extracted.strokes):extracted.strokes,medians=mediansFor(raw);
 const preserve_bridges=input.cut_style==='rounded'?(input.preserve_bridges||[]):bridges;
 let strokes=input.cut_style==='rounded'?fixStrokes(raw,{preserveBridges:preserve_bridges,preservePrecision:input.cap_precision!=='legacy_integer'}):raw;
 if(input.cut_style!=='rounded'&&input.contours?.length){
  const key=path=>tool.svg.convertSVGPathToPaths(path).flat().map(s=>JSON.stringify([s.start,s.control||null,s.end])).sort().join(';');
  const originals=new Map(),keys=raw.map(key),counts=new Map();
  for(const path of input.contours){const k=key(path);originals.set(k,originals.has(k)?null:path);}
  for(const k of keys)counts.set(k,(counts.get(k)||0)+1);
  strokes=keys.map((k,i)=>counts.get(k)===1&&originals.get(k)||strokes[i]);
 }
 return {raw,strokes,medians,preserve_bridges,log:extracted.log};
}
export function endpointsFor(input){
 const result=tool.stroke_extractor.getBridges(input.path);
 for(const {point} of input.bridgeJunctions??[])result.endpoints.push({point,corner:true});
 return result;
}

// Cast a ray in glyph coordinates (positive y is up) from an endpoint toward a direction, to the nearest existing bridge.
// dir：up 正上、down 正下、right 正右、left 正左（审查页「向上／向下／向左／向右建桥」）。
const DIRECTIONS={up:[0,1],down:[0,-1],right:[1,0],left:[-1,0]};
const SIDE={up:'上方',down:'下方',right:'右方',left:'左方'};
export function bridgeToward(point, bridges, dir='up') {
 const d=DIRECTIONS[dir];
 if(!d)throw Error('投影方向无效');
 const hits=[];
 for(const bridge of bridges){
  const [a,b]=bridge;
  // 沿射线走：竖直的射线要桥不竖直，水平的射线要桥不水平
  if(d[0]===0?a[0]===b[0]:a[1]===b[1])continue;
  const t=d[0]===0?(point[0]-a[0])/(b[0]-a[0]):(point[1]-a[1])/(b[1]-a[1]);
  if(t<0||t>1)continue;
  const q=d[0]===0?[point[0],a[1]+t*(b[1]-a[1])]:[a[0]+t*(b[0]-a[0]),point[1]];
  const far=(q[0]-point[0])*d[0]+(q[1]-point[1])*d[1];
  if(far<=0.001)continue;
  hits.push({point:q,bridge,far});
 }
 hits.sort((x,y)=>x.far-y.far);
 if(!hits.length)throw Error(`端点正${SIDE[dir]}没有切分桥`);
 if(hits[1]&&Math.abs(hits[0].far-hits[1].far)<0.001)
  throw Error('交点同时位于多条桥上，请手工选择端点');
 return {point:hits[0].point,bridge:hits[0].bridge};
}
export const bridgeAbove=(point,bridges)=>bridgeToward(point,bridges,'up');

function splitProjectedFace(input,cuts,junction,cut){
 const same=(a,b)=>String(a)===String(b);
 const source=cut.find(p=>!same(p,junction.point));
 const base=extractRegions(input,cuts.filter(b=>b!==cut));
 const key=bridgeKey(junction.bridge);
 const matches=[];
 for(const [i,stroke] of base.strokes.entries()){
  const paths=tool.svg.convertSVGPathToPaths(stroke);
  if(!paths.some(p=>p.some(s=>same(s.start,source))))continue;
  let found=false;
  const divided=paths.map(p=>p.flatMap(s=>{
   if(s.control||bridgeKey([s.start,s.end])!==key)return [s];
   found=true;
   return [{start:s.start,end:junction.point},{start:junction.point,end:s.end}];
  }));
  if(found)matches.push({i,divided});
 }
 if(matches.length!==1)throw Error('无法唯一确定投影建桥要切分的笔画区域');
 const {i,divided}=matches[0];
 const split=tool.stroke_extractor.getStrokes(tool.svg.convertPathsToSVGPath(divided),[cut]);
 if(split.strokes.length!==2||split.log.some(l=>l.cls==='error'))throw Error('投影未将所选区域切为两块');
 return {...base,strokes:base.strokes.flatMap((s,k)=>k===i?split.strokes:[s])};
}

function extractRegions(input, bridges){
 let path=input.path;
 let cuts=bridges;
 const active=(input.bridgeJunctions??[]).filter(({point})=>cuts.some(b=>b.some(p=>p.join(',')===point.join(','))));
 for(const j of active.filter(j=>DIRECTIONS[j.projection])){   // 投影建桥的接头：沿新桥把含出发端点的那块区域切成两块，与方向无关
  const cut=cuts.find(b=>b.some(p=>String(p)===String(j.point)));
  return splitProjectedFace(input,cuts,j,cut);
 }
 const seams=new Map();
 for(const {point,bridge} of active){
  const key=bridgeKey(bridge);
  if(!cuts.some(b=>bridgeKey(b)===key))throw Error('新增端点所在的桥仍被其他切分桥使用');
  if(!seams.has(key))seams.set(key,{bridge,points:[]});
  seams.get(key).points.push(point);
 }
 for(const {bridge,points} of seams.values()){
  const split=tool.stroke_extractor.getStrokes(path,[bridge]);
  if(split.log.some(e=>e.cls==='error'))throw Error('无法沿端点所在的桥切分轮廓');
  let faces=0;
  const contours=split.strokes.flatMap(stroke=>tool.svg.convertSVGPathToPaths(stroke)).map(contour=>contour.flatMap(segment=>{
   if(segment.control||bridgeKey([segment.start,segment.end])!==bridgeKey(bridge))return [segment];
   faces++;
   const from=segment.start;
   const vertices=[from,...[...points].sort((a,b)=>Math.hypot(a[0]-from[0],a[1]-from[1])-Math.hypot(b[0]-from[0],b[1]-from[1])),segment.end];
   return vertices.slice(1).map((end,i)=>({start:vertices[i],end}));
  }));
  if(faces!==2)throw Error('端点所在的桥无法切出两个轮廓');
  path=tool.svg.convertPathsToSVGPath(contours);
  cuts=cuts.filter(b=>bridgeKey(b)!==bridgeKey(bridge));
 }
 const extracted=tool.stroke_extractor.getStrokes(path,cuts);
 return restoreAiCrossing(input,extracted);
}

function restoreAiCrossing(input,extracted){
 if(input.char!=='叆'||input.hash!=='fdb47c9fa8d2d0230a919d734a68c388993459845c478353918da9c2f2a4d82c'||!input.bridgeJunctions?.length)return extracted;
 const point=input.bridgeJunctions.find(p=>Math.abs(p.point[0]-578.58226)<.001&&p.point[1]===242.688)?.point;
 if(!point||extracted.log.length||extracted.strokes.length!==15)return extracted;
 const svg=tool.svg;
 const paths=extracted.strokes.map(p=>svg.convertSVGPathToPaths(p).flat());
 const key=p=>p.join(',');
 const includes=(path,keys)=>keys.every(k=>path.some(s=>key(s.start)===k));
 const left='670.72,68.608',top='704.512,101.376',right='753.664,69.632',bottom='708.608,33.792';
 const upper=paths.findIndex(p=>includes(p,[left,top,right,key(point),'797.696,242.688']));
 const fall=paths.findIndex(p=>p.length===7&&includes(p,[right,bottom,'987.136,-6.144']));
 const sweep=paths.findIndex(p=>p.length===6&&includes(p,[left,bottom,'428.032,-59.392']));
 if(new Set([upper,fall,sweep]).size!==3||[upper,fall,sweep].includes(-1))return extracted;
 const rotate=(path,start)=>{const i=path.findIndex(s=>key(s.start)===start);return [...path.slice(i),...path.slice(0,i)];};
 const body=rotate(paths[upper],'571.392,225.28'),tail=rotate(paths[fall],right),leftTail=rotate(paths[sweep],bottom);
 const reversed=segments=>[...segments].reverse().map(s=>({...s,start:s.end,end:s.start}));
 if(body.length!==19||![left,top,'797.696,242.688','872.448,234.496',key(point),'586.752,242.688',top,right,'872.448,234.496','797.696,242.688','586.752,242.688',key(point)]
   .every((p,i)=>key(body[[1,2,3,4,9,10,12,13,15,16,17,18][i]].start)===p))return extracted;
 // Each stroke uses opposite edges of the four-cut cell. The shared ink
 // belongs to both strokes and the original curve segments are preserved.
 const hook=[...reversed(body.slice(4,9)),...reversed(body.slice(13,15)),tail[0],
  ...reversed(leftTail.slice(1)),body[1],body[2],...body.slice(16,18)];
 const press=[body[0],...reversed(leftTail.slice(0,1)),...tail.slice(1),
  ...reversed(body.slice(12,13)),...reversed(body.slice(10,12)),...body.slice(17,19)];
 const closed=segments=>segments.every((s,i)=>key(s.end)===key(segments[(i+1)%segments.length].start));
 if(!closed(hook)||!closed(press))return extracted;
 const strokes=extracted.strokes.flatMap((p,i)=>i===upper?[svg.convertPathsToSVGPath([hook]),svg.convertPathsToSVGPath([press])]:
  i===fall||i===sweep?[]:[p]);
 return {...extracted,strokes};
}

// 在路径上距目标最近的段内插入顶点：直线段用参数投影，二次曲线用 de Casteljau 精确分割。
// 自管理 token 逐段求几何（支持相对命令），拼接时仅替换命中段，其余命令原文保留。
export function splitPathAtPoint(path,target){
 const tokens=path.match(/[MLQCZmlqcz][^MLQCZmlqcz]*/g)||[];
 const nums=t=>(t.slice(1).match(/[-+]?(?:\d*\.)?\d+(?:[eE][-+]?\d+)?/g)||[]).map(Number);
 const segs=[];
 let point=null,start=null;
 for(const t of tokens){
  const type=t[0],v=nums(t);
  if(type==='M'||type==='m'){
   const abs=type==='M'?v:[point[0]+v[0],point[1]+v[1]];
   point=abs;start=abs;continue;
  }
  if(type==='Z'||type==='z'){
   if(start&&point&&(point[0]!==start[0]||point[1]!==start[1]))segs.push({token:t,start:[...point],end:[...start],index:segs.length});
   point=start;continue;
  }
  const rel=type===type.toLowerCase();
  const p2=rel?[point[0]+v[v.length-2],point[1]+v[v.length-1]]:v.slice(-2);
  const control=v.length>2?(rel?[point[0]+v[0],point[1]+v[1]]:v.slice(0,2)):null;
  segs.push({token:t,start:[...point],end:p2,control,index:segs.length});
  point=p2;
 }
 let best=null;
 for(const s of segs){
  const dx=s.end[0]-s.start[0],dy=s.end[1]-s.start[1];
  const tLine=Math.max(0,Math.min(1,((target[0]-s.start[0])*dx+(target[1]-s.start[1])*dy)/(dx*dx+dy*dy||1)));
  const steps=s.control?64:0;
  for(let k=0;k<=steps;k++){
   const t=steps?k/steps:tLine,mt=1-t;
   const p=s.control?[mt*mt*s.start[0]+2*mt*t*s.control[0]+t*t*s.end[0],mt*mt*s.start[1]+2*mt*t*s.control[1]+t*t*s.end[1]]
    :[s.start[0]+t*(s.end[0]-s.start[0]),s.start[1]+t*(s.end[1]-s.start[1])];
   const d=Math.hypot(p[0]-target[0],p[1]-target[1]);
   const degenerate=Math.hypot(p[0]-s.start[0],p[1]-s.start[1])<0.5||Math.hypot(p[0]-s.end[0],p[1]-s.end[1])<0.5;
   if(degenerate)continue;
   if(!best||d<best.d)best={d,t,p,s};
  }
 }
 if(!best)return null;
 const {t,s}=best,mt=1-t;
 const mid=s.control?[mt*mt*s.start[0]+2*mt*t*s.control[0]+t*t*s.end[0],mt*mt*s.start[1]+2*mt*t*s.control[1]+t*t*s.end[1]]
  :[s.start[0]+t*(s.end[0]-s.start[0]),s.start[1]+t*(s.end[1]-s.start[1])];
 const fmt=v=>Number(v.toFixed(3));
 const c1=s.control?[mt*s.start[0]+t*s.control[0],mt*s.start[1]+t*s.control[1]]:null;
 const c2=s.control?[mt*s.control[0]+t*s.end[0],mt*s.control[1]+t*s.end[1]]:null;
 let replacement;
 if(s.control)replacement=`Q ${fmt(c1[0])} ${fmt(c1[1])} ${fmt(mid[0])} ${fmt(mid[1])} Q ${fmt(c2[0])} ${fmt(c2[1])} ${fmt(s.end[0])} ${fmt(s.end[1])}`;
 else replacement=`L ${fmt(mid[0])} ${fmt(mid[1])} L ${fmt(s.end[0])} ${fmt(s.end[1])}`;
 if(s.token[0]==='Z'||s.token[0]==='z')replacement+=` Z`;
 // 用替换文本重写命中 token（按字符位置拼接，其余命令原文保留；段计数与 segs 构造一致）
 const tokenIndex=segs.indexOf(s);
 const nums2=t=>(t.slice(1).match(/[-+]?(?:\d*\.)?\d+(?:[eE][-+]?\d+)?/g)||[]).map(Number);
 let out='',cursor=0,idx=0,point2=null,start2=null,mm;
 const re2=/[MLQCZmlqcz][^MLQCZmlqcz]*/g;
 while((mm=re2.exec(path))){
  out+=path.slice(cursor,mm.index);
  const tk=mm[0],v=nums2(tk),type=tk[0];
  let produces=false;
  if(type==='M'||type==='m'){
   const abs=type==='M'?v:[point2[0]+v[0],point2[1]+v[1]];
   point2=abs;start2=abs;
  }else if(type==='Z'||type==='z'){
   if(start2&&point2&&(point2[0]!==start2[0]||point2[1]!==start2[1]))produces=true;
   point2=start2;
  }else{
   const rel=type===type.toLowerCase();
   point2=rel?[point2[0]+v[v.length-2],point2[1]+v[v.length-1]]:v.slice(-2);
   produces=true;
  }
  if(produces&&idx===tokenIndex)out+=replacement+(tk.match(/\s*$/)[0]||' ');
  else out+=tk;
  if(produces)idx++;
  cursor=mm.index+tk.length;
 }
 out+=path.slice(cursor);
 return {path:out,point:mid.map(fmt),distance:best.d};
}
// 构造线（两点式）与轮廓的穿交点：逐段检测叉积变号并用二分细化。
export function lineContourCrossings(path,a,b){
 const segs=tool.svg.convertSVGPathToPaths(path);
 const dx=b[0]-a[0],dy=b[1]-a[1];
 const side=p=>(p[0]-a[0])*dy-(p[1]-a[1])*dx;
 const sample=(s,t)=>{
  const mt=1-t,st=s.start,c=s.control||s.start,en=s.end;
  return s.control?[mt*mt*st[0]+2*mt*t*c[0]+t*t*en[0],mt*mt*st[1]+2*mt*t*c[1]+t*t*en[1]]
   :[st[0]+t*(en[0]-st[0]),st[1]+t*(en[1]-st[1])];
 };
 const crossings=[];
 for(const sub of segs)for(const s of sub){
  const steps=s.control?64:1;
  let prevP=sample(s,0),prevSide=side(prevP);
  for(let k=1;k<=steps;k++){
   const t=k/steps,p=sample(s,t),sd=side(p);
   if(prevSide===0&&k===1&&Math.hypot(prevP[0]-s.start[0],prevP[1]-s.start[1])<0.01)crossings.push({p:s.start});
   if((prevSide<0&&sd>0)||(prevSide>0&&sd<0)){
    let lo=(k-1)/steps,hi=t;
    for(let it=0;it<24;it++){const m2=(lo+hi)/2;(side(sample(s,m2))*prevSide<=0)?hi=m2:lo=m2;}
    crossings.push({p:sample(s,(lo+hi)/2)});
   }
   prevP=p;prevSide=sd;
  }
 }
 return crossings;
}
// 把构造端点应用到输入：主路径与最近的轮廓各分割一次。
export function applyExtraEndpoints(input,points){
 if(!Array.isArray(points)||!points.length)return input;
 let {path,contours}=input;
 const bridgeJunctions=[];
 for(const target of points){
  if(!Array.isArray(target)){bridgeJunctions.push(target);continue;}
  const whole=splitPathAtPoint(path,target);
  if(whole)path=whole.path;
  if(Array.isArray(contours)){
   let bi=-1,bd=Infinity,bp=null;
   contours.forEach((c,ci)=>{const r=splitPathAtPoint(c,target);if(r&&r.distance<bd){bd=r.distance;bp=r.path;bi=ci;}});
   if(bi>=0)contours=contours.map((c,ci)=>ci===bi?bp:c);
  }
 }
 return {...input,path,contours,bridgeJunctions};
}
export function validateBridges(bridges,endpoints){
 const keys=new Set(endpoints.map(e=>e.point.join(',')));
 if(!Array.isArray(bridges)||bridges.length>200||bridges.some(b=>!Array.isArray(b)||b.length!==2||b.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)||!keys.has(p.join(',')))||b[0].join(',')===b[1].join(',')))throw Error('桥必须连接两个已有轮廓端点');
 const unique=new Set(bridges.map(b=>b.map(p=>p.join(',')).sort().join('|')));
 if(unique.size!==bridges.length)throw Error('存在重复桥');
}
const segments=path=>tool.svg.convertSVGPathToPaths(path).flat().map(s=>JSON.stringify([s.start,s.control||null,s.end]));
const bridgeKey=b=>b.map(p=>p.join(',')).sort().join('|');
export function crossingBridge(added,bridges){
 const cross=(a,b,c,d)=>{
  const d1=[b[0]-a[0],b[1]-a[1]],d2=[d[0]-c[0],d[1]-c[1]],den=d1[0]*d2[1]-d1[1]*d2[0];
  if(!den)return false;
  const t=((c[0]-a[0])*d2[1]-(c[1]-a[1])*d2[0])/den,s=((c[0]-a[0])*d1[1]-(c[1]-a[1])*d1[0])/den;
  return t>0&&t<1&&s>0&&s<1;
 };
 return bridges.find(b=>cross(added[0],added[1],b[0],b[1]))||null;
}
export function mergePieces(input,bridges,selected){
 const current=extractRegions(input,bridges);
 const raw=current.strokes;
 // 既有提取错误（如草稿中已存在的自交笔画）不应阻止合并；合并只被禁止引入新错误。
 const baselineErrors=current.log.filter(x=>x.cls==='error').length;
 if(!Array.isArray(selected)||selected.length<2||new Set(selected).size!==selected.length||selected.some(i=>!Number.isInteger(i)||i<0||i>=raw.length))throw Error('至少选择两块不同的笔画区域');
 const original=new Set(segments(input.path));
 const exterior=p=>segments(p).filter(s=>original.has(s)).sort().join('|');
 const external=selected.flatMap(i=>segments(raw[i]).filter(s=>original.has(s))).sort().join('|');
 const untouched=raw.filter((_,i)=>!selected.includes(i)).map(exterior);
 let attempts=0;
 function matches(remaining){
  if(++attempts>2000)return false;
  try{const candidate=extractRegions(input,remaining);
   if(candidate.strokes.length!==raw.length-selected.length+1||candidate.log.filter(x=>x.cls==='error').length>baselineErrors)return false;
   const paths=[...candidate.strokes];
   for(const sig of untouched){const i=paths.findIndex(p=>exterior(p)===sig);if(i<0)return false;paths.splice(i,1);}
   return paths.length===1&&exterior(paths[0])===external;
  }catch{return false;}
 }
 function removeSearch(start,removed){
  if(attempts>=1000)return null;
  if(removed.length){const remaining=bridges.filter((_,i)=>!removed.includes(i));if(matches(remaining))return {bridges:remaining,removed,added:[]};}
  if(removed.length>=Math.min(3,selected.length-1))return null;
  for(let i=start;i<bridges.length;i++){const result=removeSearch(i+1,[...removed,i]);if(result)return result;}
  return null;
 }
 const removed=removeSearch(0,[]);if(removed)return removed;
 // Two selected pieces may only meet at a vertex. Replace their adjoining
 // cuts with the native chord across the other two endpoints of the triangle.
 if(selected.length===2){
  const native=new Set(endpointsFor(input).bridges.map(bridgeKey));
  const active=new Set(bridges.map(bridgeKey));
  const sides=selected.map(index=>new Set(tool.svg.convertSVGPathToPaths(raw[index]).flat()
   .filter(s=>!s.control).map(s=>bridgeKey([s.start,s.end]))));
  for(const [i,a] of bridges.entries())for(const [j,b] of bridges.entries()){
   if(i===j||!sides[0].has(bridgeKey(a))||!sides[1].has(bridgeKey(b)))continue;
   const pivot=a.find(p=>b.some(q=>p.join(',')===q.join(',')));
   if(!pivot)continue;
   const chord=[a,b].map(edge=>edge.find(p=>p.join(',')!==pivot.join(',')));
   const key=bridgeKey(chord);
   if(!native.has(key)||active.has(key))continue;
   const remaining=[...bridges.filter((_,k)=>k!==i&&k!==j),chord];
   if(matches(remaining))return {bridges:remaining,removed:[i,j],added:[chord]};
  }
 }
 // A through-stroke can be split on both sides of another stroke. Keep the old cuts and add crossing bridges.
 const points=new Map();
 const selectedSegments=selected.flatMap(i=>tool.svg.convertSVGPathToPaths(raw[i]).flat());
 // Another cut may truncate a bridge at their intersection. Keep the
 // original endpoint that still lies on the selected region boundary.
 const boundaryVertices=new Set(selectedSegments.map(s=>s.start.join(',')));
 for(const b of bridges)for(const p of b){
  if(boundaryVertices.has(p.join(',')))points.set(p.join(','),p);
 }
 const vertices=[...points.values()],existing=new Set(bridges.map(bridgeKey)),options=[];
 for(let i=0;i<vertices.length;i++)for(let j=i+1;j<vertices.length;j++){
  const b=[vertices[i],vertices[j]],length=Math.hypot(b[0][0]-b[1][0],b[0][1]-b[1][1]);
  if(length<=256&&!existing.has(bridgeKey(b)))options.push({bridge:b,length});
 }
 // ponytail: local endpoint pairs only, at most two new bridges; retain manual editing for more complex junctions.
 const local=options.sort((a,b)=>a.length-b.length).slice(0,32).map(x=>x.bridge);
 for(let i=0;i<local.length;i++){
  if(matches([...bridges,local[i]]))return {bridges:[...bridges,local[i]],removed:[],added:[local[i]]};
  for(let j=i+1;j<local.length;j++)if(matches([...bridges,local[i],local[j]]))return {bridges:[...bridges,local[i],local[j]],removed:[],added:[local[i],local[j]]};
 }
 const error=Error('这组选区无法安全自动合并，原结果已保留。可显示所有端点后手动加桥，或调整选区再试。');error.code='MERGE_UNAVAILABLE';throw error;
}
