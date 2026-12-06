// 围栏桥模板：口/囚/国 等包围结构（竖…横折…横）在三个内角加桥切分。
// 跨轮廓配对允许竖边倾斜，排除右上角（横折折点，同一笔画不需切分）。
import {extract,endpointsFor} from '../bridge-core.mjs';
import {bounds,bridgeKey} from './shared.mjs';

const isHorizontalFold=feature=>feature==='横折'||feature==='横折钩';

// 右上转折属于同一笔。两种框形按各自的轮廓范围清除转折处的旧桥。
function keepOutsideFold(bridges,minX,minY,corner=null){
 return bridges.filter(bridge=>{
  if(!corner)return !bridge.every(([x,y])=>x>=minX&&y>=minY);
  const x=(bridge[0][0]+bridge[1][0])/2,y=(bridge[0][1]+bridge[1][1])/2;
  return x<minX||Math.hypot(x-corner[0],y-corner[1])>=100;
 });
}

function extractFrame(input,bridges,count){
 try{
  const result=extract(input,bridges);
  if(result.raw.length===count&&result.medians.every(Boolean)&&!result.log.some(l=>l.cls==='error'))return result;
 }catch{}
 return null;
}

function isContactPair(a,b,minHeight,maxHeight,maxSlope,minWidth=0){
 const dx=Math.abs(a.point[0]-b.point[0]),dy=Math.abs(a.point[1]-b.point[1]);
 return (a.corner||b.corner)&&dy>=minHeight&&dy<=maxHeight&&dx<=Math.max(minWidth,dy*maxSlope);
}

// Find the open frame within its own vertical band. A preceding stroke can
// sit above the frame and must keep its own cuts.
function applyStraightLeftFrame(input,bridges,entry,endpoints){
 const [left,bottom,right,top]=bounds(endpoints.map(e=>e.point));
 const width=right-left,height=top-bottom;
 const corners=endpoints.filter(e=>e.corner&&e.point[0]<left+width*.42);
 for(const a of corners)for(const b of corners){
  if(a.index[0]!==b.index[0]||a.point[1]<=b.point[1]||!isContactPair(a,b,18,55,.6))continue;
  const [x,y]=b.point;
  const foldCuts=bridges.filter(cut=>cut.every(([px,py])=>px>x+width*.35&&Math.abs(py-y)<55)
   &&Math.abs(cut[0][0]-cut[1][0])>2*Math.abs(cut[0][1]-cut[1][1]));
  if(!foldCuts.length)continue;
  const cut=[a.point,b.point];
  const combined=[...bridges.filter(b=>!foldCuts.includes(b)&&bridgeKey(b)!==bridgeKey(cut)),cut];
  const result=extractFrame(input,combined,entry.count);
  if(!result)continue;
  const oriented=result.medians.map(m=>m[0][1]>=m.at(-1)[1]?m:[...m].reverse());
  const startsNear=([px,py])=>Math.abs(px-x)<width*.13&&Math.abs(py-y)<height*.12;
  const descends=m=>m.at(-1)[1]<y-height*.22;
  const leftWall=oriented.some(m=>startsNear(m[0])&&descends(m)&&m.every(([px])=>Math.abs(px-x)<width*.13));
  const fold=oriented.some(m=>startsNear(m[0])&&descends(m)&&m.at(-1)[0]>x+width*.35&&
   m.some(([px,py])=>px>x+width*.35&&Math.abs(py-y)<height*.1));
  if(leftWall&&fold)return {bridges:combined,result,openFrame:true};
 }
 return null;
}

