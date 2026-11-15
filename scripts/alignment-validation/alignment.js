import { assert, segmentDistanceSquared, vectorize, assign, measure, rasterize } from '../technical-validation/geometry.js';

const ALIGN_SIZE=1024;

function alignMedians(mask, medians) {
  const points=medians.flat(), xs=points.map(p=>p[0]), ys=points.map(p=>p[1]);
  const source=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
  let minX=ALIGN_SIZE,minY=ALIGN_SIZE,maxX=-1,maxY=-1,ink=0,length=0;
  for(let i=0;i<mask.length;i++) if(mask[i]) {const x=i%ALIGN_SIZE,y=900-Math.floor(i/ALIGN_SIZE)-.5;minX=Math.min(minX,x+.5);maxX=Math.max(maxX,x+.5);minY=Math.min(minY,y);maxY=Math.max(maxY,y);ink++;}
  assert(ink>0,'Cannot align an empty glyph');
  for(const stroke of medians) for(let i=1;i<stroke.length;i++) length+=Math.hypot(stroke[i][0]-stroke[i-1][0],stroke[i][1]-stroke[i-1][1]);
  // ponytail: whole-glyph bounding-box fit only; component/local registration needs separate evidence.
  const inset=Math.min(48,Math.max(4,ink/(2*Math.max(1,length))), (maxX-minX)/4,(maxY-minY)/4);
  const target=[minX+inset,minY+inset,maxX-inset,maxY-inset];
  const scale=axis=>source[axis+2]===source[axis]?1:Math.max(.6,Math.min(1.75,(target[axis+2]-target[axis])/(source[axis+2]-source[axis])));
  const sx=scale(0),sy=scale(1),tx=(minX+maxX)/2-sx*(source[0]+source[2])/2,ty=(minY+maxY)/2-sy*(source[1]+source[3])/2;
  return {medians:medians.map(s=>s.map(([x,y])=>[x*sx+tx,y*sy+ty])),transform:{sx,sy,tx,ty,inset}};
}
function segmentCrossing(a,b,c,d) {
  const ux=b[0]-a[0],uy=b[1]-a[1],vx=d[0]-c[0],vy=d[1]-c[1],cross=ux*vy-uy*vx;
  const lengths=Math.hypot(ux,uy)*Math.hypot(vx,vy);
  if(!lengths || Math.abs(cross)/lengths<.35) return null;
  const dx=c[0]-a[0],dy=c[1]-a[1],t=(dx*vy-dy*vx)/cross,u=(dx*uy-dy*ux)/cross;
  // Endpoint-only contacts are not treated as crossings.
  if(t<=1e-6||t>=1-1e-6||u<=1e-6||u>=1-1e-6)return null;
  return [a[0]+t*ux,a[1]+t*uy];
}
function restoreCrossings(original, labels, medians, radius=64, halfWidth=24) {
  assert(radius>=1 && radius<=256 && halfWidth>=1 && halfWidth<=radius,'Invalid overlap parameters');
  const masks=medians.map((_,s)=>Uint8Array.from(labels,label=>label===s?1:0));
  const crossings=[];
  for(let i=0;i<medians.length;i++)for(let j=i+1;j<medians.length;j++) {
    for(let a=1;a<medians[i].length;a++)for(let b=1;b<medians[j].length;b++) {
      const p=segmentCrossing(medians[i][a-1],medians[i][a],medians[j][b-1],medians[j][b]);
      if(p && !crossings.some(q=>q.i===i&&q.j===j&&Math.hypot(q.x-p[0],q.y-p[1])<2)) crossings.push({i,j,x:p[0],y:p[1]});
    }
  }
  const added=medians.map(()=>0);
  for(const {i,j,x,y} of crossings) {
    const top=Math.max(0,Math.floor(900-y-radius)),bottom=Math.min(ALIGN_SIZE-1,Math.ceil(900-y+radius));
    const left=Math.max(0,Math.floor(x-radius)),right=Math.min(ALIGN_SIZE-1,Math.ceil(x+radius));
    for(let row=top;row<=bottom;row++)for(let col=left;col<=right;col++) {
      const index=row*ALIGN_SIZE+col,px=col+.5,py=900-row-.5;
      if(!original[index] || (px-x)**2+(py-y)**2>radius**2)continue;
      for(const s of [i,j]) {
        if(masks[s][index])continue;
        let distance=Infinity;
        for(let k=1;k<medians[s].length;k++)distance=Math.min(distance,segmentDistanceSquared(px,py,medians[s][k-1],medians[s][k]));
        if(distance<=halfWidth**2){masks[s][index]=1;added[s]++;}
      }
    }
  }
  const paths=masks.map(mask=>vectorize(Int16Array.from(mask,v=>v?0:-1),ALIGN_SIZE,1)[0]);
  let overlapPixels=0;
  for(let i=0;i<original.length;i++) if(original[i]) {
    let coverage=0;for(const mask of masks)coverage+=mask[i];
    if(coverage>1)overlapPixels++;
  }
  return {paths,crossings,added,overlapPixels};
}
function checkAlignment() {
  const outline='M200 492H492V200H532V492H824V532H532V824H492V532H200Z';
  const mask=rasterize([outline],ALIGN_SIZE);
  const shifted=[[[280,472],[864,472]],[[572,180],[572,764]]];
  const aligned=alignMedians(mask,shifted);
  const intersection=segmentCrossing(...aligned.medians[0],...aligned.medians[1]);
  assert(intersection && Math.abs(intersection[0]-512)<1 && Math.abs(intersection[1]-512)<1,'Alignment must remove known translation');
  const {labels}=assign(mask,aligned.medians,ALIGN_SIZE),base=measure(vectorize(labels,ALIGN_SIZE,2),mask,aligned.medians,ALIGN_SIZE);
  const restored=restoreCrossings(mask,labels,aligned.medians),after=measure(restored.paths,mask,aligned.medians,ALIGN_SIZE);
  assert(base.fragmented_strokes.length>0,'Control crossing must have a split stroke');
  assert(after.fragmented_strokes.length===0 && after.empty_strokes.length===0,'Crossing recovery must reconnect both strokes');
  assert(after.missing_px===0 && after.overflow_px===0 && restored.overlapPixels>0,'Recovery must overlap without changing the glyph');
  assert(!segmentCrossing([0,0],[20,0],[0,1],[20,1]),'Parallel strokes must not overlap');
  assert(!segmentCrossing([0,0],[20,0],[20,0],[20,20]),'Endpoint contact is not a crossing');
  const none=restoreCrossings(mask,labels,[[[220,500],[804,500]],[[220,530],[804,530]]]);
  assert(none.overlapPixels===0 && none.added.every(n=>n===0),'No crossing must leave regions unchanged');
  return {status:'passed',known_translation_removed:true,fragmented_before:base.fragmented_strokes.length,fragmented_after:after.fragmented_strokes.length,overlap_px:restored.overlapPixels};
}

export { alignMedians, segmentCrossing, restoreCrossings, checkAlignment };
