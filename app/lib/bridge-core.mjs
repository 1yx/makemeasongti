import {tool,fixStrokes} from '../../scripts/upstream-vector-validation/tool.mjs';
export function mediansFor(raw,medianCache=null){
 return raw.map(path=>{if(medianCache?.has(path))return medianCache.get(path);let median;try{median=tool.median_util.findStrokeMedian(path);}catch{median=null;}medianCache?.set(path,median);return median;});
}
export function extract(input,bridges){
 const extracted=tool.stroke_extractor.getStrokes(input.path,bridges);
 const raw=extracted.strokes,medians=mediansFor(raw);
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
export function endpointsFor(input){return tool.stroke_extractor.getBridges(input.path);}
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
 const current=tool.stroke_extractor.getStrokes(input.path,bridges);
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
  try{const candidate=tool.stroke_extractor.getStrokes(input.path,remaining);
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
