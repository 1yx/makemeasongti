// Search disconnected ink independently. Each option still consists of real
// cuts between native contour vertices and is replayed by the usual extractor.
// 原生切刀是追踪器在真实凹角上给出的，参考中线来自另一种字形：同等笔数的方案里，改动原生桥越少越可信，
// 每改一条桥按 NATIVE_DEVIATION_PENALTY 计入排序代价（仍以原始代价判定 128 的匹配上限）。
const NATIVE_DEVIATION_PENALTY=12;
const ranked=option=>option.cost+(option.deviation||0)*NATIVE_DEVIATION_PENALTY;
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {nativeCrossingGrid} from './grid-template.mjs';
import {hasRetracedSeam,hasThinTail,inkDifference} from './ink-coverage.mjs';
import {fillJunctionFaces} from './junction-faces.mjs';
import {extract,mediansFor} from '../bridge-core.mjs';
import {bounds,bridgeKey,cloudCost,fit,resample} from './shared.mjs';

const {svg,stroke_extractor:extractor}=tool;
function contourGroups(input,bridges){
 const paths=svg.convertSVGPathToPaths(input.path);
 const polygons=paths.map(path=>svg.getPolygonApproximation(path,8));
 const parents=paths.map((_,i)=>i);
 const root=i=>parents[i]===i?i:(parents[i]=root(parents[i]));
 const index=new Map();
 for(const [i,path] of paths.entries()){
  for(const segment of path)index.set(segment.start.join(','),i);
  for(const [j,polygon] of polygons.entries()){
   if(i!==j&&svg.polygonContainsPoint(polygon,path[0].start))parents[root(i)]=root(j);
  }
 }
 for(const cut of bridges){
  const [i,j]=cut.map(p=>index.get(p.join(',')));
  if(i===undefined||j===undefined)return [];
  parents[root(i)]=root(j);
 }
 const groups=new Map();
 for(const [i,path] of paths.entries()){
  const id=root(i);
  if(!groups.has(id))groups.set(id,{paths:[],bridges:[]});
  groups.get(id).paths.push(path);
 }
 for(const cut of bridges)groups.get(root(index.get(cut[0].join(',')))).bridges.push(cut);
 return [...groups.values()];
}

function assignment(rows,count){
 const costs=rows.map(r=>r.map(x=>x>128?-10000-x:-x));
 while(costs.length<count)costs.push(Array(count).fill(0));
 const match=new tool.Hungarian(costs).x_match;
 const distances=rows.map((row,i)=>row[match[i]]);
 return {slots:match.slice(0,rows.length).sort((a,b)=>a-b).join(','),matched:distances.filter(d=>d<=128).length,cost:distances.reduce((a,b)=>a+b,0)+Math.max(...distances),worst:Math.max(...distances)};
}

// Keep the best shapes for each distinct reference-slot assignment. Cheap
// duplicates otherwise displace the only way to cover a later ink island.
function retain(list,choice){
 const same=list.filter(other=>other.slots===choice.slots);
 if(same.length>=3){
  const last=same.at(-1);
  if(ranked(last)<=ranked(choice))return;
  list.splice(list.indexOf(last),1);
 }
 list.push(choice);
 list.sort((a,b)=>ranked(a)-ranked(b));
 if(list.length>12)list.pop();
}

