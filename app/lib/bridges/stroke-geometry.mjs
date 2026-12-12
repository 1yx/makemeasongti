// 逐笔几何复核：按笔名检查中线自身的形状，并核对左右重复部件各占自己的笔序槽位。
// 只读、可定位：每条命中给出一基笔号、规则名和度量值。参考楷体与目标宋体的合法差异不在这里判定。
import {bounds,resample,fit,distance} from './shared.mjs';
import {strokeShapeFlags} from './stroke-shape.mjs';
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';

// 横折下行后允许向左回勾的宽度；宋体收笔的回勾约 20–40。文津的 马 字族横折整段竖笔向左斜 61–69（驭 驹 驳 驼 骗 驮 码 蚂 冯 妈 犸 吗 玛 等 19 个已验收字），
// 丑 马 衄 互 也在 73–80；已验收产物里 93 以上的才有 冱 缘 迓 喝 峥 哩 獯 埋 匣 贯 曳 更 争 筻 龟 肃，上限放到 80。
export const FOLD_TAIL_LIMIT=80;

// 主体段（不短于最长段四分之一）的横纵行程之比上限。宋体短横可斜到接近 45°，竖的主体一般不超过 45°；
// 横折、竖撇等折笔的中线并进相邻笔画后会明显超过这个比例。
export const SLOPE_LIMIT={横:1,竖:2,竖钩:2};

// 折笔的拐点：横折取「离起点的横向距离 + 离终点的纵向距离」最大的点，竖折对调两轴。
const turnIndex=(points,feature)=>{
 const [h,v]=feature==='竖折'?[1,0]:[0,1];
 let best=0;
 for(let k=1;k<points.length-1;k++){
  const score=Math.abs(points[k][h]-points[0][h])+Math.abs(points[k][v]-points.at(-1)[v]);
  if(score>Math.abs(points[best][h]-points[0][h])+Math.abs(points[best][v]-points.at(-1)[v]))best=k;
 }
 return best;
};
const ratio=(a,b,axis)=>Math.abs(b[1-axis]-a[1-axis])/Math.max(1,Math.abs(b[axis]-a[axis]));
const seg=(a,b)=>({len:Math.hypot(b[0]-a[0],b[1]-a[1]),cross:Math.abs(feature=>0)});
// 起笔衬线区域：宋体竖、横的入笔是一段约 60 单位的斜切，累计不超过此长度时不参与主体判定。
export const ENTRY_LIMIT=70;
// 主体段：起笔区域之后、长度不短于最长段四分之一的线段。收笔的短段也不参与判定。
const bodySegments=(points,until=points.length-1)=>{
 const all=[];
 for(let k=0;k<until;k++)all.push({k,len:Math.hypot(points[k+1][0]-points[k][0],points[k+1][1]-points[k][1]),dx:points[k+1][0]-points[k][0],dy:points[k+1][1]-points[k][1]});
 const longest=Math.max(...all.map(s=>s.len),1);
 let start=0,cumulative=0;
 while(start<all.length&&cumulative+all[start].len<=ENTRY_LIMIT){cumulative+=all[start].len;start++;}
 return all.slice(start).filter(s=>s.len>=longest/4);
};
// 竖钩的钩从最低点开始，主体只取到最低点。
const lowest=points=>points.reduce((best,p,k)=>p[1]<points[best][1]?k:best,0);
// 笔名的形状规则：横、竖、竖钩的主体段横纵行程之比（与复核的「横画倾斜」「竖画倾斜」同一个尺度）。没有规则的笔名返回 0。
export function slopeRatio(line,feature){
 if(!line||line.length<3||!(feature in SLOPE_LIMIT))return 0;
 const until=feature==='竖钩'?lowest(line):line.length-1;
 const cross=feature==='横'?'dy':'dx',along=feature==='横'?'dx':'dy';
 const worst=bodySegments(line,until).map(s=>({s,r:Math.abs(s[cross])/Math.max(1,Math.abs(s[along]))})).sort((a,b)=>b.r-a.r)[0];
 return worst?worst.r:0;
}
// 这一笔的中线与笔名不符（横画成了竖、竖画成了横）
export function nameShapeMismatch(feature,line){return slopeRatio(line,feature)>SLOPE_LIMIT[feature];}
const meanDistance=(line,points)=>{
 const a=resample(line),b=resample(fit(points,bounds(points),bounds(line)));
 return a.length===b.length?a.reduce((sum,p,k)=>sum+distance(p,b[k]),0)/a.length:Infinity;
};

