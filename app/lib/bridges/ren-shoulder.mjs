// 共边两端的切线转角：在区域路径（原生曲线，补像素之前）上找到共边（切分桥所在的边），
// 用同向遍历的入射、出射切线量共边两端与相邻轮廓边之间的转折角。直线与二次曲线统一取端点切线；
// 控制点与端点重合时取最近的有效方向（退到对端）；转角与绕向无关（反向遍历得到同值）。
// 供单人旁撇竖接缝与隹肩判据使用，不依赖端点标签或 SVG 字符串形式。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {extract} from '../bridge-core.mjs';

const same=(a,b,tol=0.02)=>Math.hypot(a[0]-b[0],a[1]-b[1])<tol;
const length=d=>Math.hypot(d[0],d[1]);
const norm=d=>{const n=length(d);return n?[d[0]/n,d[1]/n]:null;};
const angleOf=(d1,d2)=>{const a=norm(d1),b=norm(d2);if(!a||!b)return null;return Math.acos(Math.max(-1,Math.min(1,a[0]*b[0]+a[1]*b[1])))*180/Math.PI;};

// 区域路径 → 有序边列表 {start,end,curve,control}（按上游提取器的输出顺序，闭合）。
export function outlineEdges(path){
 return tool.svg.convertSVGPathToPaths(path).flat().map(e=>({start:[...e.start],end:[...e.end],curve:!!e.control,control:e.control?[...e.control]:null}));
}
// 边在 start／end 处沿行进方向（start→end）的切线；控制点与端点重合时退到对端。
export function edgeTangent(edge,at){
 const {start,end,control,curve}=edge;
 const guide=curve&&control&&!same(control,at==='start'?start:end)?control:null;
 return at==='start'?norm([(guide??end)[0]-start[0],(guide??end)[1]-start[1]]):norm([end[0]-(guide??start)[0],end[1]-(guide??start)[1]]);
}

// 共边 seam 在该区域路径中的两端转折角：angle = 相邻边进入该端点的方向 与 共边离开该端点的方向 的夹角。
// 0 表示平顺衔接（共边延续了相邻边的方向），180 表示折返。两端各返回所有相邻边的角（通常各一条）。
export function seamTurn(path,seam,tol=0.02){
 const edges=outlineEdges(path);
 const idx=edges.findIndex(e=>(same(e.start,seam[0],tol)&&same(e.end,seam[1],tol))||(same(e.start,seam[1],tol)&&same(e.end,seam[0],tol)));
 if(idx<0)return null;
 const edge=edges[idx];
 const out={};
 for(const [name,p] of [['upper',seam[1]],['lower',seam[0]]]){
  const leaving=same(edge.start,p,tol)?edgeTangent(edge,'start'):edgeTangent(edge,'end').map(v=>-v);
  const angles=[];
  edges.forEach((e,i)=>{
   if(i===idx||!(same(e.start,p,tol)||same(e.end,p,tol)))return;
   const arriving=same(e.end,p,tol)?edgeTangent(e,'end'):edgeTangent(e,'start').map(v=>-v);
   angles.push({edge:i,curve:e.curve,angle:arriving&&leaving?angleOf(arriving,leaving):null});
  });
  out[name]=angles;
 }
 return out;
}
// 两个区域共用一条边时，取各自一侧的转角：撇区域的上端、竖区域的下端各应平顺；其余两端一并返回。
export function shoulderAngles(paths,seam){
 const [pie,shu]=paths;
 const a=seamTurn(pie,seam),b=seamTurn(shu,seam);
 const pick=list=>list&&list.length===1?list[0].angle:list?.length?Math.min(...list.map(x=>x.angle??Infinity)):null;
 return {pie:a?{upper:pick(a.upper),lower:pick(a.lower),raw:a}:null,shu:b?{upper:pick(b.upper),lower:pick(b.lower),raw:b}:null};
}

// 判据阈值：人工核实的普通亻与隹肩在撇区域两端均在 8° 以内，琟的错误切口上端 108°。
// 两端都不超过 SMOOTH 为平顺；任一端超过 FOLD 为尖折（撇右缘被折断）；其间为歧义，交人工复核。
export const SMOOTH_LIMIT=12;
export const FOLD_LIMIT=40;
// shoulderAngles 的撇区域两端 → 判定。竖区域一端是竖顶角的天然拐角，不参与判定。
export function shoulderVerdict(angles){
 if(!angles?.pie||angles.pie.upper==null||angles.pie.lower==null)return {status:'not_applicable',reason:'共边未找到或切线退化'};
 const worst=Math.max(angles.pie.upper,angles.pie.lower);
 if(worst>FOLD_LIMIT)return {status:'sharp_fold',reason:`撇右缘在共边${angles.pie.upper>angles.pie.lower?'上':'下'}端转折 ${worst.toFixed(0)}°`};
 if(worst>SMOOTH_LIMIT)return {status:'ambiguous',reason:`共边端转折 ${worst.toFixed(0)}°，介于平顺与尖折之间`};
 return {status:'ok',reason:`共边两端转折 ${angles.pie.upper.toFixed(1)}°／${angles.pie.lower.toFixed(1)}°`};
}
// 试切：用新缝替换旧缝重新提取，不改输入。返回 {bridges, result, changed}；相邻笔的保护由调用方按区域路径核对。
export function trialSeam(input,bridges,oldSeam,newSeam,preserve_bridges=[]){
 const key=b=>b.map(p=>JSON.stringify(p)).sort().join('|');
 const kept=bridges.filter(b=>key(b)!==key(oldSeam));
 const cuts=[...kept,newSeam];
 const keptPreserve=preserve_bridges.filter(b=>key(b)!==key(oldSeam));
 const result=extract({...input,preserve_bridges:keptPreserve},cuts);
 return {bridges:cuts,result,changed:{removed:bridges.length-kept.length,added:1}};
}
