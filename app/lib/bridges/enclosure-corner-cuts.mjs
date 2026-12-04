// 包围部件的角部切分（OpenSpec recover-enclosure-corner-cuts）。
// 厂·广·尸·疒·户 的顶横左端与撇头连成一面时，字体自己的切点认得这个角：顶横上边的左端 P（上边向右、撇头顶边向左上）与下边的左端 Q
// （下边向右、撇身右缘向下）是两个角端点，只是没连成桥，桥搜索也不补，于是为凑笔数把别处的折笔拆开。
// 两处用到：
//   ① 原生桥之后、任何依赖笔数的步骤之前（proposeEnclosureCornerCuts）：区数不足就补 P–Q 一刀，补后不超过笔数；重切后用探测点核对归属——
//      横臂（角右侧）与撇身（角下方）分开，角块（撇头）归撇，其余区域一律不变。
//   ② 整字定稿前（local-cut-repair 的 cornerOnly 试切）：前面的接触／交叉修复按原生刀重建桥集会把角刀丢掉，再按轨迹代价增益换一次。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {extract, endpointsFor} from '../bridge-core.mjs';
import {containsPoint} from './crossing-bands.mjs';

export const CORNER_CUT_LIMIT=48, HEAD_EDGE={min:50,max:130}, ARM_MIN=200, BODY_MIN=100;
const ARM_PROBE_OFFSET=100;
const bridgeKey=b=>b.map(p=>p.join(',')).sort().join('|');
const pathKey=path=>tool.svg.convertSVGPathToPaths(path).flat().map(s=>JSON.stringify([s.start,s.control||null,s.end])).sort().join(';');
const unit=d=>{const L=Math.hypot(d[0],d[1])||1;return [d[0]/L,d[1]/L];};
const near=(a,b)=>Math.abs(a[0]-b[0])<0.05&&Math.abs(a[1]-b[1])<0.05;
// 端点上的轮廓段（起点或终点落在端点上），给出另一端与长度。
function edgesAt(segs,p){
 const out=[];
 for(const s of segs){if(near(s.start,p))out.push({to:s.end,len:Math.hypot(s.end[0]-p[0],s.end[1]-p[1])});else if(near(s.end,p))out.push({to:s.start,len:Math.hypot(s.start[0]-p[0],s.start[1]-p[1])});}
 return out;
}
export const hasFoldedEnclosure = entry => entry.sequence.some(([feature,component],i)=>
 feature==='横折'&&entry.sequence[i+1]?.[0]==='横'&&entry.sequence[i+1][1]===component);
