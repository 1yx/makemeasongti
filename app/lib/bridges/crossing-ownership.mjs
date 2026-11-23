import {bounds} from './shared.mjs';

function outlineSegments(path) {
  if (typeof path!=='string'||/[^MLQCZ0-9eE+.,\s-]/.test(path))return null;
  const segments=[];
  let start,point;
  for(const command of path.match(/[MLQCZ][^MLQCZ]*/g)||[]){
    const type=command[0],values=(command.slice(1).match(/[-+]?(?:\d*\.)?\d+(?:[eE][-+]?\d+)?/g)||[]).map(Number);
    if(type==='Z'){
      if(point&&start)segments.push({start:point,end:start,controls:[]});
      point=start;continue;
    }
    const expected={M:2,L:2,Q:4,C:6}[type];
    if(values.length!==expected||values.some(value=>!Number.isFinite(value)))return null;
    const end=values.slice(-2);
    if(type==='M'){start=end;point=end;continue;}
    if(!point)return null;
    const controls=[];
    for(let i=0;i<values.length-2;i+=2)controls.push(values.slice(i,i+2));
    segments.push({start:point,end,controls});point=end;
  }
  return segments.length?segments:null;
}

// Intersect the actual outline with the horizontal stroke's centreline.
// A serif or a hook far above this scanline can greatly widen the bounding box.
function spansAt(segments,y){
  const hits=[];
  for(const {start,end,controls} of segments){
    let a=start;
    const steps=controls.length?24:1;
    for(let i=1;i<=steps;i++){
      const t=i/steps,u=1-t;
      const b=i===steps?end:[0,1].map(d=>controls.length===1
        ? u*u*start[d]+2*u*t*controls[0][d]+t*t*end[d]
        : u**3*start[d]+3*u*u*t*controls[0][d]+3*u*t*t*controls[1][d]+t**3*end[d]);
      if((a[1]>y)!==(b[1]>y))hits.push(a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1]));
      a=b;
    }
  }
  hits.sort((a,b)=>a-b);
  return hits.flatMap((left,i)=>i%2?[]:[[left,hits[i+1]]]);
}