export function medianShapeChecks(glyph,sequence){
 const hits=[];
 for(const [i,[feature]] of sequence.entries()){
  const m=glyph.medians?.[i];
  if(!m||m.length<3)continue;
  if(feature==='横'||feature==='竖'||feature==='竖钩'){
   const r=slopeRatio(m,feature);
   if(r>SLOPE_LIMIT[feature])hits.push({stroke:i+1,rule:feature==='横'?'横画倾斜':'竖画倾斜',detail:`主体段横向与纵向行程之比 ${r.toFixed(2)}`});
  }else if(feature==='横折'||feature==='竖折'){
   const turn=turnIndex(m,feature),axis=feature==='竖折'?1:0,sign=feature==='竖折'?-1:1;
   let back=0;
   for(let k=turn+1;k<m.length;k++)back=Math.max(back,sign*(m[turn][axis]-m[k][axis]));
   if(back>FOLD_TAIL_LIMIT)hits.push({stroke:i+1,rule:'折笔尾部反向',detail:`拐点后反向行程 ${Math.round(back)}`});
  }
  // 读字脚本 read.mjs 的名形强判据（stroke-shape.mjs）进验收的逐笔检查：折笔没有转折、钩笔没有钩、点呈横向，横、竖、撇的中线拐了 70° 以上的弯
  // （并进了别笔的 L／T 形墨），横、竖、撇、捺的走向与笔名相反。人工确认过的字里，结构小类剩下的问题全是这一类（即 1 横折只剩竖、
  // 办 2 撇带着横、中 3 横带着竖），原先只有离线读字能看见，自动验收照样放行（2026-12-13 抽审发现）。
  // 按人工确认过的字核过，留四条：折笔没有转折（撇点在巛 里本来就浅，不查）、钩笔没有钩（竖钩的钩常常只有十来个单位，用户的标准 穆 11 就是一条竖到脚，不查）、
  // 横、竖的走向与笔名相反（撇、捺短的本来就平，不查）、横、竖、撇拐了 70° 以上的弯（并进了别笔的 L／T 形墨；提的入笔尾巴与瓣、捺脚、平撇的起笔头都自带弯，不查）。
  // 点呈横向只有 4 笔且勇 2 是用户看过的，不进
  for(const flag of strokeShapeFlags(feature,m)){
   const rule=flag.replace(/（.*$/,'');
   if(rule==='直笔带折'&&!['横','竖','撇'].includes(feature))continue;
   if(rule==='名形矛盾'&&!['横','竖'].includes(feature))continue;
   if(rule==='折笔无转折'&&feature==='撇点')continue;
   if(rule==='钩缺失'&&feature==='竖钩')continue;
   if(rule==='点呈横向'||rule==='无中线')continue;
   const detail=flag.includes('（')?flag.slice(flag.indexOf('（')+1,-1):({折笔无转折:'折笔的中线没有 50° 以上的转折',钩缺失:'钩笔的末端没有钩',点呈横向:'点的中线是横向的，像并进了横段'}[rule]??'');
   hits.push({stroke:i+1,rule,detail});
  }
 }
 return hits;
}

// 骨架路径是数组：[「字[槽位]」, 子部件, …]。左右槽位去掉槽位后逐项相同，才算重复部件。
export function repeatedOperandAtoms(atoms){
 const first=atoms?.[0]?.path;
 if(!Array.isArray(first))return null;
 const root=String(first[0]).replace(/\[\d\]$/,'');
 const inSlot=slot=>atoms.flatMap((a,i)=>Array.isArray(a.path)&&String(a.path[0])===`${root}[${slot}]`?[i]:[]);
 const slots=[inSlot(0),inSlot(1)];
 if(!slots[0].length||!slots[1].length||slots[0].length!==slots[1].length)return null;
 const suffix=i=>atoms[i].path.slice(1).join(',');
 if(!slots[0].every((a,k)=>suffix(a)===suffix(slots[1][k])&&atoms[a].feature===atoms[slots[1][k]].feature))return null;
 return slots;
}
// 重复部件两处同名笔画按各自中线包围盒对齐后的平均距离上限。
export const REPEAT_SHAPE_LIMIT=100;