function applyOpenFrame(input,bridges,entry,endpoints){
 const [left,bottom,right,top]=bounds(endpoints.map(e=>e.point));
 const width=right-left,height=top-bottom;
 const upper=endpoints.filter(e=>e.point[0]<left+width*.35&&e.point[1]>top-height*.18);
 const kept=keepOutsideFold(bridges,left+width*.65,top-height*.18);
 for(const a of upper)for(const b of upper){
  const dx=a.point[0]-b.point[0];
  if(!a.corner||!b.corner||dx<0||dx>30||a.point[1]<=b.point[1]||!isContactPair(a,b,18,55,1))continue;
  const cut=[a.point,b.point];
  const combined=[...kept.filter(b=>bridgeKey(b)!==bridgeKey(cut)),cut];
  const result=extractFrame(input,combined,entry.count);
  if(!result)continue;
  const hook=result.medians.findIndex(m=>[m,[...m].reverse()].some(p=>
   p[0][0]<left+width*.4&&p[0][1]>top-height*.2&&
   p.some(([x,y])=>x>left+width*.7&&y>top-height*.2)&&p.at(-1)[1]<top-height*.35));
  const vertical=result.medians.findIndex((m,i)=>i!==hook&&[m,[...m].reverse()].some(p=>
   p[0][0]<left+width*.4&&p[0][1]>top-height*.2&&
   p.some(([x,y])=>x<left+width*.4&&y<bottom+height*.2)&&p.at(-1)[0]>left+width*.7));
  if(hook>=0&&vertical>=0)return {bridges:combined,result,openFrame:true};
 }
 return null;
}

function findEnclosureBridges(endpoints,seq,frameStart){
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
   if(isContactPair(a,b,20,40,.5,10)){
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
export function apply(input,bridges,entry){
 const [first,second]=entry.sequence;
 const open=entry.count===2&&isHorizontalFold(first?.[0])&&second?.[0]==='竖弯钩';
 const seq=entry.sequence;
 const frameStart=seq.findIndex(([feature],i)=>feature==='竖'&&isHorizontalFold(seq[i+1]?.[0])&&
  seq.slice(i+2).some(([later])=>later==='横'));
 const straightLeft=seq.some(([feature],i)=>feature==='竖'&&isHorizontalFold(seq[i+1]?.[0]));
 if(!open&&!straightLeft&&frameStart<0)return null;
 // 允许笔数不符时尝试加桥，最终须正确
 const {endpoints}=endpointsFor(input);
 if(open)return applyOpenFrame(input,bridges,entry,endpoints);
 if(frameStart<0)return applyStraightLeftFrame(input,bridges,entry,endpoints);
 const enclosures=findEnclosureBridges(endpoints,seq,frameStart);
 if(process.env.XG_DEBUG)console.error('[enclosure] frameStart',frameStart,'bridges in',bridges.length,'pairs',enclosures?.length??0);
 if(!enclosures)return null;
 const key=bridgeKey;
 // 移除围栏角附近的旧自动桥，保留远处内容（囚的人、国的玉、四的内部桥）
 // 右上角 = 横折折点：用围栏端点的最大 x 和最大 y 估计位置，只删该点附近的桥
 const encPts=enclosures.flat();
 const rightTopX=Math.max(...encPts.map(p=>p[0])),rightTopY=Math.max(...encPts.map(p=>p[1]));
 // 只删右上角附近的旧桥；80px 通用删除会误删井字格横墙
 const kept=keepOutsideFold(bridges,rightTopX-20,rightTopY,[rightTopX,rightTopY]);
 // 先试合并（保留井字格/墙分隔桥），不行再试替换（嵌套包围需要替换）
 const candidates=[[...kept,...enclosures]];
 if(entry.sequence.at(-1)[0]==='横')candidates.push([...enclosures]);
 for(const combined of candidates){
  const unique=[...new Map(combined.map(b=>[key(b),b])).values()];
  const refined=extractFrame({...input,preserve_bridges:[]},unique,entry.count);
  if(process.env.XG_DEBUG&&!refined){let regions='?';try{regions=extract({...input,preserve_bridges:[]},unique).raw.length;}catch{}console.error('[enclosure] candidate',candidates.indexOf(combined),'regions',regions,'/',entry.count,'errors',(()=>{try{return extract({...input,preserve_bridges:[]},unique).log.filter(l=>l.cls==='error').length;}catch{return '?'}})());}
  if(refined)return {bridges:unique,result:refined,enclosureBridges:enclosures};
 }
 return null;
}
