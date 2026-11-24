// A vertical running through a horizontal, 中 and the roof below it must
// remain continuous at three crosses and finish at the T above the roof.
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {extract} from '../bridge-core.mjs';
import {bounds,bridgeKey} from './shared.mjs';

export function restoreStackedFrame(input,entry,bridges,protectedPaths){
 const pattern=['横','竖','横折','横','竖','点','横钩'];
 if(!entry.sequence.some((_,i)=>pattern.every((f,k)=>entry.sequence[i+k]?.[0]===f)))return null;
 const rails=tool.svg.convertSVGPathToPaths(input.path).flat()
  .filter(s=>!s.control&&s.start[1]===s.end[1])
  .map(s=>[s.start,s.end].sort((a,b)=>a[0]-b[0]));
 const gaps=new Map();
 for(const left of rails)for(const right of rails){
  const [x,y]=left[1],[u,v]=right[0];
  if(y!==v||u-x<16||u-x>100||x-left[0][0]<28||right[1][0]-u<28)continue;
  const key=[x,u].join(',');
  if(!gaps.has(key))gaps.set(key,[]);
  gaps.get(key).push({y,left,right});
 }
 for(const levels of gaps.values()){
  levels.sort((a,b)=>b.y-a.y);
  for(let start=0;start+6<levels.length;start++){
   const rows=levels.slice(start,start+7),[top,bottom,fold,inner,base,lower,roof]=rows;
   const h=top.y-bottom.y;
   if(h<12||h>55||Math.abs(fold.y-inner.y-h)>4||Math.abs(base.y-lower.y-h)>4||
      [bottom.y-fold.y,inner.y-base.y,lower.y-roof.y].some(gap=>gap<h||gap>4*h))continue;
   // The two frame rows have a common left wall and a common inner right wall.
   if(Math.abs(fold.left[0][0]-inner.left[0][0])>h/2||
      inner.left[0][0]!==base.left[0][0]||inner.left[0][0]!==lower.left[0][0]||
      inner.right[1][0]!==base.right[1][0]||inner.right[1][0]!==lower.right[1][0])continue;
   const underside=rails.find(([a,b])=>Math.abs(roof.y-a[1]-h)<5&&
    Math.abs(a[0]-roof.left[0][0])<h/2&&Math.abs(b[0]-roof.right[1][0])<h/2);
   if(!underside)continue;
   const touches=new Set(rows.flatMap(r=>[...r.left,...r.right]).concat(underside).map(String));
   const cuts=bridges.filter(b=>!b.some(p=>touches.has(String(p))));
   for(const [upper,low] of [[top,bottom],[fold,inner],[base,lower]]){
    cuts.push([upper.left[1],low.left[1]],[upper.right[0],low.right[0]],
     [upper.left[1],upper.right[0]],[low.left[1],low.right[0]]);
   }
   cuts.push([fold.left[0],inner.left[0]],[base.left[0],lower.left[0]],
    [base.right[1],lower.right[1]],[roof.left[1],roof.right[0]],[roof.left[0],underside[0]]);
   const unique=[...new Map(cuts.map(b=>[bridgeKey(b),b])).values()];
   const keys=new Set(bridges.map(bridgeKey));
   if(keys.size===unique.length&&unique.every(b=>keys.has(bridgeKey(b))))continue;
   const result=extract(input,unique);
   if(result.raw.length!==entry.count||result.log.some(l=>l.cls==='error')||result.medians.some(m=>!m)||
      protectedPaths.some(path=>!result.raw.includes(path)))continue;
   const boxes=result.medians.map(bounds);
   const crosses=boxes.some(([l,b,r,t])=>l<=top.left[1][0]+h&&r>=top.right[0][0]-h&&
    r-l<4*h&&t>top.y&&Math.abs(b-roof.y)<h);
   const fullRow=(row,low)=>boxes.some(([l,b,r,t])=>l<=row.left[0][0]+h&&r>=row.right[1][0]-h&&b>=low.y-h/2&&t<=row.y+h/2);
   if(crosses&&fullRow(top,bottom)&&fullRow(base,lower))return {bridges:unique,result};
  }
 }
 return null;
}
