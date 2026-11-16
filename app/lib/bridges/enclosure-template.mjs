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
 const c0=byContour.get(contours[0]),c1=byContour.get(contours[1]);
 const pairs=[];
 for(const a of c0)for(const b of c1){
  const dx=Math.abs(a.point[0]-b.point[0]),dy=Math.abs(a.point[1]-b.point[1]);
  if(dx<=10&&dy>=20&&dy<=40){
   const pair=a.point[1]>b.point[1]?[a.point,b.point]:[b.point,a.point];
   pairs.push({bridge:pair,x:(a.point[0]+b.point[0])/2,y:(a.point[1]+b.point[1])/2});
  }
 }
 if(pairs.length<3)return null;
 const xs=pairs.map(p=>p.x),ys=pairs.map(p=>p.y);
 const xMid=(Math.min(...xs)+Math.max(...xs))/2,yMid=(Math.min(...ys)+Math.max(...ys))/2;
 const filtered=pairs.filter(p=>!(p.x>xMid&&p.y>yMid));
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
 // 移除围栏角附近的旧自动桥（右上象限 = 横折折点 + 距离 <80px），保留远处内容
 const encXs=enclosures.flat().map(p=>p[0]),encYs=enclosures.flat().map(p=>p[1]);
 const xMid=(Math.min(...encXs)+Math.max(...encXs))/2,yMid=(Math.min(...encYs)+Math.max(...encYs))/2;
 const remove=b=>{
  const mx=(b[0][0]+b[1][0])/2,my=(b[0][1]+b[1][1])/2;
  return (mx>xMid&&my>yMid)||enclosures.flat().some(p=>Math.hypot(mx-p[0],my-p[1])<80);
 };
 const kept=bridges.filter(b=>!remove(b));
 const combined=[...kept,...enclosures];
 try{
  const refined=extract({...input,preserve_bridges:[]},combined);
  if(refined.raw.length!==entry.count||refined.medians.some(m=>!m))return null;
  return {bridges:combined,result:refined};
 }catch{return null;}
}