// 候选角：P 上边向右（≥ARM_MIN）且撇头顶边向左上（长度 HEAD_EDGE、横行程不小于纵行程）；Q 在 P 正下方 20–48、下边向右、撇身右缘向下。
export function enclosureCornerCandidates(input,bridges,{terminal=false}={}){
 const {endpoints}=endpointsFor(input);
 const paths=tool.svg.convertSVGPathToPaths(input.path);
 const segs=paths.flat();
 // 框内分格截短了顶横下缘。仅对四条直边围成的矩形内孔使用孔宽。
 const cellCorners=new Set(paths.filter(r=>r.length===4&&r.every(s=>!s.control&&
  (Math.abs(s.start[0]-s.end[0])<0.05||Math.abs(s.start[1]-s.end[1])<0.05))).flatMap(r=>r.map(s=>String(s.start))));
 const corners=endpoints.filter(e=>e.corner).map(e=>e.point);
 const keys=new Set(bridges.map(bridgeKey));
 const out=[];
 for(const P of corners){
  const ep=edgesAt(segs,P);
  const top=ep.find(e=>e.to[0]-P[0]>=ARM_MIN&&Math.abs(e.to[1]-P[1])<=10);
  const head=ep.find(e=>e.to[0]-P[0]<=-40&&e.to[1]-P[1]>=12&&Math.abs(e.to[0]-P[0])>=Math.abs(e.to[1]-P[1])&&e.len>=HEAD_EDGE.min&&e.len<=HEAD_EDGE.max);
  if(!top||!head)continue;
  for(const Q of corners){
   const dy=P[1]-Q[1],dx=Q[0]-P[0];
   if(dy<20||dy>CORNER_CUT_LIMIT||Math.abs(dx)>25||Math.hypot(dx,dy)>CORNER_CUT_LIMIT)continue;
   const eq=edgesAt(segs,Q);
   const minArm=cellCorners.has(String(Q))?ARM_PROBE_OFFSET+Math.abs(dx)/2:ARM_MIN;
   const bottom=eq.find(e=>e.to[0]-Q[0]>=minArm&&Math.abs(e.to[1]-Q[1])<=10);
   const body=eq.find(e=>Q[1]-e.to[1]>=BODY_MIN&&Math.abs(e.to[0]-Q[0])<=20);
   if(!bottom||!body)continue;
   if(keys.has(bridgeKey([P,Q])))continue;
   // cut 两端按坐标排序，与桥搜索写出的桥同序（厂 的桥是 [[216.064,728.064],[228.352,758.784]]）。
   out.push({P,Q,cut:[P,Q].sort((a,b)=>a[0]-b[0]||a[1]-b[1]),head:unit([head.to[0]-P[0],head.to[1]-P[1]]),headLen:head.len,body:unit([body.to[0]-Q[0],body.to[1]-Q[1]])});
  }
 }
 // 户内横的右端与横折的竖段相接。上下角各有一条向左的横边；
 // 切开后横端单独收笔，竖段在端口上下均连续。
 if(terminal)for(const P of corners){
  const edges=edgesAt(segs,P);
  if(!edges.some(e=>P[0]-e.to[0]>=ARM_MIN&&Math.abs(P[1]-e.to[1])<1)||
     !edges.some(e=>Math.abs(P[0]-e.to[0])<1&&e.to[1]-P[1]>=BODY_MIN))continue;
  for(const Q of corners){
   const height=P[1]-Q[1];
   if(Math.abs(P[0]-Q[0])>=1||height<20||height>CORNER_CUT_LIMIT)continue;
   const lower=edgesAt(segs,Q);
   if(!lower.some(e=>Q[0]-e.to[0]>=ARM_MIN&&Math.abs(Q[1]-e.to[1])<1)||
      !lower.some(e=>Math.abs(Q[0]-e.to[0])<1&&Q[1]-e.to[1]>=height))continue;
   const cut=[Q,P];
   if(!keys.has(bridgeKey(cut)))out.push({P,Q,cut,terminal:true});
  }
 }
 return out;
}
// 重切后核对：横臂（角右侧 100）、撇身（Q 沿右缘向下 120，再向撇身一侧挪 8 以免落在边上）、角块（撇头顶边中点略向内）三个探测点都有归属，横臂与撇身分开，角块与撇身同区。
export function cornerProbes(c){
 const mid=[(c.P[0]+c.Q[0])/2,(c.P[1]+c.Q[1])/2];
 if(c.terminal)return {arm:[mid[0]-ARM_PROBE_OFFSET,mid[1]],body:[mid[0]+8,c.Q[1]-14],block:[mid[0]+8,c.P[1]+14]};
 const side=Math.sign(c.head[0])||-1;
 return {arm:[mid[0]+ARM_PROBE_OFFSET,mid[1]],body:[c.Q[0]+120*c.body[0]+8*side,c.Q[1]+120*c.body[1]],block:[c.P[0]+c.headLen*0.5*c.head[0]+6,c.P[1]+c.headLen*0.5*c.head[1]-6]};
}
export function cornerOwned(raw,c){
 const probes=cornerProbes(c);
 const region=pt=>raw.findIndex(path=>containsPoint(path,pt));
 const arm=region(probes.arm),body=region(probes.body),block=region(probes.block);
 return {probes,ok:arm>=0&&body>=0&&block>=0&&arm!==body&&block===body};
}
// 连成的那一面被切成两块：旧区域恰少一个、新区域恰多两个（总数 +1），其余轮廓原样。
const onlyFaceSplit=(before,after)=>before.filter(k=>!after.includes(k)).length===1&&after.length===before.length+1;
// 返回 {bridges, result, cuts} 或 null；cuts 记每处 {added, removed, probes}。
// 这里只在区数不足（< 笔数）时补刀，补后不超过笔数。区数已对的字不在这一步换刀：后面的接触／交叉修复会按原生刀重建桥集，
// 此时的换刀保不住，还可能让后续步骤走偏（庸 曾从 11 区变成 18 区）；换刀统一放在整字定稿前按轨迹代价决定（local-cut-repair 的 cornerOnly）。
export function proposeEnclosureCornerCuts(input,bridges,result,entry,{preserve_bridges=[]}={}){
 if(!entry||!input?.path)return null;
 const reextract=cuts=>extract({...input,preserve_bridges},cuts);
 let current={bridges:[...bridges],result},cuts=[];
 for(let round=0;round<3&&current.result.raw.length<entry.count;round++){
  const candidates=enclosureCornerCandidates(input,current.bridges);
  if(!candidates.length)break;
  const beforeKeys=current.result.raw.map(pathKey);
  let accepted=null;
  for(const c of candidates){
   let trial;
   try{trial=reextract([...current.bridges,c.cut]);}catch{continue;}
   if(trial.log.some(l=>l.cls==='error')||trial.raw.length>entry.count)continue;
   if(!onlyFaceSplit(beforeKeys,trial.raw.map(pathKey)))continue;
   const check=cornerOwned(trial.raw,c);
   if(!check.ok)continue;
   accepted={bridges:[...current.bridges,c.cut],result:trial,cut:{added:c.cut,removed:null,probes:check.probes}};break;
  }
  if(!accepted)break;
  const r=p=>p.map(v=>Math.round(v)).join(',');
  accepted.result.log.push({cls:'info',message:`包围角部补刀 ${accepted.cut.added.map(r).join('–')}${accepted.cut.removed?'，去掉拆开折笔的刀 '+accepted.cut.removed.map(r).join('–'):''}`});
  cuts.push(accepted.cut);
  current={bridges:accepted.bridges,result:accepted.result};
 }
 return cuts.length?{bridges:current.bridges,result:current.result,cuts}:null;
}