function alternatives(group,guides,protectedSlots,screenTails,trajectory){
 const path=svg.convertPathsToSVGPath(group.paths);
 const options=new Map(),seen=new Set(),cache=new Map();
 const medianCosts=new Map(),thinTails=new Map();
 const native=extractor.getStrokes(path,group.bridges).strokes;
 const nativeKeys=new Set(group.bridges.map(bridgeKey));
 const locked=native.filter(p=>protectedSlots.has(p));
 const poly=group.paths.map(p=>svg.getPolygonApproximation(p,4));
 const box=bounds(poly.flat());
 const near=guides.filter(line=>line.some(([x,y])=>x>=box[0]-72&&x<=box[2]+72&&y>=box[1]-72&&y<=box[3]+72));
 if(!near.length)return options;
 const sections=new Map(),incomplete=new Map();
 function consider(cuts){
  const key=cuts.map(bridgeKey).sort().join(';');
  if(seen.has(key))return;
  seen.add(key);
  const extracted=extractor.getStrokes(path,cuts);
  if(!extracted.strokes.length)return;
  let strokes=extracted.strokes;
  let residual=inkDifference(path,strokes,sections);
  if(residual>4){
   strokes=fillJunctionFaces({path},cuts,strokes);
   residual=inkDifference(path,strokes,sections);
  }
  if(extracted.log.some(e=>e.cls==='error')||residual>32){
   // Several independent bad seams may need editing before *any* complete
   // outline passes. Keep the best intermediate by count for another edit.
   const penalty=residual+extracted.log.filter(e=>e.cls==='error').length*200;
   if(!incomplete.has(strokes.length)||incomplete.get(strokes.length).penalty>penalty)
    incomplete.set(strokes.length,{cuts,penalty});
   return;
  }
  if(locked.some(p=>!strokes.includes(p)))return;
  if(screenTails&&strokes.some(p=>{
   if(protectedSlots.has(p))return false;
   if(!thinTails.has(p))thinTails.set(p,hasRetracedSeam(p)||hasThinTail(p,sections));
   return thinTails.get(p);
  }))return;
  const medians=mediansFor(strokes,cache);
  if(medians.some(m=>!m))return;
  if(medians.length>guides.length)return;
  const rows=medians.map((median,i)=>{
   if(protectedSlots.has(strokes[i]))return guides.map((_,slot)=>slot===protectedSlots.get(strokes[i])?0:1e4);
   if(!medianCosts.has(median)){
    const line=resample(median);
    medianCosts.set(median,guides.map(g=>trajectory?trajectory(line,g):cloudCost(line,g)));
   }
   return medianCosts.get(median);
  });
  const ranked=assignment(rows,guides.length);
  const n=strokes.length,list=options.get(n)??[];
  const kept=new Set(cuts.map(bridgeKey));
  const deviation=cuts.filter(b=>!nativeKeys.has(bridgeKey(b))).length+group.bridges.filter(b=>!kept.has(bridgeKey(b))).length;
  retain(list,{cuts,rows,...ranked,deviation});
  options.set(n,list);
 }
 consider(group.bridges);
 const {endpoints}=extractor.getBridges(path);
 const corners=endpoints.filter(e=>e.corner);
 if(locked.length&&locked.length===native.length||corners.length<2)return options;
 const variants=[group.bridges];
 const grid=nativeCrossingGrid({path},group.bridges);
 if(grid){consider(grid);variants.push(grid);}
 for(const bias of [-.8,-.4,.4,.8,1.5]){
  const {bridges}=extractor.getBridges(path,f=>extractor.combinedClassifier(f)+(f[6]?bias:0));
  variants.push(bridges);
  consider(bridges);
 }
 for(const cuts of variants){
  for(let i=0;i<cuts.length;i++)consider(cuts.filter((_,j)=>i!==j));
 }
 // Explore another removal from each distinct valid stroke count. This
 // reaches multi-bridge changes without a whole-character Cartesian search.
 const existing=new Set(group.paths.flatMap(p=>p.map(s=>bridgeKey([s.start,s.end]))));
 const interior=p=>poly.filter(polygon=>svg.polygonContainsPoint(polygon,p)).length%2===1;
 const candidates=[];
 for(const [i,first] of corners.entries())for(const second of corners.slice(i+1)){
  const a=first.point,b=second.point;
  const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
  const cut=[a,b];
  if(length<6||length>120||existing.has(bridgeKey(cut)))continue;
  if(![.15,.5,.85].every(t=>interior([a[0]+t*dx,a[1]+t*dy])))continue;
  const angle=Math.atan2(dy,dx);
  const tangentError=Math.min(...[...first.angles,...second.angles].map(v=>Math.abs(Math.sin(angle-v))));
  const axisError=Math.min(Math.abs(dx),Math.abs(dy))/length;
  candidates.push({cut,score:length*(1+3*Math.min(tangentError,axisError))});
 }
 for(const {cut} of candidates.sort((a,b)=>a.score-b.score).slice(0,32)){
  if(nativeKeys.has(bridgeKey(cut)))continue;
  const keys=new Set(cut.map(p=>p.join(',')));
  consider([...group.bridges,cut]);
  for(const old of group.bridges.filter(b=>b.some(p=>keys.has(p.join(','))))){
   consider([...group.bridges.filter(b=>b!==old),cut]);
  }
 }
 for(let depth=0;depth<4;depth++){
  const frontier=[...[...options.values()].flatMap(list=>list.slice(0,3)),...incomplete.values()],previous=seen.size;
  for(const {cuts} of frontier){
   for(let i=0;i<cuts.length;i++)consider(cuts.filter((_,j)=>i!==j));
   const keys=new Set(cuts.map(bridgeKey));
   for(const {cut} of candidates.slice(0,16))if(!keys.has(bridgeKey(cut)))consider([...cuts,cut]);
  }
  if(seen.size===previous)break;
 }
 return options;
}

