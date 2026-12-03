// Refine ambiguous assignments in complete permutation cycles. A badly
// segmented stroke elsewhere must not veto a well-supported local swap.
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {foldPenalty} from './stroke-geometry.mjs';
import {defaultReversed,distance,resample} from './shared.mjs';

export function refineCorrespondence(order,reversed,medians,guide,sequence){
 const samples=medians.map(resample);
 const guides=guide.map(resample);
 const costs=guides.map((expected,i)=>samples.map((points,j)=>{
  if(points.length!==expected.length)return 1e5;
  const reverse=defaultReversed(sequence[i][0],medians[j],guide[i]);
  const errors=expected.map((p,k)=>distance(p,points[reverse?points.length-1-k:k]));
  return errors.reduce((sum,v)=>sum+v,0)/errors.length+(errors[0]+errors.at(-1))/4+foldPenalty(sequence[i][0],medians[j]);
 }));
 const proposed=new tool.Hungarian(costs.map(row=>row.map(v=>-v))).x_match;
 const owner=new Map(order.map((region,i)=>[region,i]));
 const next=[...order],directions=[...reversed],seen=new Set();
 for(let i=0;i<order.length;i++){
  if(seen.has(i))continue;
  const cycle=[];
  for(let k=i;!seen.has(k);k=owner.get(proposed[k])){
   cycle.push(k);seen.add(k);
  }
  if(cycle.length<2)continue;
  const gains=cycle.map(k=>costs[k][order[k]]-costs[k][proposed[k]]);
  // Require bounded absolute error, no material loss on an intervening
  // stroke and improvement beyond the scale of a serif at 1024 units.
  if(cycle.some(k=>costs[k][proposed[k]]>160)||gains.some(v=>v< -8)||
     gains.reduce((sum,v)=>sum+v,0)<24*cycle.length)continue;
  for(const k of cycle){
   next[k]=proposed[k];
   directions[next[k]]=defaultReversed(sequence[k][0],medians[next[k]],guide[k]);
  }
 }
 return {order:next,reversed:directions};
}
