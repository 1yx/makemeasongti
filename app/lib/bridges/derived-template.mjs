import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {extract} from '../bridge-core.mjs';
import {bounds, cloudCost, distance, fit} from './shared.mjs';
import {hasMisassignedCrossing} from './crossing-ownership.mjs';
import {mapComponentGrids} from './left-ren-template.mjs';
import {recoverBridge} from './recovery.mjs';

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
  const costs = mixed.map(line => candidate.medians.map(median => cloudCost(line, median)));
  const order = establishedOrder ?? [...new tool.Hungarian(costs.map(row => row.map(cost => -cost))).x_match];
  const scores = order.map((region, slot) => costs[slot][region]);
  const checkedScores = establishedOrder ? references.map(ref=>scores[ref.target]) : scores;
  if (Math.max(...checkedScores) > 96) return null;
  const glyph = {char:input.char, strokes:order.map(region=>candidate.strokes[region]), medians:order.map(region=>candidate.medians[region])};
  if (hasMisassignedCrossing(glyph, sequence)) return null;
  const reversed = order.map((region, slot) => {
   const [a, b] = [candidate.medians[region][0], candidate.medians[region].at(-1)];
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
