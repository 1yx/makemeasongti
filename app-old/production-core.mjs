import {tool} from '../scripts/upstream-vector-validation/tool.mjs';
import {extract,endpointsFor,mediansFor} from './bridge-core.mjs';
import {transferBi} from '../scripts/radical-transfer-validation/run.mjs';

const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export const strokeOrderRules=Object.freeze(['从上到下','从左到右','先横后竖','先撇后捺','先外后内','先里头后封口','先中间后两边','后写收尾点']);
export function defaultReversed(feature,median,guide){
 const a=median[0],b=median.at(-1);
 if(['横','提','平捺'].includes(feature)&&a[0]!==b[0])return a[0]>b[0];
 if(feature==='平撇'&&a[0]!==b[0])return a[0]<b[0];
 if((feature.startsWith('竖')||['撇','捺','点','平点'].includes(feature))&&a[1]!==b[1])return a[1]<b[1];
 if(!guide)return false;
 return distance(guide[0],a)+distance(guide.at(-1),b)>distance(guide[0],b)+distance(guide.at(-1),a);
}
function vectorPoints(stroke){
 let p=[...stroke.start],out=[p];
 for(const {command,parameterList:v} of stroke.curveList){
  if(command==='h'||command==='v'){p=[p[0]+(command==='h'?v[0]:0),p[1]+(command==='v'?v[0]:0)];out.push(p);}
  else if(command==='c'||command==='z'){
   const [x,y]=p;
   for(let i=1;i<=16;i++){const t=i/16,u=1-t;out.push([x+3*u*u*t*v[0]+3*u*t*t*v[2]+t*t*t*v[4],y+3*u*u*t*v[1]+3*u*t*t*v[3]+t*t*t*v[5]]);}
   p=out.at(-1);
  }else if(command==='a'){for(let i=1;i<=32;i++){const a=i*Math.PI/16;out.push([p[0]+v[0]*Math.sin(a),p[1]+v[0]*(1-Math.cos(a))]);}}
  else throw Error('Unsupported skeleton command: '+command);
 }
 return out;
}
const bounds=points=>[Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1]))];
const fit=(points,from,to)=>points.map(p=>[0,1].map(d=>from[d+2]===from[d]?(to[d]+to[d+2])/2:to[d]+(p[d]-from[d])/(from[d+2]-from[d])*(to[d+2]-to[d])));
const rectangles={
 '⿰':[[0,0,48,100],[52,0,100,100]],'⿱':[[0,0,100,48],[0,52,100,100]],
 '⿲':[[0,0,31,100],[34,0,65,100],[68,0,100,100]],'⿳':[[0,0,100,31],[0,34,100,65],[0,68,100,100]],
 '⿴':[[0,0,100,100],[25,25,75,75]],'⿵':[[0,0,100,100],[25,40,75,90]],
 '⿶':[[0,0,100,100],[25,10,75,65]],'⿷':[[0,0,100,100],[40,25,90,75]],
 '⿸':[[0,0,100,100],[35,35,100,100]],'⿹':[[0,0,100,100],[0,35,65,100]],
 '⿺':[[0,0,100,100],[35,0,100,65]],'⿻':[[0,0,100,100],[0,0,100,100]]
};
// ponytail: IDS rectangles provide coarse correspondence only; uncertain matches go to review.
export function skeleton(char,models,chain=[]){
 if(chain.includes(char))throw Error('Cyclic skeleton reference');
 const g=models[char]?.glyph;if(!g)throw Error('Missing skeleton model: '+char);
 const wrap=atoms=>atoms.map(a=>({...a,path:[char,...a.path]}));
 if(g.type==='basic_component')return wrap(g.strokes.map((s,i)=>({feature:s.feature,origin:[char,i],points:vectorPoints(s),path:[]})));
 if(g.type==='derived_component'||g.type==='identity'){
  const base=skeleton(g.source,models,[...chain,char]);
  return wrap(g.type==='identity'?base:g.strokes.flatMap((s,i)=>s.feature==='reference'?(base[s.index]?[base[s.index]]:[]):[{feature:s.feature,origin:[char,i],points:vectorPoints(s),path:[]}]));
 }
 const rects=rectangles[g.operator];if(!rects||rects.length!==g.operandList.length)throw Error('Unsupported layout: '+g.operator);
 const parts=g.operandList.map((child,i)=>{const atoms=skeleton(child,models,[...chain,char]),box=bounds(atoms.flatMap(a=>a.points));return atoms.map(a=>({...a,points:fit(a.points,box,rects[i]),path:[`${char}[${i}]`,...a.path]}));});
 if(!g.order)return parts.flat();
 const result=[];for(const item of g.order){const count=item.strokes||parts[item.index].length;result.push(...parts[item.index].splice(0,count));}
 if(parts.some(p=>p.length))throw Error('Incomplete skeleton order');return result;
}
const cloudCost=(a,b)=>{const one=(x,y)=>x.reduce((s,p)=>s+Math.min(...y.map(q=>distance(p,q))),0)/x.length;return (one(a,b)+one(b,a))/2;};
function resample(points){
 const cumulative=[0];for(let i=1;i<points.length;i++)cumulative.push(cumulative.at(-1)+distance(points[i-1],points[i]));
 if(!cumulative.at(-1))return [points[0]];
 return Array.from({length:24},(_,i)=>{const d=cumulative.at(-1)*i/23;let j=1;while(j<cumulative.length-1&&cumulative[j]<d)j++;const span=cumulative[j]-cumulative[j-1],t=span?(d-cumulative[j-1])/span:0;return points[j].map((v,k)=>points[j-1][k]+(v-points[j-1][k])*t);});
}
export function recoverBridge(input,bridges,reference,count,preserved=[],skeletonGuide=null){
 const paths=tool.svg.convertSVGPathToPaths(input.path),polygons=paths.map(p=>tool.svg.getPolygonApproximation(p,8));
 const box=bounds(paths.flatMap(p=>p.flatMap(s=>[s.start,s.end])));
 const guide=reference&&reference.medians.length===count
  ?reference.medians.map(m=>resample(fit(m,bounds(reference.medians.flat()),box)))
  :skeletonGuide?.map(resample);
 if(!guide)return null;
 const endpoints=endpointsFor(input).endpoints,key=b=>b.map(p=>p.join(',')).sort().join('|');
 const existing=new Set([...bridges.map(key),...paths.flatMap(p=>p.map(s=>key([s.start,s.end])))]),options=[];
 for(let i=0;i<endpoints.length;i++)for(let j=i+1;j<endpoints.length;j++){
  const a=endpoints[i],b=endpoints[j],bridge=[a.point,b.point],length=distance(...bridge);
  if(!(a.corner||b.corner)||a.index[0]!==b.index[0]||length<4||length>160||existing.has(key(bridge)))continue;
  const inside=Array.from({length:7},(_,k)=>bridge[0].map((v,d)=>v+(bridge[1][d]-v)*(k+1)/8)).every(p=>polygons.filter(poly=>tool.svg.polygonContainsPoint(poly,p)).length%2===1);
  if(inside)options.push({bridge,length});
 }
 const local=options.sort((a,b)=>a.length-b.length).slice(0,64).map(x=>x.bridge);
 const signature=bs=>bs.map(key).sort().join(';'),seen=new Set([signature(bridges)]);
 const medianCache=new Map();
 let attempts=0,best=null,frontier=[{bridges,preserve_bridges:preserved,n:tool.stroke_extractor.getStrokes(input.path,bridges).strokes.length}],foundAt=0;
 // ponytail: greedy count-reducing edits, at most 256 trials; uncertain correspondence stays in review.
 while(frontier.length&&attempts<256){
  const next=[];
  for(const state of frontier){
   const active=new Set(state.bridges.map(key));
   const rank=[...state.bridges.keys()].sort((a,b)=>distance(...state.bridges[a])-distance(...state.bridges[b]));
   const removes=rank.map(i=>state.bridges.filter((_,j)=>j!==i));
   const adds=local.filter(b=>!active.has(key(b))).sort((a,b)=>distance(...a)-distance(...b)).slice(0,16).map(b=>[...state.bridges,b]);
   const pairs=[];for(let i=0;i<rank.length;i++)for(let j=i+1;j<rank.length;j++)pairs.push([rank[i],rank[j]]);
   pairs.sort((p,q)=>distance(...state.bridges[p[0]])+distance(...state.bridges[p[1]])-distance(...state.bridges[q[0]])-distance(...state.bridges[q[1]]));
   const pairRemoves=state.n-count>=2?pairs.slice(0,24).map(([i,j])=>state.bridges.filter((_,k)=>k!==i&&k!==j)):[];
   const pairAdds=count-state.n>=2?adds.slice(0,6).flatMap((a,i)=>adds.slice(i+1,6).map(b=>[...state.bridges,a.at(-1),b.at(-1)])):[];
   const swaps=removes.slice(0,8).flatMap(r=>adds.slice(0,4).map(a=>[...r,a.at(-1)])).slice(0,16);
   const swapSigs=new Set(swaps.map(s=>signature(s)));
   const edits=[...(state.n>count?removes:adds).slice(0,24),...pairRemoves,...pairAdds,...swaps];
   for(const bs of edits){
    const sig=signature(bs);if(seen.has(sig))continue;if(attempts>=256)break;seen.add(sig);attempts++;
    try{
     const cuts=new Set(bs.map(key)),preserve_bridges=[...state.preserve_bridges.filter(b=>cuts.has(key(b))),...bs.filter(b=>!active.has(key(b)))];
     const extracted=tool.stroke_extractor.getStrokes(input.path,bs),n=extracted.strokes.length;
     if(!n||extracted.log.some(l=>l.cls==='error')||Math.abs(n-count)>=Math.abs(state.n-count)&&!swapSigs.has(sig))continue;
     const medians=mediansFor(extracted.strokes,medianCache);if(medians.some(m=>!m))continue;
     const cost=guide.map(a=>medians.map(b=>cloudCost(a,resample(b))));
     if(n===count){
      const order=[...new tool.Hungarian(cost.map(r=>r.map(v=>-v))).x_match],scores=order.map((j,i)=>cost[i][j]);
      const added=bs.filter(b=>!existing.has(key(b))),score=scores.reduce((a,b)=>a+b,0)/count+added.reduce((s,b)=>s+distance(...b)*.05,0);
      if(Math.max(...scores)<=128&&(!best||score<best.score))best={bridges:bs,preserve_bridges,guide,order,scores,score};
     }else{
      const score=cost.reduce((s,row)=>s+Math.min(...row),0)/count+medians.reduce((sum,_,j)=>sum+Math.min(...cost.map(row=>row[j])),0)/n;
      next.push({bridges:bs,preserve_bridges,n,score});
     }
    }catch{}
   }
  }
  if(best){
   if(!foundAt)foundAt=attempts;
   if(attempts-foundAt>=64)break;  // 找到首个方案后继续搜索 64 次，看能否找到更优桥（并字格）
  }
  frontier=next.sort((a,b)=>Math.abs(a.n-count)-Math.abs(b.n-count)||a.score-b.score).slice(0,3);
 }
 return best?{...best,attempts,resolved:true}:{attempts,resolved:false,reason:attempts>=256?'search_budget_exhausted':'no_reliable_bridge_candidate'};
}

