// 围栏桥模板：口/囚/国 等包围结构（竖…横折…横）在三个内角加桥切分。
// 跨轮廓配对：同 x ±10、y 差 20–40；排除右上角（横折折点，同一笔画不需切分）。
import {extract,endpointsFor} from '../bridge-core.mjs';
import {bridgeKey} from './shared.mjs';

function findEnclosureBridges(input,endpoints,entry){
 const seq=entry.sequence;
 if(seq.length<3||seq[0][0]!=='竖'||seq[1][0]!=='横折'||seq[seq.length-1][0]!=='横')return null;
 const corners=endpoints.filter(e=>e.corner);
 if(corners.length<4)return null;
 const byContour=new Map();
 for(const e of corners){const k=e.index[0];if(!byContour.has(k))byContour.set(k,[]);byContour.get(k).push(e);}
 const contours=[...byContour.keys()].sort((a,b)=>a-b);
 if(contours.length<2)return null;
 // 查所有轮廓对（日的内部横把洞分成两个轮廓，外框可能是 contour 2）
 const pairs=[];
 for(let ci=0;ci<contours.length;ci++)for(let cj=ci+1;cj<contours.length;cj++){
  const cA=byContour.get(contours[ci]),cB=byContour.get(contours[cj]);
  for(const a of cA)for(const b of cB){
   const dx=Math.abs(a.point[0]-b.point[0]),dy=Math.abs(a.point[1]-b.point[1]);
   if(dx<=10&&dy>=20&&dy<=40){
    const pair=a.point[1]>b.point[1]?[a.point,b.point]:[b.point,a.point];
    pairs.push({bridge:pair,x:(a.point[0]+b.point[0])/2,y:(a.point[1]+b.point[1])/2});
   }
  }
 }
 if(pairs.length<3)return null;
 // 排除右上角（横折折点）：用围栏端点的最大 x + 最大 y 定位
 const rightTopX=Math.max(...pairs.map(p=>p.x)),rightTopY=Math.max(...pairs.map(p=>p.y));
 const filtered=pairs.filter(p=>!(Math.hypot(p.x-rightTopX,p.y-rightTopY)<80));
 return filtered.length>=3?filtered.map(p=>p.bridge):null;
}
export function apply(input,bridges,entry,result){
 if(result.raw.length!==entry.count)return null;
 const {endpoints}=endpointsFor(input);
 const enclosures=findEnclosureBridges(input,endpoints,entry);
 if(!enclosures)return null;
 const key=bridgeKey;
 const existing=new Set(bridges.map(key));
 const newBridges=enclosures.filter(b=>!existing.has(key(b)));
 // 移除围栏角附近的旧自动桥，保留远处内容（囚的人、国的玉、四的内部桥）
 // 右上角 = 横折折点：用围栏端点的最大 x 和最大 y 估计位置，只删该点附近的桥
 const encPts=enclosures.flat();
 const rightTopX=Math.max(...encPts.map(p=>p[0])),rightTopY=Math.max(...encPts.map(p=>p[1]));
 const remove=b=>{
  const mx=(b[0][0]+b[1][0])/2,my=(b[0][1]+b[1][1])/2;
  return encPts.some(p=>Math.hypot(mx-p[0],my-p[1])<80)
   || Math.hypot(mx-rightTopX,my-rightTopY)<100;
 };
 const kept=bridges.filter(b=>!remove(b));
 // 嵌套包围（≥5 桥）时直接替换全部，避免 grid/auto 桥千扰；
 // 单层包围（3–4 桥）保留远处内容（囚的人、国的玉）
 const combined=enclosures.length>=5?[...enclosures]:[...kept,...enclosures];
 try{
  const refined=extract({...input,preserve_bridges:[]},combined);
  if(refined.raw.length!==entry.count||refined.medians.some(m=>!m))return null;
  return {bridges:combined,result:refined,enclosureBridges:enclosures};
 }catch{return null;}
}
