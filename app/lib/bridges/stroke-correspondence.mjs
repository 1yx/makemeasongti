// Refine ambiguous assignments in complete permutation cycles. A badly
// segmented stroke elsewhere must not veto a well-supported local swap.
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {foldPenalty} from './stroke-geometry.mjs';
import {bounds,defaultReversed,distance,resample} from './shared.mjs';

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
