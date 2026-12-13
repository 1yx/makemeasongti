// 笔画中线的名形与方向语义检查（读字脚本 read.mjs 的名形检查抽成共用函数；OpenSpec keep-native-cuts-and-stroke-direction）。
// 两类检查都只看有向中线自身（起笔在前），参考中线只作别处的弱提示：
//   名形  笔名要求的走向（横 h／竖 v／撇捺 d）与中线起止向量是否矛盾；折笔有没有转折、直笔有没有多出转折、钩笔有没有钩、点是否呈横向。
//   方向  方向语义明确的笔名（点、撇、捺、横、竖、提，及以它们起笔的折笔）与有向中线的主方向相反即报；中线不足两点或太短判不出主方向时不报。
// 生成侧守卫（generate.mjs）拿名形旗标数当逐笔违例分的一项；验收侧把方向命中并入逐笔检查，不新增阻断原因码。
import {resample} from './shared.mjs';

export const STRAIGHT={'横':'h','竖':'v','撇':'d','捺':'d','平撇':'d','竖撇':'d','提':'d','横钩':'h','竖钩':'v'};
export const HOOK=/钩$/;
export const TURN=/折|弯|撇点/;
export const turnNamed=f=>TURN.test(f)&&!/竖撇/.test(f);
export const straightNamed=f=>f in STRAIGHT&&!turnNamed(f);
export const polylineLength=m=>m.slice(1).reduce((s,p,i)=>s+Math.hypot(p[0]-m[i][0],p[1]-m[i][1]),0);
const deg=r=>r*180/Math.PI;

// 中线走向分类：按起止向量；折笔另算转折。
export function shapeClass(m){
 const dx=Math.abs(m.at(-1)[0]-m[0][0]),dy=Math.abs(m.at(-1)[1]-m[0][1]);
 if(Math.max(dx,dy)<60)return '?';
 if(dx>=2.5*dy)return 'h';
 if(dy>=2.5*dx)return 'v';
 return 'd';
}

// 转折分析：中线重采样 48 点，在每点用前后各 4 点的弦夹角找最大转折（角度与两侧沿线长度）；另取不经过该点、前后各 4 点的
// 最小二乘方向的夹角，两种量法取大者——拐角落在两个采样点之间、或经过拐角处走得圆顺时，过点弦夹角会少掉十几度（腺 默认路径里并成一块的
// 撇加捺：切角的中线量出 71°、经过拐角的量出 70°，旗标一有一无），而端部的钩只有过点弦量得到；
// 另算末端钩（最后 6 点相对之前一段的偏转）和相对首尾弦的最大偏离（直笔是否被并成 L／T 形）。
// 一段点的最小二乘方向（主轴），沿首尾连线的方向定正负。
const fitDirection=points=>{
 const n=points.length,mu=points.reduce((s,p)=>[s[0]+p[0]/n,s[1]+p[1]/n],[0,0]);
 let xx=0,xy=0,yy=0;
 for(const p of points){const d=[p[0]-mu[0],p[1]-mu[1]];xx+=d[0]*d[0];xy+=d[0]*d[1];yy+=d[1]*d[1];}
 const phi=0.5*Math.atan2(2*xy,xx-yy),d=[Math.cos(phi),Math.sin(phi)],chord=[points.at(-1)[0]-points[0][0],points.at(-1)[1]-points[0][1]];
 return d[0]*chord[0]+d[1]*chord[1]>=0?d:[-d[0],-d[1]];
};
export function turns(median){
 const pts=resample(median,48),w=4;
 // 零长度的中线重采样后只剩一个点（各点重合），按无转折处理
 if(pts.length<17)return {angle:0,before:0,after:0,hook:false,deviation:0};
 const chordAngle=(a,b)=>{const la=Math.hypot(...a),lb=Math.hypot(...b);return la<8||lb<8?0:deg(Math.acos(Math.max(-1,Math.min(1,(a[0]*b[0]+a[1]*b[1])/(la*lb)))));};
 let best={angle:0,before:0,after:0};
 for(let i=w;i<pts.length-w;i++){
  let angle=chordAngle([pts[i][0]-pts[i-w][0],pts[i][1]-pts[i-w][1]],[pts[i+w][0]-pts[i][0],pts[i+w][1]-pts[i][1]]);
  const a=fitDirection(pts.slice(i-w,i)),b=fitDirection(pts.slice(i+1,i+w+1)),spanA=polylineLength(pts.slice(i-w,i+1)),spanB=polylineLength(pts.slice(i,i+w+1));
  if(spanA>=8&&spanB>=8)angle=Math.max(angle,deg(Math.acos(Math.max(-1,Math.min(1,a[0]*b[0]+a[1]*b[1])))));
  if(angle>best.angle)best={angle,at:pts[i],before:polylineLength(pts.slice(0,i+1)),after:polylineLength(pts.slice(i))};
 }
 const last=pts.at(-1),hookAngle=chordAngle([pts.at(-7)[0]-pts.at(-17)[0],pts.at(-7)[1]-pts.at(-17)[1]],[last[0]-pts.at(-7)[0],last[1]-pts.at(-7)[1]]);
 const hook=hookAngle>=55&&polylineLength(pts.slice(-7))>=10;
 const [x0,y0]=pts[0],[x1,y1]=last,L=Math.hypot(x1-x0,y1-y0)||1;
 const deviation=Math.max(...pts.map(([x,y])=>Math.abs((x1-x0)*(y0-y)-(x0-x)*(y1-y0))/L))/polylineLength(pts);
 return {...best,hook,deviation};
}

