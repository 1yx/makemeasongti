// Calibrated on the November B review cohort. These are automatic review
// signals; a human can still approve an intentional regional/style variation.
// 播放覆盖面积（median_uncovered_px，阈值 12500／10000）不再在这里判（OpenSpec median-bridge-witness）：并集覆盖对「哪笔拥有哪块墨」
// 不敏感，桥错的见证改为逐笔的区域鼓包（候选 stroke_witness，judgeAcceptance 消费）；这里只按参考形状给可疑笔。
import {bounds,fit,resample,distance} from './shared.mjs';

import {contours,tool} from './svg.mjs';

// A nominal horizontal may be written as a rising, tapering stroke. Verify
// this on the finished ink alone, without the splitter's five-axis labels.
function risingBody(path, line) {
  if (typeof path !== 'string' || /[^MLQZ0-9.\s+-]/.test(path)) return false;
  const [x0,y0]=line[0], [x1,y1]=line.at(-1);
  const dx=x1-x0, dy=y1-y0, length=Math.hypot(dx,dy);
  if (!(dx>dy && dy>0)) return false;
  // Require forward travel with little lateral deflection, including the ends.
  if (line.some(([x,y],i) => (i && (x<line[i-1][0] || y<line[i-1][1])) ||
      Math.abs((x-x0)*dy-(y-y0)*dx) > 0.05*length*length)) return false;
  if (!path.startsWith("M") || !path.includes("L") && !path.includes("Q")) return false;
  const rings=contours(path);
  if (rings.length!==1) return false;
  const poly=tool.svg.getPolygonApproximation(rings[0],2);
  // At fixed x the central samples must be a single narrowing band, with the
  // median inside its central 40%. Exclude the serif and terminal cap.
  let first, previous;
  const trim=Math.floor(line.length/5);
  for (const [x,y] of line.slice(trim,-trim)) {
    const hits=[];
    for (let i=0;i<poly.length;i++) {
      const [a,b]=poly.at(i-1), [c,d]=poly[i];
      if ((a>x)!==(c>x)) hits.push(b+(x-a)*(d-b)/(c-a));
    }
    if (hits.length!==2) return false;
    const width=Math.abs(hits[0]-hits[1]);
    if (!(width>0 && Math.abs(y-(hits[0]+hits[1])/2)<=0.2*width)) return false;
    if (previous && (width>previous*1.05 || width<previous*0.7)) return false;
    first ??= width;
    previous=width;
  }
  return previous<=first*0.5;
}

export function strokeReview(glyph,sequence,reference,skeletonGuide){
 const lines=glyph.medians;
 if(lines.length!==sequence.length||!lines.every(m=>m?.length>=2))return null;
 const source=reference?.length===lines.length?reference:skeletonGuide;
 if(source?.length!==lines.length||!source.every(m=>m?.length>=2))return null;
 const from=bounds(source.flat()),to=bounds(lines.flat());
 const suspect=[];
 for(let i=0;i<lines.length;i++){
  const a=resample(lines[i]),b=resample(fit(source[i],from,to));
  if(a.length!==b.length||a.length<2){suspect.push(i+1);continue;}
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
  const excessive=spread>160 && !(sequence[i][0]==='横' && risingBody(glyph.strokes?.[i],a));
  if(cosine<.5||ratio>3||excessive||shape>120&&distance(ca,cb)>200)suspect.push(i+1);
 }
 return {suspect_strokes:suspect,requires_review:suspect.length>0};
}
