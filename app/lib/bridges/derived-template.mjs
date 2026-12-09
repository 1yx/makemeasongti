import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {extract} from '../bridge-core.mjs';
import {bounds, cloudCost, distance, fit} from './shared.mjs';
import {hasMisassignedCrossing} from './crossing-ownership.mjs';
import {mapComponentGrids} from './left-ren-template.mjs';
import {recoverBridge} from './recovery.mjs';
import {outlineMedianForStroke} from './outline-median.mjs';

// 与模板中线比较用的追踪中线（OpenSpec recompute-medians-from-outline）：模板中线来自已验收产物或别的生成结果，可能是按轮廓量的新规则
// （已刷新的产物、生成结果），也可能是老规则（未刷新的产物）；extract() 的追踪中线是老规则。两种画法的中线直接比 cloudCost 会对不上
// （竖的起点差 60、撇折不到笔尖），所以每笔同时按老规则与新规则（把追踪中线按轮廓量一遍）各比一次，取较近的：模板中线是哪种画法，就按那种画法比。
// 只用于比较，返回的 candidate 仍带追踪中线，定稿时再按笔名统一替换。extract() 在桥搜索里跑成百上千次，不能在那里重算。
const styledMedians = candidate => process.env.OUTLINE_MEDIANS === 'off' ? candidate.medians : candidate.medians.map((m, region) => m && candidate.strokes?.[region] ? (outlineMedianForStroke(candidate.strokes[region], null, m).line ?? m) : m);

// A hook crossing a vertical has ink on both sides of the vertical.
// A short right-hand fragment can still get a low average cloud distance.
function crossesOnHead(hook,stem){
 const line=hook[0][1]>hook.at(-1)[1]?hook:[...hook].reverse();
 const start=line[0],right=Math.max(...line.map(p=>p[0])),width=right-start[0];
 if(width<=0)return false;
 const elbow=line.find(p=>p[0]>right-width*.12&&Math.abs(p[1]-start[1])<width*.2);
 if(!elbow||line.at(-1)[1]>=elbow[1]-width*.25)return false;
 const y=(start[1]+elbow[1])/2;
 return stem.slice(1).some(([x1,y1],k)=>{
  const [x0,y0]=stem[k];
  if((y-y0)*(y-y1)>0||Math.abs(y1-y0)<=Math.abs(x1-x0))return false;
  const x=x0+(x1-x0)*(y-y0)/(y1-y0);
  return x>start[0]+width*.1&&x<elbow[0]-width*.1;
 });
}

export function applyDerivedTemplate(input, result, bridges, template, guide, sequence, allowSearch = true, establishedOrder = null) {
 const {references, medians} = template;
 if (!references.length || references.some(({target, source}) => !guide[target]?.length || !medians[source]?.length)) return null;
 const sourceBox = bounds(references.flatMap(ref => medians[ref.source]));
 const targetBox = bounds(references.flatMap(ref => guide[ref.target]));
 const mixed = [...guide];
 for (const {target, source} of references) {
  // Positional forms can shorten the last stroke. With an independent target
  // reference, align its extent while retaining the reviewed trajectory.
  const aligned = fit(medians[source], sourceBox, targetBox);
  const local = template.alignStrokeBounds && fit(medians[source], bounds(medians[source]), bounds(guide[target]));
  mixed[target] = local ? aligned.map(([x,y],i)=>[(x+local[i][0])/2,(y+local[i][1])/2]) : aligned;
 }

 function match(candidate, cuts) {
  if (candidate.raw.length !== mixed.length || candidate.medians.some(m => !m) ||
      candidate.log.some(item => item.cls === 'error')) return null;
  const styled = styledMedians(candidate);
  const costs = mixed.map(line => styled.map((median, region) => Math.min(cloudCost(line, median), cloudCost(line, candidate.medians[region]))));
  const order = establishedOrder ?? [...new tool.Hungarian(costs.map(row => row.map(cost => -cost))).x_match];
  const scores = order.map((region, slot) => costs[slot][region]);
  const checkedScores = establishedOrder ? references.map(ref=>scores[ref.target]) : scores;
  if (Math.max(...checkedScores) > 96) return null;
  const glyph = {char:input.char, strokes:order.map(region=>candidate.strokes[region]), medians:order.map(region=>candidate.medians[region])};
  for(const {target,source} of references){
   if(sequence[target]?.[0]!=='横折钩'||sequence[target+1]?.[0]!=='竖')continue;
   const stem=references.find(ref=>ref.target===target+1);
   if(stem&&crossesOnHead(medians[source],medians[stem.source])&&
      !crossesOnHead(glyph.medians[target],glyph.medians[target+1]))return null;
  }
  if (hasMisassignedCrossing(glyph, sequence)) return null;
  const reversed = order.map((region, slot) => {
   const [a, b] = [styled[region][0], styled[region].at(-1)];
   const [start, end] = [mixed[slot][0], mixed[slot].at(-1)];
   return distance(start,b)+distance(end,a)<distance(start,a)+distance(end,b);
  });
  return {result:candidate, bridges:cuts, guide:mixed, order, scores, reversed};
 }
 const existing = match(result, bridges);
 if (existing || !allowSearch) return existing;
 const projected = template.bridges.map(bridge => fit(bridge,sourceBox,targetBox));
 const grids = mapComponentGrids(input, projected);
 if (grids.length) {
  const gridPoints=new Set(grids.flat().map(point=>point.join(',')));
  const cuts=[...bridges.filter(bridge=>bridge.every(point=>!gridPoints.has(point.join(',')))),...grids];
  const mapped=match(extract(input,cuts),cuts);
  if(mapped)return mapped;
 }
 const repaired = recoverBridge(input,bridges,null,mixed.length,result.preserve_bridges,mixed,null,projected);
 if (!repaired?.resolved) return null;
 return match(extract(input,repaired.bridges),repaired.bridges);
}
