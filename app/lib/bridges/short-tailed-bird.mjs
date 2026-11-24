// In 隹 the shoulder of 亻 meets the first of four parallel rows. A
// three-sided cut at this shoulder splits a wedge out of the upright.
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {bounds,bridgeKey,fit} from './shared.mjs';

export function birdShoulders(input, atoms, native){
 const slots=atoms?.flatMap((a,i)=>a.feature==='撇'&&a.path.includes('隹[0]')&&
  atoms[i+1]?.feature==='竖'&&String(atoms[i+1].path)===String(a.path)?[i]:[])??[];
 if(!slots.length)return [];
 const edges=tool.svg.convertSVGPathToPaths(input.path).flat();
 const keys=new Set(native.map(bridgeKey));
 const plans=[];
 for(const edge of edges){
  const low=edge.start;
  if(edge.control||low[0]!==edge.end[0]||low[1]-edge.end[1]<50)continue;
  const above=native.filter(c=>c.some(p=>String(p)===String(low))).map(c=>c.find(p=>String(p)!==String(low)))
   .filter(p=>p[0]>low[0]&&p[1]>low[1]).sort((a,b)=>a[1]-b[1]);
  if(above.length!==2)continue;
  const [row,top]=above,thickness=top[1]-row[1],width=row[0]-low[0];
  if(thickness<12||thickness>55||width<thickness||width>4*thickness||
    !keys.has(bridgeKey([row,top])))continue;
  const horizontal=p=>edges.some(s=>!s.control&&s.start[1]===s.end[1]&&[s.start,s.end].some(q=>String(q)===String(p))&&
   Math.max(s.start[0],s.end[0])>p[0]+thickness);
  if(!horizontal(row))continue;
  const rows=native.filter(b=>b.every(p=>p[0]===row[0]&&p[1]<row[1])&&
   Math.abs(Math.abs(b[0][1]-b[1][1])-thickness)<thickness*.4&&b.every(horizontal))
   .sort((a,b)=>Math.max(b[0][1],b[1][1])-Math.max(a[0][1],a[1][1])).slice(0,3);
  if(rows.length!==3)continue;
  // A narrow serif may leave an extra short contour edge between the
  // falling stroke and the true left end of the upper horizontal.
  const cap=edges.find(s=>!s.control&&String(s.end)===String(top)&&s.start[0]>top[0]&&s.start[0]-top[0]<thickness&&
   s.start[1]<=top[1]&&top[1]-s.start[1]<thickness/2);
  const upper=cap?.start??top;
  if(!horizontal(upper))continue;
  plans.push({low,top,row,upper,rows,cuts:[[low,top],[row,upper],...rows]});
 }
 // Pair repeated components in layout order. An ambiguous match is left
 // to the normal generator.
 if(plans.length!==slots.length)return [];
 if(slots.length===1)return [{...plans[0],slot:slots[0]}];
 const box=bounds(edges.map(e=>e.start)),source=bounds(atoms.flatMap(a=>a.points));
 const centers=slots.map(i=>fit([atoms[i+1].points[0]],source,[box[0],box[3],box[2],box[1]])[0]);
 const match=new tool.Hungarian(centers.map(([x,y])=>plans.map(p=>-Math.hypot(p.top[0]-x,p.top[1]-y)))).x_match;
 return slots.map((slot,i)=>({...plans[match[i]],slot}));
}

export function applyBirdShoulders(bridges,plans){
 if(!plans.length)return bridges;
 let cuts=bridges;
 for(const {low,top,row,upper,rows,cuts:required} of plans){
  const ends=new Set([low,top,row,upper,...rows.flat()].map(String));
  cuts=cuts.filter(b=>!b.every(p=>ends.has(String(p))));
  cuts.push(...required);
 }
 return cuts;
}

// The two regions sharing the shoulder seam must extend in the directions
// of 撇 and 竖 before their positions in the stroke sequence can be locked.
export function birdStrokeSlots(result,plans){
 const slots=new Map();
 for(const {slot,low,top} of plans){
  const seam=bridgeKey([low,top]);
  const pair=result.raw.flatMap((path,index)=>tool.svg.convertSVGPathToPaths(path).flat().some(edge=>
   !edge.control&&bridgeKey([edge.start,edge.end])===seam)?[index]:[]);
  if(pair.length!==2||pair.some(index=>!result.medians[index]))continue;
  const falling=pair.find(index=>bounds(result.medians[index])[0]<low[0]-20);
  const stem=pair.find(index=>{
   const [left,bottom]=bounds(result.medians[index]);
   return bottom<low[1]-50&&left>=low[0]-15;
  });
  if(falling===undefined||stem===undefined||falling===stem)continue;
  slots.set(result.raw[falling],slot);
  slots.set(result.raw[stem],slot+1);
 }
 return slots;
}
