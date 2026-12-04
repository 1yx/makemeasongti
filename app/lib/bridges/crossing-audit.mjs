// 交叉四臂审计（OpenSpec recover-crossings-in-compound-glyphs）：按笔名引导线找出两笔相交处，沿两笔各自主轴放四臂探测点，
// 重切后按笔号核对：交叉中心为两笔共有（双主人），各臂只归自己那一笔（单主人）。只读、可定位，供触发恢复与采纳判定使用。
import {distance, resample} from './shared.mjs';
import {containsPoint} from './crossing-bands.mjs';

export const ARM_OFFSET=70;
// 两条折线的交点（取最近的一对）。
function crossing(a,b){
 let best=null;
 for(let i=1;i<a.length;i++)for(let j=1;j<b.length;j++){
  const p=a[i-1],q=a[i],r=b[j-1],s=b[j];
  const d1=[q[0]-p[0],q[1]-p[1]],d2=[s[0]-r[0],s[1]-r[1]],den=d1[0]*d2[1]-d1[1]*d2[0];
  if(Math.abs(den)<1e-9)continue;
  const t=((r[0]-p[0])*d2[1]-(r[1]-p[1])*d2[0])/den,u=((r[0]-p[0])*d1[1]-(r[1]-p[1])*d1[0])/den;
  if(t<0||t>1||u<0||u>1)continue;
  const at=[p[0]+t*d1[0],p[1]+t*d1[1]];
  if(!best||t<best.t)best={t,u,at,d1,d2,i,j};
 }
 return best;
}
const unit=d=>{const L=Math.hypot(d[0],d[1])||1;return [d[0]/L,d[1]/L];};
// guides：按槽位给出的引导中线（骨架或参考，已缩放到本字）；strokes：按槽位的最终笔画轮廓。
// 返回每处交叉 {strokes:[a,b], center, arms:{[slot]:[两个点]}, owners:{center:[槽位], arms:{[槽位]:[[槽位…],[槽位…]]}}, ok, problems[]}。
export function crossingAudits(guides,strokes,{arm=ARM_OFFSET,includeSkipped=false}={}){
 if(!Array.isArray(guides)||!Array.isArray(strokes)||guides.length!==strokes.length)return [];
 const lines=guides.map(g=>Array.isArray(g)&&g.length>=2?resample(g):null);
 const owners=(pt)=>strokes.flatMap((s,slot)=>s&&containsPoint(s,pt)?[slot]:[]);
 const out=[];
 for(let a=0;a<lines.length;a++)for(let b=a+1;b<lines.length;b++){
  if(!lines[a]||!lines[b])continue;
  const x=crossing(lines[a],lines[b]);
  if(!x)continue;
  const arms={[a]:[0,1].map(s=>[x.at[0]+(s?1:-1)*arm*unit(x.d1)[0],x.at[1]+(s?1:-1)*arm*unit(x.d1)[1]]),[b]:[0,1].map(s=>[x.at[0]+(s?1:-1)*arm*unit(x.d2)[0],x.at[1]+(s?1:-1)*arm*unit(x.d2)[1]])};
  const center=owners(x.at),armOwners={[a]:arms[a].map(owners),[b]:arms[b].map(owners)};
  // 四臂都得在墨里，否则这处交叉不可判（引导线偏差或端点附近）。
  if([center,...armOwners[a],...armOwners[b]].some(o=>!o.length)){if(includeSkipped)out.push({strokes:[a,b],center:x.at,arms,owners:{center,arms:armOwners},ok:false,skipped:true,problems:['探测点不在墨里：中心 '+center.join(',')+' 臂 '+JSON.stringify(armOwners)]});continue;}
  const problems=[];
  if(!(center.length===2&&center.includes(a)&&center.includes(b)))problems.push(`中心 ${center.map(s=>s+1).join('、')} 不为两笔共有`);
  for(const [slot,pair] of [[a,armOwners[a]],[b,armOwners[b]]])pair.forEach((o,k)=>{if(!(o.includes(slot)&&o.length===1))problems.push(`第 ${slot+1} 笔第 ${k+1} 臂归 ${o.map(s=>s+1).join('、')||'无'}`);});
  out.push({strokes:[a,b],center:x.at,arms,owners:{center,arms:armOwners},ok:!problems.length,problems});
 }
 return out;
}
// 两笔引导线相交的槽位对（供恢复模式枚举交叉带时参考）。
export function crossingPairs(guides){
 const lines=guides.map(g=>Array.isArray(g)&&g.length>=2?resample(g):null),pairs=[];
 for(let a=0;a<lines.length;a++)for(let b=a+1;b<lines.length;b++)if(lines[a]&&lines[b]&&crossing(lines[a],lines[b]))pairs.push([a,b]);
 return pairs;
}