// 名形旗标：一条有向中线按笔名该有而没有、不该有却有的形状。返回旗标列表（空即名形一致）。
export function strokeShapeFlags(f,m){
 if(!m||m.length<2)return ['无中线'];
 const flags=[];
 const cls=shapeClass(m),turn=turns(m);
 const bigTurn=turn.angle>=50&&Math.min(turn.before,turn.after)>=40;
 const merged=turn.angle>=70&&Math.min(turn.before,turn.after)>=70&&turn.deviation>=0.18;
 const shown=cls==='h'?'横':cls==='v'?'竖':cls==='d'?'斜':'短';
 if(f==='点'&&cls==='h')flags.push('点呈横向（像横段）');
 if(HOOK.test(f)){
  if(!turn.hook&&!bigTurn)flags.push('钩缺失');
 }else if(straightNamed(f)){
  const want=STRAIGHT[f];
  const slant=Math.abs(m.at(-1)[0]-m[0][0])/(Math.abs(m.at(-1)[1]-m[0][1])||1);
  const steep=Math.abs(m.at(-1)[1]-m[0][1])>Math.abs(m.at(-1)[0]-m[0][0]);
  const bad=want==='h'?cls!=='h'&&(cls!=='d'||steep)
   :want==='v'?cls==='h'||cls==='d'&&f!=='竖撇'&&slant>=0.6
   :cls==='h'&&f!=='提'&&f!=='平撇'&&Math.abs(m.at(-1)[1]-m[0][1])/(Math.abs(m.at(-1)[0]-m[0][0])||1)<0.2;
  if(bad)flags.push(`名形矛盾（${f}却呈${shown}向）`);
  // 竖略斜（偏离首尾弦不到 0.12）不算矛盾：读字脚本里这一档另作提示。
  if(want==='v'&&f==='竖'&&cls==='d'&&turn.deviation<0.12&&slant>=0.45)flags.pop();
  if(merged)flags.push(`直笔带折（${turn.angle.toFixed(0)}°）`);
 }else if(turnNamed(f)){
  if(!(bigTurn||turn.hook))flags.push('折笔无转折');
 }
 return flags;
}

// 方向语义：各笔名的规范行进方向（字形坐标，x 向右、y 向上），折笔取起笔那一段的方向。
const CANONICAL={'横':[1,0],'竖':[0,-1],'点':[0.45,-1],'撇':[-0.6,-1],'捺':[0.75,-1],'提':[0.6,1],
 '平撇':[-1,-0.2],'平捺':[1,-0.15],'平点':[1,-0.4],'竖撇':[-0.2,-1],'竖钩':[0,-1],'竖提':[0,-1],'横钩':[1,0]};
export const DIRECTION_LEADING='点撇捺横竖提';
// 方向检查里按折笔取起笔段的笔名：折、弯、撇点、横撇（竖撇是弧形的撇，不拆段）。
const foldLeading=f=>/折|弯|撇点|横撇/.test(f)&&f!=='竖撇';
// 明显转折：弦夹角 ≥50° 且两侧各 ≥40 单位；方向正反都要够明确（与规范方向的点积 ≤−0.7／≥0.7）才算「反」，
// 横折钩缺了横段、横撇缺了横段一类覆盖问题两侧都不明确，不在这里报。
export const CONTRA_DOT=-0.7, AGREE_DOT=0.7;
// 主方向至少要有这么长的行程才判；起笔衬线（宋体竖、横入笔约 60 单位的斜切）不参与，否则短竖会读成「向左」、撇读成「向右」。
export const DIRECTION_MIN_LENGTH=40, ENTRY_SKIP=70;
const unit=v=>{const l=Math.hypot(v[0],v[1])||1;return [v[0]/l,v[1]/l];};

