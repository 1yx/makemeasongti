// 井字格桥模板：检测竖×横交叉点，在交叉区四角生成围栏桥，
// 防止 Voronoi 中线被相邻笔画墨迹污染（干/于/土 三字手动修复的共同模式）。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {extract,endpointsFor} from '../bridge-core.mjs';
import {cloudCost,resample,bridgeKey} from './shared.mjs';

function findCrossings(medians,sequence,guide){
 const crossings=[];
 const lines=guide.length===sequence.length?guide:medians;
 for(let i=0;i<lines.length;i++){
  for(let j=0;j<lines.length;j++){
   if(i===j||!lines[i]||!lines[j])continue;
   const vFeat=sequence[i]?.[0]||'',hFeat=sequence[j]?.[0]||'';
   if(!vFeat.startsWith('竖')||hFeat!=='横')continue;
   const v=lines[i],h=lines[j];
   const vxs=v.map(p=>p[0]),vys=v.map(p=>p[1]),hxs=h.map(p=>p[0]),hys=h.map(p=>p[1]);
   const vxc=(Math.min(...vxs)+Math.max(...vxs))/2,hyc=(Math.min(...hys)+Math.max(...hys))/2;
   if(vxc>=Math.min(...hxs)+10&&vxc<=Math.max(...hxs)-10&&hyc>=Math.min(...vys)+10&&hyc<=Math.max(...vys)-10)
    crossings.push({x:vxc,y:hyc});
  }
 }
 return crossings;
}
function findBoxCorners(endpoints,cx,cy){
 const near=endpoints.filter(e=>e.corner&&Math.abs(e.point[0]-cx)<90&&Math.abs(e.point[1]-cy)<100);
 if(near.length<4)return null;
 const left=near.filter(e=>e.point[0]<cx).sort((a,b)=>b.point[1]-a.point[1]);
 const right=near.filter(e=>e.point[0]>cx).sort((a,b)=>b.point[1]-a.point[1]);
 if(left.length<2||right.length<2)return null;
 const TL=left[0].point,BL=left.at(-1).point,TR=right[0].point,BR=right.at(-1).point;
 if(TL[1]-BL[1]<10||TR[1]-BR[1]<10)return null;
 if(Math.abs(TL[1]-TR[1])>30||Math.abs(BL[1]-BR[1])>30)return null;
 return [[TL,BL],[TR,BR],[TL,TR],[BL,BR]];
}
export function apply(input,bridges,entry,result,guide){
 if(result.raw.length!==entry.count||result.medians.some(m=>!m))return null;
 const hasVert=entry.sequence.some(([f])=>f.startsWith('竖'));
 const hasHoriz=entry.sequence.some(([f])=>f==='横');
 if(!hasVert||!hasHoriz)return null;
 if(!guide||guide.length!==entry.count)return null;
 const crossings=findCrossings(result.medians,entry.sequence,guide);
 if(!crossings.length)return null;
 const {endpoints}=endpointsFor(input);
 const key=bridgeKey;
 const existing=new Set(bridges.map(key));
 const grid=[];
 for(const c of crossings){
  const box=findBoxCorners(endpoints,c.x,c.y);
  if(box)for(const b of box)if(!existing.has(key(b))){grid.push(b);existing.add(key(b));}
 }
 if(!grid.length)return null;
 const combined=[...bridges,...grid];
 const isGridBridge=b=>grid.some(g=>key(g)===key(b));
 const isDiagonal=b=>Math.abs(b[0][0]-b[1][0])>10&&Math.abs(b[0][1]-b[1][1])>10;
 // 清除连接非斜桥端点的斜桥（如 才/团 的对角线桥）
 // wallEndpts 攙大到 combined 中所有非斜桥的端点（井字格墙 + 正向自动桥）
 const wallEndpts=new Set(combined.filter(b=>!isDiagonal(b)).flatMap(b=>b.map(p=>p.join(','))));
 const cleaned=combined.filter(b=>isGridBridge(b)||!isDiagonal(b)||!b.every(p=>wallEndpts.has(p.join(','))));
 try{
  const refined=extract({...input,preserve_bridges:[]},cleaned);
  if(refined.raw.length!==entry.count||refined.medians.some(m=>!m))return null;
  const cost=guide.map(a=>refined.medians.map(b=>cloudCost(a,resample(b))));
  const order=[...new tool.Hungarian(cost.map(r=>r.map(v=>-v))).x_match];
  const scores=order.map((j,i)=>cost[i][j]);
  return {bridges:cleaned,result:refined,order,scores};
 }catch{return null;}
}