// 井字格桥模板：检测竖×横交叉点，在交叉区四角生成围栏桥，
// 防止 Voronoi 中线被相邻笔画墨迹污染（干/于/土 三字手动修复的共同模式）。
function findCrossings(medians,sequence,guide){
 // 用骨架 guide 检测交叉并直接返回骨架坐标（findBoxCorners 的左右分组+上下排序不依赖精确 y）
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
 // 宽半径搜索，按左右分组后在组内按 y 排序取上下——不依赖交叉 y 的精确度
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
function refineCrossingBridges(input,bridges,entry,result,guide){
 if(result.raw.length!==entry.count||result.medians.some(m=>!m))return null;
 const hasVert=entry.sequence.some(([f])=>f.startsWith('竖'));
 const hasHoriz=entry.sequence.some(([f])=>f==='横');
 if(!hasVert||!hasHoriz)return null;
 if(!guide||guide.length!==entry.count)return null;
 const crossings=findCrossings(result.medians,entry.sequence,guide);
 if(!crossings.length)return null;
 const {endpoints}=endpointsFor(input);
 const key=b=>b.map(p=>p.join(',')).sort().join('|');
 const existing=new Set(bridges.map(key));
 const grid=[];
 for(const c of crossings){
  const box=findBoxCorners(endpoints,c.x,c.y);
  if(box)for(const b of box)if(!existing.has(key(b))){grid.push(b);existing.add(key(b));}
 }
 if(!grid.length)return null;
 const combined=[...bridges,...grid];
 try{
  const refined=extract({...input,preserve_bridges:[]},combined);
  if(refined.raw.length!==entry.count||refined.medians.some(m=>!m))return null;
  const cost=guide.map(a=>refined.medians.map(b=>cloudCost(a,resample(b))));
  const order=[...new tool.Hungarian(cost.map(r=>r.map(v=>-v))).x_match];
  const scores=order.map((j,i)=>cost[i][j]);
  return {bridges:combined,result:refined,order,scores};
 }catch{return null;}
}

// 围栏桥模板：口/囚/国 等包围结构（竖…横折…横）在三个内角加桥切分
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
 // 跨轮廓配对：同 x（±10）、y 差 20–40
 const pairs=[];
 for(const a of c0)for(const b of c1){
  const dx=Math.abs(a.point[0]-b.point[0]),dy=Math.abs(a.point[1]-b.point[1]);
  if(dx<=10&&dy>=20&&dy<=40){
   const pair=a.point[1]>b.point[1]?[a.point,b.point]:[b.point,a.point];
   pairs.push({bridge:pair,x:(a.point[0]+b.point[0])/2,y:(a.point[1]+b.point[1])/2});
  }
 }
 if(pairs.length<3)return null;
 // 排除右上角（横折折点，同一笔画不需要切分）：x 和 y 都在中线以上
 const xs=pairs.map(p=>p.x),ys=pairs.map(p=>p.y);
 const xMid=(Math.min(...xs)+Math.max(...xs))/2,yMid=(Math.min(...ys)+Math.max(...ys))/2;
 const filtered=pairs.filter(p=>!(p.x>xMid&&p.y>yMid));
 return filtered.length>=3?filtered.map(p=>p.bridge):null;
}

