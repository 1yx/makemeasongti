import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {extract} from '../bridge-core.mjs';
import {bounds,distance,fit,resample} from './shared.mjs';
import {nativeCrossingGrid} from './grid-template.mjs';
import {slantedHookCuts} from './horizontal-fold-template.mjs';

// A dot touching a neighbouring stroke can reduce the count by one. Try
// short cuts between non-adjacent vertices near the expected dot start.
function dotSeams(paths,starts){
 const seams=[];
 for(const path of paths)for(let j=0;j<path.length;j++){
  const a=path[j].start;
  if(!starts.some(p=>distance(a,p)<88))continue;
  for(let k=j+2;k<path.length;k++){
   if(j===0&&k===path.length-1)continue;
   const b=path[k].start,len=distance(a,b);
   if(len>0&&len<16)seams.push({cut:[a,b],len});
  }
 }
 return seams.sort((a,b)=>a.len-b.len).slice(0,16).map(s=>s.cut);
}

// Re-score the whole glyph after repairing all neighbouring intersections.
// Directed samples penalize both a missing arm and a reversed stroke.
export function repairCrossingGroup(input,entry,bridges,glyph,reference,rebuild){
 let seed=nativeCrossingGrid(input,bridges,true);
 if(!seed)return null;
 const paths=tool.svg.convertSVGPathToPaths(input.path);
 const target=bounds(paths.flat().map(s=>s.start)),source=bounds(reference.medians.flat());
 const guides=reference.medians.map(line=>resample(fit(line,source,target)));
 function cost(line,i){
  const points=resample(line);
  return guides[i].reduce((total,p,k)=>total+distance(p,points[Math.min(k,points.length-1)]),0)/guides[i].length;
 }
 const baseline=glyph.medians.map(cost);
 for(const [i,[feature]] of entry.sequence.entries())
  if(feature==='横斜钩')seed=slantedHookCuts(input,seed,guides[i]);
 const split=extract(input,seed);
 const options=split.raw.length===entry.count?[seed]:[];
 if(split.raw.length===entry.count-1){
  const starts=entry.sequence.flatMap(([f],i)=>f==='点'?[guides[i][0]]:[]);
  for(const cut of dotSeams(paths,starts)){
   const cuts=[...seed,cut],trial=extract(input,cuts);
   if(trial.raw.length===entry.count&&trial.medians.every(Boolean)&&!trial.log.some(l=>l.cls==='error'))options.push(cuts);
  }
 }
 let best=null,bestGain=0;
 for(const cuts of options){
  const trial=rebuild(cuts);
  if(trial.glyph.medians.length!==entry.count||!trial.glyph.medians.every(m=>m?.length)||
     trial.log.some(l=>l.cls==='error')||trial.reasons.length)continue;
  const gains=trial.glyph.medians.map((line,i)=>baseline[i]-cost(line,i));
  const total=gains.reduce((sum,v)=>sum+v,0);
  if(gains.every(v=>v>=-24)&&gains.some(v=>v>32)&&total>bestGain){best=trial;bestGain=total;}
 }
 return best;
}
