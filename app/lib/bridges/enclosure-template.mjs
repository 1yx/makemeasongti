// 围栏桥模板：口/囚/国 等包围结构（竖…横折…横）在三个内角加桥切分。
// 跨轮廓配对允许竖边倾斜，排除右上角（横折折点，同一笔画不需切分）。
import {extract,endpointsFor} from '../bridge-core.mjs';
import {bridgeKey} from './shared.mjs';

function findEnclosureBridges(input,endpoints,entry){
 const seq=entry.sequence;
 const frameStart=seq.findIndex(([feature],i)=>feature==='竖'&&seq[i+1]?.[0]==='横折'&&
  seq.slice(i+2).some(([later])=>later==='横'));
 if(frameStart<0)return null;
 const byContour=new Map();
 const frameEndpoints=frameStart===0&&seq.at(-1)[0]==='横'?endpoints.filter(e=>e.corner):endpoints;
 for(const e of frameEndpoints){const k=e.index[0];if(!byContour.has(k))byContour.set(k,[]);byContour.get(k).push(e);}
 const contours=[...byContour.keys()].sort((a,b)=>a-b);
 if(contours.length<2)return null;
 // 查所有轮廓对（日的内部横把洞分成两个轮廓，外框可能是 contour 2）
 const pairs=[];
 for(let ci=0;ci<contours.length;ci++)for(let cj=ci+1;cj<contours.length;cj++){
  const cA=byContour.get(contours[ci]),cB=byContour.get(contours[cj]);
  for(const a of cA)for(const b of cB){
   const dx=Math.abs(a.point[0]-b.point[0]),dy=Math.abs(a.point[1]-b.point[1]);
   if((a.corner||b.corner)&&dy>=20&&dy<=40&&dx<=Math.max(10,dy/2)){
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
 // 允许笔数不符时尝试加桥，最终须正确
 const {endpoints}=endpointsFor(input);
 const enclosures=findEnclosureBridges(input,endpoints,entry);
 if(!enclosures)return null;
 const key=bridgeKey;
 // 移除围栏角附近的旧自动桥，保留远处内容（囚的人、国的玉、四的内部桥）
 // 右上角 = 横折折点：用围栏端点的最大 x 和最大 y 估计位置，只删该点附近的桥
 const encPts=enclosures.flat();
 const rightTopX=Math.max(...encPts.map(p=>p[0])),rightTopY=Math.max(...encPts.map(p=>p[1]));
 // 只删右上角附近的旧桥；80px 通用删除会误删井字格横墙
 const remove=b=>{
  const mx=(b[0][0]+b[1][0])/2,my=(b[0][1]+b[1][1])/2;
  return mx>=rightTopX-20&&Math.hypot(mx-rightTopX,my-rightTopY)<100;
 };
 const kept=bridges.filter(b=>!remove(b));
 // 先试合并（保留井字格/墙分隔桥），不行再试替换（嵌套包围需要替换）
 const candidates=[[...kept,...enclosures]];
 if(entry.sequence.at(-1)[0]==='横')candidates.push([...enclosures]);
 for(const combined of candidates){
  try{
   const unique=[...new Map(combined.map(b=>[key(b),b])).values()];
   const refined=extract({...input,preserve_bridges:[]},unique);
   if(refined.raw.length===entry.count&&!refined.medians.some(m=>!m)&&!refined.log.some(l=>l.cls==='error'))
    return {bridges:unique,result:refined,enclosureBridges:enclosures};
  }catch{}
 }
 return null;
}
