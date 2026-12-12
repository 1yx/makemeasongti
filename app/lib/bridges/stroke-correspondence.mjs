// Refine ambiguous assignments in complete permutation cycles. A badly
// segmented stroke elsewhere must not veto a well-supported local swap.
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {foldPenalty} from './stroke-geometry.mjs';
import {bounds,cloudCost,defaultReversed,distance,resample} from './shared.mjs';
import {nameShapeMismatch} from './stroke-geometry.mjs';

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

// 在同一部件的连续槽内核对完整笔形。一个槽未能唯一定位时，整组沿用原对应。
export function refineComponentSlots(atoms, order, reversed, medians, locked) {
  if (!atoms || atoms.length !== order.length) return false;
  const shape = (region) => {
    const line = medians[region];
    if (!line?.length) return null;
    const [left, bottom, right, top] = bounds(line);
    const descending = line[0][1] >= line.at(-1)[1] ? line : [...line].reverse();
    const [start, end] = [descending[0], descending.at(-1)];
    const turn = descending.find((p) => p[0] >= right - 8 && Math.abs(p[1] - start[1]) < 40);
    return { region, left, right, top, bottom, w: right - left, h: top - bottom, start, end, turn, line };
  };
  let changed = false;
  function group(slot, component, names, arrange) {
    const slice = atoms.slice(slot, slot + names.length);
    if (
      slice.length !== names.length ||
      slice.some((a, k) => a.feature !== names[k] || !a.path.includes(component) || locked.has(slot + k))
    )
      return;
    const shapes = order.slice(slot, slot + names.length).map(shape);
    if (shapes.some((s) => !s)) return;
    const next = arrange(shapes);
    if (!next || next.length !== names.length || next.some((s) => !s) || new Set(next).size !== next.length)
      return;
    next.forEach(({ region, line }, k) => {
      const rev = names[k] === '横' ? line[0][0] > line.at(-1)[0] : line[0][1] < line.at(-1)[1];
      changed ||= order[slot + k] !== region || reversed[region] !== rev;
      order[slot + k] = region;
      reversed[region] = rev;
    });
  }
  for (let i = 0; i < atoms.length; i++) {
    group(i, '贝[0]', ['竖', '横折'], (ss) => {
      const stem = ss.find((s) => s.h > 100 && s.w < s.h * 0.28);
      const fold = ss.find(
        (s) =>
          s.turn &&
          s.turn[0] - s.start[0] > 80 &&
          s.turn[1] - s.end[1] > 75 &&
          Math.abs(s.end[0] - s.right) < s.w * 0.25
      );
      return stem && fold && stem.right < fold.start[0] && Math.abs(stem.top - fold.top) < 80
        ? [stem, fold]
        : null;
    });
    group(i, '又', ['横撇', '捺'], (ss) => {
      const fold = ss.find(
        (s) => s.turn && s.turn[0] - s.start[0] > 55 && s.turn[0] - s.end[0] > 60 && s.turn[1] - s.end[1] > 90
      );
      const fall = ss.find((s) => s.end[0] > s.start[0] + 20 && s.h > 70);
      return fold && fall && fall.start[1] < fold.turn[1] && fall.end[0] > fold.end[0] ? [fold, fall] : null;
    });
    group(i, '隹[1]', ['点', '横', '横', '横', '竖', '横'], (ss) => {
      const rows = ss.filter((s) => s.w > 100 && s.h < s.w * 0.2).sort((a, b) => b.top - a.top);
      if (rows.length !== 4 || rows.some((r, k) => k && rows[k - 1].bottom < r.top + 15)) return null;
      const height = rows[0].top - rows[3].bottom;
      const stem = ss.find(
        (s) => s.h > height * 0.8 && s.w < s.h * 0.2 && rows.every((r) => r.left < s.left && s.right < r.right)
      );
      const dot = ss.find((s) => s.bottom > rows[0].top && s.h < height * 0.45 && s.start[0] < s.end[0]);
      return [dot, ...rows.slice(0, 3), stem, rows[3]];
    });
  }
  return changed;
}

// 名形不符就试换对位（OpenSpec glyph-stroke-correspondence「名形不符试换对位」）：笔名有形状规则的笔（横、竖、竖钩）落在了形状相反的区域上
// （飕 的第 10 笔「横」对到了竖、第 11 笔「竖」对到了横），与另一笔对调区域后两笔的名形都对了、参考中线也说换后更像，才换。
// 参考中线（vendor/makemeahanzi-medians）按轮廓包围盒拟合到本字：换过去后每一笔对参考中线的代价都不超过 REPAIR_COST_LIMIT（超过是提取中线
// 覆盖不足的量级，换过去的也不可信），两笔合计至少省 REPAIR_GAIN。只做两两对调、只从名形明确不符的笔出发；对调过的笔号（一基）随结果返回，进复看。
export const REPAIR_COST_LIMIT=192,REPAIR_GAIN=48;
export function repairCorrespondence(order,sequence,medians,referenceGuide){
 const n=order.length,swapped=[];
 if(!Array.isArray(referenceGuide)||referenceGuide.length!==n||!referenceGuide.every(m=>m?.length>=2)||!medians.every(m=>m?.length>=2))return {order:[...order],swapped};
 const samples=medians.map(resample),cost=referenceGuide.map(a=>samples.map(b=>cloudCost(a,b)));
 const next=[...order];
 for(let i=0;i<n;i++){
  if(!nameShapeMismatch(sequence[i][0],medians[next[i]]))continue;
  let best=null;
  for(let j=0;j<n;j++){
   if(j===i||nameShapeMismatch(sequence[i][0],medians[next[j]])||nameShapeMismatch(sequence[j][0],medians[next[i]]))continue;
   const before=cost[i][next[i]]+cost[j][next[j]],after=cost[i][next[j]]+cost[j][next[i]];
   if(cost[i][next[j]]>REPAIR_COST_LIMIT||cost[j][next[i]]>REPAIR_COST_LIMIT||before-after<REPAIR_GAIN)continue;
   if(!best||after<best.after)best={j,after};
  }
  if(!best)continue;
  [next[i],next[best.j]]=[next[best.j],next[i]];
  swapped.push([Math.min(i,best.j)+1,Math.max(i,best.j)+1]);
 }
 return {order:next,swapped};
}