// 等弧长重采样到 n 点（shared.resample 固定 24 点）。
export function resampleN(m,n){
 const cumulative=[0];
 for(let i=1;i<m.length;i++)cumulative.push(cumulative.at(-1)+Math.hypot(m[i][0]-m[i-1][0],m[i][1]-m[i-1][1]));
 if(!cumulative.at(-1))return Array.from({length:n},()=>[...m[0]]);
 return Array.from({length:n},(_,k)=>{
  const d=cumulative.at(-1)*k/(n-1);
  let j=1;
  while(j<cumulative.length-1&&cumulative[j]<d)j++;
  const span=cumulative[j]-cumulative[j-1],t=span?(d-cumulative[j-1])/span:0;
  return [m[j-1][0]+(m[j][0]-m[j-1][0])*t,m[j-1][1]+(m[j][1]-m[j-1][1])*t];
 });
}
// 一笔的主方向：直笔取跳过起笔衬线（宋体竖、横入笔约 60 单位的斜切）与收笔后的整体位移；折笔取衬线之后到第一个明显转折的起笔段。
// 中线不足两点、太短或行程太短判不出时返回 null。
export function mainDirection(m,fold=false){
 if(!m||m.length<2||m.some(p=>!Array.isArray(p)||!Number.isFinite(p[0])||!Number.isFinite(p[1])))return null;
 const total=polylineLength(m);
 if(total<DIRECTION_MIN_LENGTH+ENTRY_SKIP/2)return null;
 const pts=resampleN(m,48),step=total/47;
 const skip=Math.min(ENTRY_SKIP,total/6);
 const first=Math.min(46,Math.max(1,Math.round(skip/step)));
 let end=47-first;
 if(fold){
  const chordAngle=(a,b)=>{const la=Math.hypot(...a),lb=Math.hypot(...b);return la<8||lb<8?0:deg(Math.acos(Math.max(-1,Math.min(1,(a[0]*b[0]+a[1]*b[1])/(la*lb)))));};
  end=-1;
  for(let i=Math.max(first,6);i<42;i++){
   if(i*step<40||(47-i)*step<40)continue;
   if(chordAngle([pts[i][0]-pts[i-6][0],pts[i][1]-pts[i-6][1]],[pts[i+6][0]-pts[i][0],pts[i+6][1]-pts[i][1]])>=50){end=i;break;}
  }
  // 折笔名下没有明显转折：按「折笔无转折」的名形问题处理，这里不判方向。
  if(end<0)return null;
 }
 const d=[pts[end][0]-pts[first][0],pts[end][1]-pts[first][1]];
 return Math.hypot(d[0],d[1])<DIRECTION_MIN_LENGTH/2?null:unit(d);
}

// 方向与笔名相反的笔：主方向与规范方向的夹角超过 90°。带一基笔号与「某却向上／向左」的说明。
export function directionContradictions(sequence,medians){
 const hits=[];
 for(const [k,[f]] of sequence.entries()){
  if(!DIRECTION_LEADING.includes(f[0]))continue;
  const m=medians?.[k];
  const fold=foldLeading(f);
  const d=mainDirection(m,fold);
  if(!d)continue;
  const c=unit(CANONICAL[f]??CANONICAL[f[0]]);
  if(d[0]*c[0]+d[1]*c[1]>CONTRA_DOT)continue;
  // 只有倒过来与笔名一致才算方向反；横折钩缺了横段、近竖直的捺一类是覆盖或名形问题，不在这里报。
  const back=mainDirection(m&&[...m].reverse(),fold);
  if(!back||back[0]*c[0]+back[1]*c[1]<AGREE_DOT)continue;
  const way=Math.abs(d[0])>=Math.abs(d[1])?(d[0]>0?'向右':'向左'):(d[1]>0?'向上':'向下');
  hits.push({stroke:k+1,feature:f,rule:'方向与笔名相反',detail:`${f}却${way}`,direction:d});
 }
 return hits;
}
