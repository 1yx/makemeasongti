// Calibrated on the November B review cohort. These are automatic review
// signals; a human can still approve an intentional regional/style variation.
import {bounds,fit,resample,distance} from './shared.mjs';

export function strokeReview(glyph,sequence,reference,skeletonGuide,uncovered){
 const lines=glyph.medians;
 if(lines.length!==sequence.length||!lines.every(m=>m?.length>=2))return null;
 const source=reference?.length===lines.length?reference:skeletonGuide;
 if(source?.length!==lines.length||!source.every(m=>m?.length>=2))return null;
 const from=bounds(source.flat()),to=bounds(lines.flat());
 const suspect=[];
 let consistent=true;
 for(let i=0;i<lines.length;i++){
  const a=resample(lines[i]),b=resample(fit(source[i],from,to));
  if(a.length!==b.length||a.length<2){suspect.push(i+1);consistent=false;continue;}
  const length=p=>p.slice(1).reduce((sum,q,j)=>sum+distance(p[j],q),0);
  const la=length(a),lb=length(b),ratio=Math.max(la/lb,lb/la);
  const delta=p=>p.at(-1).map((n,j)=>n-p[0][j]);
  const u=delta(a),v=delta(b);
  const cosine=(u[0]*v[0]+u[1]*v[1])/(Math.hypot(...u)*Math.hypot(...v)||1);
  const center=p=>[0,1].map(d=>p.reduce((sum,q)=>sum+q[d],0)/p.length);
  const ca=center(a),cb=center(b);
  const shape=a.reduce((sum,q,k)=>sum+Math.hypot(q[0]-ca[0]-b[k][0]+cb[0],q[1]-ca[1]-b[k][1]+cb[1]),0)/a.length;
  const [x0,y0,x1,y1]=bounds(a);
  const spread=sequence[i][0]==='横'?y1-y0:sequence[i][0]==='竖'?x1-x0:0;
  if(cosine<.5||ratio>3||spread>160||shape>120&&distance(ca,cb)>200)suspect.push(i+1);
  if(cosine<Math.cos(Math.PI/6)||ratio>2||spread>40||shape>100)consistent=false;
 }
 // A conservative allowance for serifs when *every* stroke agrees closely
 // with the reference. Both limits use the fixed 80-unit playback overlay.
 // 中线按轮廓量（OpenSpec recompute-medians-from-outline）后不进起笔头、撇折不到笔尖，覆盖带（已顺延 50）外的衬线像素让基线抬高：
 // 118 字抽样里旧中线 >8000 占 4%、新中线 >10000 占 5%（>8000 占 19%），不一致时的阈值按同一误报率从 8000 提到 10000。
 const limit=consistent?12500:10000;
 return {uncovered,limit,suspect_strokes:suspect,requires_review:suspect.length>0||uncovered>limit};
}