// 左右两个操作数相同时，按笔名逐笔配对；右侧笔画按包围盒对齐到左侧后比较形状。
// 任一侧缺中线或点数不同则只记录，不做形状判定。
export function repeatComponentChecks(glyph,sequence,atoms,slots=repeatedOperandAtoms(atoms)){
 const hits=[];
 if(!slots)return hits;
 const medians=slots.map(s=>s.flatMap(i=>glyph.medians?.[i]??[]));
 if(medians.some(m=>!m.length))return hits;
 const left=bounds(medians[0]),right=bounds(medians[1]);
 // 左部部件的捺在宋体里写作点，骨架虽标为捺，两处形状本就不同，不比较。
 slots[0].forEach((a,k)=>{
  const b=slots[1][k],p=glyph.medians?.[a],q=glyph.medians?.[b];
  if(atoms[a].feature==="捺")return;
  if(!p||!q||p.length<2||q.length<2)return;
  const u=resample(p),v=resample(fit(q,right,left));
  if(u.length!==v.length){hits.push({stroke:b+1,rule:'重复部件形状不一致',detail:`与第 ${a+1} 笔点数不同`});return;}
  const mean=u.reduce((sum,point,j)=>sum+distance(point,v[j]),0)/u.length;
  if(mean>REPEAT_SHAPE_LIMIT){
   const own=[a,b].map(i=>({i,d:meanDistance(glyph.medians[i],atoms[i].points)})).sort((x,y)=>y.d-x.d)[0];
   hits.push({stroke:own.i+1,rule:'重复部件形状不一致',detail:`左右${atoms[a].feature}对齐后平均距离 ${Math.round(mean)}，第 ${own.i+1} 笔偏离骨架更多`});
  }
 });
 return hits;
}

export function strokeGeometryReview(glyph,sequence,{atoms=null}={}){
 if(!glyph?.medians||!Array.isArray(sequence))return {hits:[],missing:[]};
 const hits=medianShapeChecks(glyph,sequence);
 if(!atoms?.length)return {hits,missing:['skeleton']};
 const slots=repeatedOperandAtoms(atoms);
 if(!slots)return {hits,missing:[]};
 return {hits:[...hits,...repeatComponentChecks(glyph,sequence,atoms,slots)],missing:[]};
}

// 对应时的名形矛盾罚分：横的槽位拿到竖向的中线、竖／竖钩的槽位拿到横向的中线，匈牙利分配应避开。
// 只看足够长的纯直笔（横、竖、竖钩），整体行程比横 >1、竖 >2 即矛盾（与 SLOPE_LIMIT 同口径）。
export function orientationPenalty(feature, median) {
  if (!['横', '竖', '竖钩'].includes(feature) || !median || median.length < 2) return 0;
  const [x0, y0, x1, y1] = bounds(median), dx = x1 - x0, dy = y1 - y0;
  if (Math.hypot(dx, dy) < 60) return 0;
  const ratio = feature === '横' ? dy / Math.max(1, dx) : dx / Math.max(1, dy);
  return ratio > SLOPE_LIMIT[feature] ? 400 : 0;
}