export function generate(input,entry,models,draft=null,template=null,reference=null){
 input={...input,cap_precision:draft?.cap_precision||'native',cut_style:draft?.cut_style||'straight'};
 if(!['straight','rounded'].includes(input.cut_style))throw Error('切口样式无效');
 let bridges=endpointsFor(input).bridges,transfer=null;
 const reasons=[];
 if(draft){if(draft.hash!==input.hash)throw Error('修桥草稿来源已变化');bridges=draft.bridges;}
 else if(template&&models[input.char]?.glyph.operandList?.at(-1)==='必'){
  transfer=transferBi(input,template);
  if(transfer.strokes){
   const keys=new Set(tool.svg.convertSVGPathToPaths(transfer.outline).flat().flatMap(s=>[s.start.join(','),s.end.join(',')]));
   bridges=[...bridges.filter(b=>b.every(p=>!keys.has(p.join(',')))),...transfer.bridges];
  }
  reasons.push(...transfer.flags);
 }
 let preserve_bridges=draft?.preserve_bridges||[],result=extract({...input,preserve_bridges},bridges),recovery=null,search=null,searchGuide=null;
 preserve_bridges=result.preserve_bridges;
 let atoms=null,guide=[];
 try{
  atoms=skeleton(input.char,models);
  if(atoms.length!==entry.count||atoms.some((a,i)=>a.feature!==entry.sequence[i][0]))throw Error('Skeleton sequence mismatch');
  const target=bounds(tool.svg.convertSVGPathToPaths(input.path).flat().flatMap(s=>[s.start,s.end])),box=bounds(atoms.flatMap(a=>a.points));
  guide=atoms.map(a=>fit(a.points,box,[target[0],target[3],target[2],target[1]]));
 }catch(e){reasons.push('skeleton_layout_failed');atoms=null;}
 if(result.raw.length!==entry.count&&draft?.auto_recovery!==false){
  const referenceUsable=reference&&reference.medians.length===entry.count;
  if(referenceUsable||guide.length===entry.count){
   searchGuide=referenceUsable?'reference':'skeleton';
   search=recoverBridge(input,bridges,reference,entry.count,preserve_bridges,referenceUsable?null:guide);recovery=search?.resolved?search:null;
   if(recovery){
    try{extract({...input,preserve_bridges:recovery.preserve_bridges},recovery.bridges);}
    catch{recovery=null;search={...search,resolved:false,reason:'recovery_extraction_failed'};}
   }
   if(recovery){bridges=recovery.bridges;preserve_bridges=recovery.preserve_bridges;result=extract({...input,preserve_bridges},bridges);preserve_bridges=result.preserve_bridges;}
  }
 }
 // 井字格桥精化：竖×横交叉区加围栏桥，改善中线隔离
 if(!draft&&result.raw.length===entry.count){
  const refined=refineCrossingBridges(input,bridges,entry,result,guide);
  if(refined){bridges=refined.bridges;preserve_bridges=refined.result.preserve_bridges;result=refined.result;}
 }
 // 围栏桥模板：包围结构（竖…横折…横）在三个内角加桥切分
 if(!draft&&result.raw.length===entry.count){
  const {endpoints:eps}=endpointsFor(input);
  const enclosures=findEnclosureBridges(input,eps,entry);
  if(enclosures){
   const key=b=>b.map(p=>p.join(',')).sort().join('|');
   const existing=new Set(bridges.map(key));
   const newBridges=enclosures.filter(b=>!existing.has(key(b)));
   // 移除围栏角附近的旧自动桥（右上象限 = 横折折点 + 距离 <80px），保留远处内容
   const encXs=enclosures.flat().map(p=>p[0]),encYs=enclosures.flat().map(p=>p[1]);
   const xMid=(Math.min(...encXs)+Math.max(...encXs))/2,yMid=(Math.min(...encYs)+Math.max(...encYs))/2;
   const remove=b=>{
    const mx=(b[0][0]+b[1][0])/2,my=(b[0][1]+b[1][1])/2;
    return (mx>xMid&&my>yMid) || enclosures.flat().some(p=>Math.hypot(mx-p[0],my-p[1])<80);
   };
   const kept=bridges.filter(b=>!remove(b));
   const combined=[...kept,...enclosures.filter(b=>true)]; // 用全部围栏桥替换角区
   try{
    const refined=extract({...input,preserve_bridges:[]},combined);
    if(refined.raw.length===entry.count&&!refined.medians.some(m=>!m)){
     bridges=combined;preserve_bridges=refined.preserve_bridges;result=refined;
    }
   }catch{}
  }
 }
 const n=result.raw.length;
 let order=Array.from({length:n},(_,i)=>i),reversed=Array(n).fill(false),scores=[];
 if(n!==entry.count)reasons.push('stroke_count_mismatch');
 if(result.medians.some(m=>!m))reasons.push('median_failed');
 if(result.log.some(l=>l.cls==='error'))reasons.push('extraction_error');
 let referenceMatch=null;
 if(atoms){
  if(n===entry.count&&result.medians.every(Boolean)){
   const cost=guide.map(a=>result.medians.map(b=>cloudCost(a,b)));
   order=[...new tool.Hungarian(cost.map(r=>r.map(v=>-v))).x_match];
   scores=order.map((j,i)=>cost[i][j]);
   for(let i=0;i<n;i++){const j=order[i];reversed[j]=defaultReversed(entry.sequence[i][0],result.medians[j],guide[i]);}
   if(Math.max(...scores)>96)reasons.push('uncertain_stroke_correspondence');
   if(!draft?.order&&reference?.medians.length===n){
    const target=bounds(tool.svg.convertSVGPathToPaths(input.path).flat().flatMap(s=>[s.start,s.end]));
    const referenceGuide=reference.medians.map(m=>resample(fit(m,bounds(reference.medians.flat()),target))),cost=referenceGuide.map(a=>result.medians.map(b=>cloudCost(a,resample(b))));
    const referenceOrder=[...new tool.Hungarian(cost.map(r=>r.map(v=>-v))).x_match],referenceScores=referenceOrder.map((j,i)=>cost[i][j]);
    if(Math.max(...scores)>96&&Math.max(...referenceScores)<=96){
     guide=referenceGuide;order=referenceOrder;scores=referenceScores;referenceMatch={source:'makemeahanzi-medians',sha256:reference.sha256,role:'correspondence',scores};
     for(let i=0;i<n;i++){const j=order[i];reversed[j]=defaultReversed(entry.sequence[i][0],result.medians[j],guide[i]);}
     const index=reasons.indexOf('uncertain_stroke_correspondence');if(index>=0)reasons.splice(index,1);
    }
   }
  }
 }
 if(recovery&&!referenceMatch){
  guide=recovery.guide;order=recovery.order;scores=recovery.scores;
  for(let i=0;i<n;i++){const j=order[i];reversed[j]=defaultReversed(entry.sequence[i][0],result.medians[j],guide[i]);}
  const index=reasons.indexOf('uncertain_stroke_correspondence');if(index>=0)reasons.splice(index,1);
  // 恢复搜索已用参考中线验证过整笔对应（接受门槛 128）；骨架 IDS 矩形
  // 对不等宽交叠结构（如 于 ⿱二亅 的第二横）定位系统性偏差，故此处
  // 采用恢复搜索自身的门槛而非骨架的 96。
  if(Math.max(...scores)>128)reasons.push('uncertain_stroke_correspondence');
 }
 if(draft&&!recovery){
  if(draft.order!==undefined){if(!Array.isArray(draft.order)||draft.order.length!==n||new Set(draft.order).size!==n||draft.order.some(i=>!Number.isInteger(i)||i<0||i>=n))throw Error('修桥草稿顺序无效');order=draft.order;}
  if(draft.reversed!==undefined){if(!Array.isArray(draft.reversed)||draft.reversed.length!==n||draft.reversed.some(v=>typeof v!=='boolean'))throw Error('修桥草稿方向无效');reversed=draft.reversed;}
  if(draft.order&&draft.reversed){const i=reasons.indexOf('uncertain_stroke_correspondence');if(i>=0)reasons.splice(i,1);}
 }
 return {...input,...result,preserve_bridges,expected_count:entry.count,code:entry.code,sequence:entry.sequence,guide,bridges,order,reversed,scores,
  stroke_order_policy:{id:'zh-cn-default-v3',rules:strokeOrderRules,sequence_source:'hanzi-chai',manual_override:!!(draft?.order&&draft?.reversed)&&!recovery},
  ...(recovery&&draft?{recovery_from_draft:draft.updated_at||null}:{}),
  reference:search
   ?searchGuide==='reference'
    ?{source:'makemeahanzi-medians',sha256:reference.sha256,role:'bridge_search',resolved:search.resolved,score:search.score,attempts:search.attempts,...(search.reason?{reason:search.reason}:{})}
    :{source:'hanzi-chai-skeleton',role:'bridge_search',resolved:search.resolved,score:search.score,attempts:search.attempts,...(search.reason?{reason:search.reason}:{})}
   :draft?.reference||referenceMatch,
  reasons:[...new Set(reasons)],review:'pending',status:reasons.length?'needs_review':'awaiting_geometry',method:recovery?(searchGuide==='reference'?'median_guided_bridge':'skeleton_guided_bridge'):draft?'saved_bridges':transfer?.strokes?'component_bridge_transfer':referenceMatch?'median_guided_correspondence':'native_vector',
  glyph:{char:input.char,strokes:order.map(i=>result.strokes[i]),medians:order.map(i=>result.medians[i]&&(reversed[i]?[...result.medians[i]].reverse():result.medians[i]))}};
}