// 检查实际横竖交叉，覆盖横画缺半截，以及竖画下段被并入横画的情况。
export function misplacedCrossing(glyph, sequence) {
  if (glyph?.strokes?.length !== sequence?.length || !glyph?.medians) return false;
  const outlines = new Map();
  const outline = index => {
    if (!outlines.has(index)) {
      const segments = outlineSegments(glyph.strokes[index]);
      outlines.set(index, segments&&{
        segments,
        box: bounds(segments.flatMap(segment => [segment.start, segment.end, ...segment.controls])),
      });
    }
    return outlines.get(index);
  };
  for (const [i, [horizontal]] of sequence.entries()) {
    if (!['横','竖折'].includes(horizontal)) continue;
    const hMedian = glyph.medians[i];
    if (!hMedian?.length) continue;
    const horizontalSegment = hMedian.slice(1).map((point, k) => [hMedian[k], point])
      .filter(([a, b]) => Math.abs(b[0] - a[0]) > Math.max(64, 3 * Math.abs(b[1] - a[1])))
      .sort(([a, b], [c, d]) => Math.abs(d[0] - c[0]) - Math.abs(b[0] - a[0]))[0];
    if (!horizontalSegment) continue;
    const y = (horizontalSegment[0][1] + horizontalSegment[1][1]) / 2;
    const h = outline(i);
    if(!h)continue;
    for (const [j, [vertical]] of sequence.entries()) {
      if (!['竖','竖钩','撇'].includes(vertical)) continue;
      const median = glyph.medians[j];
      if (!median?.length) continue;
      const segments = median.slice(1).map((point, k) => [median[k], point])
        .filter(([a, b]) => Math.abs(a[1] - b[1]) > Math.max(64, 3 * Math.abs(a[0] - b[0])) &&
          y >= Math.min(a[1], b[1]) - 64 && y <= Math.max(a[1], b[1]) + 64)
        .sort(([a, b], [c, d]) => Math.abs(c[1] - d[1]) - Math.abs(a[1] - b[1]));
      if (!segments.length) continue;
      const [a, b] = segments[0];
      const x = a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]);
      const vOutline=outline(j);
      if(!vOutline)continue;
      const v = vOutline.box;
      // A complete arm can belong to the upright even when its outline
      // merely touches the shortened horizontal at their shared cut.
      const walls=vOutline.segments.filter(e=>!e.controls.length&&e.start[1]===e.end[1]&&
        Math.abs(e.start[0]-e.end[0])>=64&&Math.abs(e.start[1]-y)<64);
      for(const top of walls)for(const bottom of walls){
        const hi=top.start[1],lo=bottom.start[1],height=hi-lo;
        if(height<8||height>64||y<=lo||y>=hi)continue;
        const center=(hi+lo)/2;
        const core=level=>spansAt(vOutline.segments,level).find(([l,r])=>l<=x&&x<=r);
        const above=core(hi+2),below=core(lo-2),arm=core(center);
        if(!above||!below||!arm)continue;
        const left=Math.min(above[0],below[0]),right=Math.max(above[1],below[1]);
        const touches=spansAt(h.segments,center).some(([l,r])=>
          arm[0]<left-64&&Math.abs(l-arm[1])<3&&r>right+42||
          arm[1]>right+64&&Math.abs(r-arm[0])<3&&l<left-42);
        if(touches)return {x,y:center,horizontal:i,vertical:j,sharedCut:true};
      }
      if(horizontal!=='横'||vertical==='撇')continue;
      // 交点由竖中线外推得出，实际相交时应落在横画轮廓附近；相邻笔画（勒的廿短横与卄右竖）
      // 外推点会落在轮廓之外且两笔轮廓无重叠；横画被切去一侧时（什）切边即轮廓边，仍有重叠。
      const overlapX = Math.min(h.box[2], v[2]) - Math.max(h.box[0], v[0]);
      if ((x < h.box[0] - 16 || x > h.box[2] + 16) && overlapX <= 12) continue;
      const reach = Math.max(64, (h.box[2] - h.box[0]) * 0.2);
      const crosses = y > Math.min(a[1], b[1]) && y < Math.max(a[1], b[1]);
      if(crosses&&((h.box[0]>=x-12&&v[0]<x-reach)||(h.box[2]<=x+12&&v[2]>x+reach))){
        const ownsArm=[y,y-3,y+3].some(level=>spansAt(vOutline.segments,level).some(([left,right])=>
          left<=x&&right>=x&&spansAt(h.segments,level).some(([hLeft,hRight])=>
            hLeft>=x-12&&left<x-reach&&hLeft<=right+2 ||
            hRight<=x+12&&right>x+reach&&hRight>=left-2)));
        const splitArm=!ownsArm&&spansAt(vOutline.segments,y).some(([l,r])=>l<=x&&r>=x&&
          spansAt(h.segments,y).some(([a,b])=>{
            const left=a>=x-12&&a<=r+2,right=b<=x+12&&b>=l-2;
            return (left||right)&&glyph.strokes.some((_,k)=>k!==i&&k!==j&&outline(k)&&
              spansAt(outline(k).segments,y).some(([lo,hi])=>left&&hi>=l-2&&hi<x&&lo<x-reach||
                right&&lo<=r+2&&lo>x&&hi>x+reach));
          }));
        if(ownsArm||splitArm)return {x,y,horizontal:i,vertical:j};
      }
      if (x < h.box[0] + 24 || x > h.box[2] - 24) continue;
      const losesBottom = v[1] >= y - 12 && h.box[1] < y - 64;
      const losesTop = v[3] <= y + 12 && h.box[3] > y + 64;
      if (!losesBottom && !losesTop) continue;
      const hasVerticalTail = h.segments.some(({start, end}) =>
        Math.abs(start[0] - end[0]) < 12 && Math.abs(start[1] - end[1]) > 64 &&
        Math.abs((start[0] + end[0]) / 2 - x) < 64 &&
        (losesBottom && Math.min(start[1], end[1]) < y - 64 ||
         losesTop && Math.max(start[1], end[1]) > y + 64));
      if (hasVerticalTail) return {x,y,horizontal:i,vertical:j};
    }
  }
  return false;
}

export const hasMisassignedCrossing=(glyph,sequence)=>Boolean(misplacedCrossing(glyph,sequence));