// Align each operand to its own ink when the two sides can be separated
// by a vertical gap. Preserve the catalog's slots even for interleaved order.
function operandGuides(groups,guides,slots){
 if(!slots||slots.length!==guides.length||!slots.includes(0)||!slots.includes(1))return guides;
 const boxes=groups.map(g=>bounds(g.paths.flat().map(s=>s.start))).sort((a,b)=>a[0]-b[0]);
 const source=[0,1].map(slot=>bounds(guides.flatMap((line,i)=>slots[i]===slot?line:[])));
 const center=(source[0][2]+source[1][0])/2;
 const combine=items=>bounds(items.flatMap(b=>[[b[0],b[1]],[b[2],b[3]]]));
 let best=null;
 for(let i=1;i<boxes.length;i++){
  const left=combine(boxes.slice(0,i)),right=combine(boxes.slice(i));
  if(left[2]>right[0]+12)continue;
  const score=Math.abs((left[2]+right[0])/2-center)+Math.max(0,left[2]-right[0]);
  if(!best||score<best.score)best={score,boxes:[left,right]};
 }
 if(!best)return guides;
 return guides.map((g,i)=>fit(g,source[slots[i]],best.boxes[slots[i]]));
}

export function recoverContours(input,bridges,count,guide,reference,protectedSlots=new Map(),slots=null,trajectory=null){
 if(guide.length!==count)return null;
 const box=bounds(svg.convertSVGPathToPaths(input.path).flat().map(s=>s.start));
 const ref=reference?.medians;
 const mapped=(ref?.length===count?ref.map(m=>fit(m,bounds(ref.flat()),box)):guide).map(resample);
 const groups=contourGroups(input,bridges);
 // A calligraphic reference can place the two operands quite differently
 // from the font. Retry with the independent structural guide before giving up.
 const layouts=[operandGuides(groups,mapped,slots),mapped];
 if(ref?.length===count){
  const structural=guide.map(resample);
  layouts.push(operandGuides(groups,structural,slots),structural);
 }
 const tried=new Set();
 let choice,reviewChoice;
 for(const guides of layouts){
  const key=JSON.stringify(guides);
  if(tried.has(key))continue;
  tried.add(key);
  choice=matchGroups(groups,guides,protectedSlots,count,!input.raster_verify_tails,trajectory);
  if(choice?.worst<=128)break;
  if(choice&&choice.matched>=Math.ceil(count*.75)&&(!reviewChoice||ranked(choice)<ranked(reviewChoice)))reviewChoice=choice;
  choice=null;
 }
 choice??=reviewChoice;
 if(!choice)return null;
 const result=extract({...input,recover_junctions:true},choice.cuts);
 if(result.raw.length!==count||result.log.some(e=>e.cls==='error')||result.medians.some(m=>!m))return null;
 if([...protectedSlots.keys()].some(p=>!result.raw.includes(p)))return null;
 return {result,bridges:choice.cuts,matched:choice.matched,maximum_distance:choice.worst};
}

function matchGroups(groups,guides,protectedSlots,count,screenTails,trajectory){
 let states=new Map([[0,[{cost:0,deviation:0,cuts:[],rows:[]}]]]);
 for(const group of groups){
  const options=alternatives(group,guides,protectedSlots,screenTails,trajectory),next=new Map();
  for(const [n,list] of options)for(const option of list)for(const [previous,prior] of states){
   const total=n+previous;
   if(total>count)continue;
   for(const state of prior){
    const rows=[...state.rows,...option.rows],ranked=assignment(rows,count);
    // Keep incomplete stroke correspondences as review-only hypotheses. The
    // vector extractor and raster gates still have to verify every outline.
    if(ranked.worst>=10000||rows.length-ranked.matched>Math.floor(count/4))continue;
    const choices=next.get(total)??[];
    retain(choices,{...ranked,cuts:[...state.cuts,...option.cuts],rows,deviation:state.deviation+(option.deviation||0)});
    next.set(total,choices);
   }
  }
  states=next;
  if(!states.size)return null;
 }
 return states.get(count)?.[0];
}

