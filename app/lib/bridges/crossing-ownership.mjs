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

// 检查实际横竖交叉，覆盖横画缺半截，以及竖画下段被并入横画的情况。
export function hasMisassignedCrossing(glyph, sequence) {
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
    if (horizontal !== '横') continue;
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
      if (vertical !== '竖' && vertical !== '竖钩') continue;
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
      // 交点由竖中线外推得出，实际相交时应落在横画轮廓附近；相邻笔画（勒的廿短横与卄右竖）
      // 外推点会落在轮廓之外且两笔轮廓无重叠；横画被切去一侧时（什）切边即轮廓边，仍有重叠。
      const overlapX = Math.min(h.box[2], v[2]) - Math.max(h.box[0], v[0]);
      if ((x < h.box[0] - 16 || x > h.box[2] + 16) && overlapX <= 12) continue;
      const reach = Math.max(64, (h.box[2] - h.box[0]) * 0.2);
      const crosses = y > Math.min(a[1], b[1]) && y < Math.max(a[1], b[1]);
      if (crosses && ((h.box[0] >= x - 12 && v[0] < x - reach) ||
          (h.box[2] <= x + 12 && v[2] > x + reach))) return true;
      if (x < h.box[0] + 24 || x > h.box[2] - 24) continue;
      const losesBottom = v[1] >= y - 12 && h.box[1] < y - 64;
      const losesTop = v[3] <= y + 12 && h.box[3] > y + 64;
      if (!losesBottom && !losesTop) continue;
      const hasVerticalTail = h.segments.some(({start, end}) =>
        Math.abs(start[0] - end[0]) < 12 && Math.abs(start[1] - end[1]) > 64 &&
        Math.abs((start[0] + end[0]) / 2 - x) < 64 &&
        (losesBottom && Math.min(start[1], end[1]) < y - 64 ||
         losesTop && Math.max(start[1], end[1]) > y + 64));
      if (hasVerticalTail) return true;
    }
  }
  return false;
}