// 中线覆盖不足（OpenSpec detect-undercovered-stroke-medians）。逐笔量三个数：
//   L 中线折线长；R 区域长边（产物轮廓各段起止控制点包围盒的长边）；Rref 同尺度参考笔长（参考中线按整字中线包围盒缩放到本字后本笔的折线长）。
// 自然短笔（小口小日的竖、短横、点）中线铺满自己那块小区域，L/R 接近 1；缺段则是区域大而中线只是一段，或区域本身只剩参考笔的一角。
export const COVER_RATIO=0.3, COVER_ABSOLUTE=40;
const polylineLength=m=>m.slice(1).reduce((s,p,i)=>s+distance(p,m[i]),0);
const boxSide=b=>Math.max(b[2]-b[0],b[3]-b[1]);
function regionSide(path){
 try{const pts=tool.svg.convertSVGPathToPaths(path).flat().flatMap(s=>[s.start,...(s.control?[s.control]:[]),s.end]);return boxSide(bounds(pts));}
 catch{return null;}
}
export function strokeCoverage(glyph,sequence,reference){
 const medians=glyph?.medians,strokes=glyph?.strokes;
 if(!Array.isArray(medians)||!medians.length||!Array.isArray(strokes)||!medians.every(m=>Array.isArray(m)&&m.length>=2))return null;
 const hasRef=Array.isArray(reference)&&reference.length===medians.length&&reference.every(m=>Array.isArray(m)&&m.length>=2);
 const from=hasRef?bounds(reference.flat()):null,to=hasRef?bounds(medians.flat()):null;
 return medians.map((m,i)=>({stroke:i+1,feature:sequence?.[i]?.[0]??null,length:polylineLength(m),region:strokes[i]?regionSide(strokes[i]):null,reference:hasRef?polylineLength(fit(reference[i],from,to)):null}));
}
// 命中分三档：high——L 不到 R 的三成，或区域与中线都不足 40 单位且 R 不到 Rref 的三成（阻断）；
// medium——区域不到参考笔的三成且中线不足参考笔的三分之一（天然小部件也会命中，只作可疑）；insufficient——区域只剩小块而没有参考可比。
export function undercoveredMedianChecks(glyph,sequence,reference){
 const rows=strokeCoverage(glyph,sequence,reference);
 if(!rows)return [];
 const hits=[],pct=(a,b)=>Math.round(a/b*100);
 for(const {stroke,feature,length:L,region:R,reference:Rref} of rows){
  if(!(R>0))continue;
  if(L<COVER_RATIO*R){hits.push({stroke,feature,rule:'中线覆盖不足',confidence:'high',basis:'区域长边',detail:`中线长 ${Math.round(L)} 仅为区域长边 ${Math.round(R)} 的 ${pct(L,R)}%${Rref?`，参考笔长 ${Math.round(Rref)}`:''}`});continue;}
  if(Rref){
   if(L<COVER_ABSOLUTE&&R<COVER_ABSOLUTE&&R<COVER_RATIO*Rref){hits.push({stroke,feature,rule:'中线覆盖不足',confidence:'high',basis:'参考笔长',detail:`区域长边 ${Math.round(R)} 仅为参考笔长 ${Math.round(Rref)} 的 ${pct(R,Rref)}%，中线长 ${Math.round(L)}：区域只剩参考笔的一角`});continue;}
   if(L*3<Rref&&R<COVER_RATIO*Rref)hits.push({stroke,feature,rule:'中线覆盖不足',confidence:'medium',basis:'参考笔长',detail:`区域长边 ${Math.round(R)} 为参考笔长 ${Math.round(Rref)} 的 ${pct(R,Rref)}%，中线长 ${Math.round(L)}`});
  }else if(L<COVER_ABSOLUTE&&R<COVER_ABSOLUTE)hits.push({stroke,feature,rule:'中线覆盖不足',confidence:'insufficient',basis:'缺参考',detail:`区域只剩 ${Math.round(R)} 的小块、中线长 ${Math.round(L)}，没有参考中线可比`});
 }
 return hits;
}

// 折笔名槽位拿到没有折转的中线（质 的横折槽位分到直竖、摊 的横撇槽位分到捺）时的名形矛盾罚分，进对应的代价矩阵（OpenSpec repair-stroke-slot-correspondence）。
// 折转用弦角法：48 采样、跨 4 点的弦夹角 ≥50° 且转折两侧各 ≥40 单位；钩笔的转折在末尾、短臂的横折测不出，所以只罚「折笔名无折转」这一向，
// 直笔名拿到有折转的中线不罚（已验收产物里 竖、撇 有 25% 能测出折转，多是衬线与并进来的小段）。
export const FOLD_PENALTY=80;
export const foldNamed=feature=>/折|弯|撇点/.test(feature)&&feature!=='竖撇';
export function foldTurn(median){
 if(!median||median.length<3)return false;
 const pts=resample(median,48),w=4;
 if(pts.length<2*w+3)return false;
 const chordAngle=(a,b)=>{const la=Math.hypot(...a),lb=Math.hypot(...b);return la<8||lb<8?0:Math.acos(Math.max(-1,Math.min(1,(a[0]*b[0]+a[1]*b[1])/(la*lb))));};
 const len=p=>p.slice(1).reduce((s,q,j)=>s+Math.hypot(q[0]-p[j][0],q[1]-p[j][1]),0);
 for(let i=w;i<pts.length-w;i++){
  const angle=chordAngle([pts[i][0]-pts[i-w][0],pts[i][1]-pts[i-w][1]],[pts[i+w][0]-pts[i][0],pts[i+w][1]-pts[i][1]]);
  if(angle>=50*Math.PI/180&&Math.min(len(pts.slice(0,i+1)),len(pts.slice(i)))>=40)return true;
 }
 return false;
}
export function foldPenalty(feature,median){
 return foldNamed(feature)&&!foldTurn(median)?FOLD_PENALTY:0;
}
