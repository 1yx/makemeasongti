import {applyPixelPatches} from './pixel-patches.mjs';
const raster = document.createElement('canvas');

function assert(ok, message) { if (!ok) throw new Error(message); }
function validMedians(medians, count) {
  return Array.isArray(medians) && medians.length === count && medians.every(s =>
    Array.isArray(s) && s.length >= 2 && s.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)));
}
function rasterize(paths, size) {
  raster.width = raster.height = size;
  const ctx = raster.getContext('2d', {willReadFrequently: true});
  ctx.setTransform(size/1024, 0, 0, -size/1024, 0, 900*size/1024);
  ctx.fillStyle = 'black';
  for (const path of paths) if (path) ctx.fill(new Path2D(path), 'evenodd');
  const rgba = ctx.getImageData(0, 0, size, size).data;
  const mask=new Uint8Array(size*size);
  for(let i=0;i<mask.length;i++)mask[i]=rgba[4*i+3]>=128?1:0;
  return mask;
}
function segmentDistanceSquared(x, y, a, b) {
  const dx = b[0]-a[0], dy = b[1]-a[1], length = dx*dx+dy*dy;
  const t = length ? Math.max(0, Math.min(1, ((x-a[0])*dx+(y-a[1])*dy)/length)) : 0;
  return (x-a[0]-t*dx)**2 + (y-a[1]-t*dy)**2;
}
function assign(mask, medians, size) {
  const labels = new Int16Array(mask.length).fill(-1), maxDistance = medians.map(() => 0);
  // 样本量下直接逐段搜索最近中线；只有实测全量运行成本超标时才需要空间索引。
  for (let i=0; i<mask.length; i++) {
    if (!mask[i]) continue;
    const x = (i%size+.5)*1024/size, y = 900-(Math.floor(i/size)+.5)*1024/size;
    let best = Infinity, label = -1;
    medians.forEach((stroke, s) => {
      for (let j=1; j<stroke.length; j++) {
        const d = segmentDistanceSquared(x, y, stroke[j-1], stroke[j]);
        if (d < best) { best=d; label=s; }
      }
    });
    labels[i] = label;
    maxDistance[label] = Math.max(maxDistance[label], Math.sqrt(best));
  }
  return {labels, maxDistance};
}
function components(labels, size, count) {
  const visited = new Uint8Array(labels.length), queue = new Int32Array(labels.length);
  const areas = Array.from({length:count}, () => []);
  for (let i=0; i<labels.length; i++) {
    if (labels[i]<0 || visited[i]) continue;
    let head=0, tail=1; queue[0]=i; visited[i]=1;
    while (head<tail) {
      const p=queue[head++], x=p%size, y=Math.floor(p/size);
      for (const q of [x>0?p-1:-1, x+1<size?p+1:-1, y>0?p-size:-1, y+1<size?p+size:-1]) {
        if(q>=0 && !visited[q] && labels[q]===labels[i]) {visited[q]=1; queue[tail++]=q;}
      }
    }
    areas[labels[i]].push(tail);
  }
  return areas.map(a => a.sort((x,y)=>y-x));
}
function vectorize(labels, size, count) {
  const edges = Array.from({length:count}, () => new Map()), stride=size+1;
  function edge(label, x1,y1,x2,y2) {
    const map=edges[label], key=y1*stride+x1, target=y2*stride+x2;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(target);
  }
  for (let i=0;i<labels.length;i++) {
    const label=labels[i]; if(label<0) continue;
    const x=i%size,y=Math.floor(i/size);
    if(y===0 || labels[i-size]!==label) edge(label,x,y,x+1,y);
    if(x===size-1 || labels[i+1]!==label) edge(label,x+1,y,x+1,y+1);
    if(y===size-1 || labels[i+size]!==label) edge(label,x+1,y+1,x,y+1);
    if(x===0 || labels[i-1]!==label) edge(label,x,y+1,x,y);
  }
  function direction(a,b) { const d=b-a; return d===1?0:d===stride?1:d===-1?2:3; }
  return edges.map(map => {
    const loops=[];
    while(map.size) {
      const start=map.keys().next().value, loop=[start]; let previous=null,current=start;
      do {
        const options=map.get(current); assert(options?.length, 'Open pixel boundary');
        // At a diagonal touch, turn right to keep each pixel component separate.
        if(previous!==null && options.length>1) {
          const incoming=direction(previous,current), priority=[1,0,3,2];
          options.sort((a,b)=>priority.indexOf((direction(current,a)-incoming+4)%4)-priority.indexOf((direction(current,b)-incoming+4)%4));
        }
        const next=options.shift(); if(!options.length) map.delete(current);
        previous=current; current=next; if(current!==start) loop.push(current);
      } while(current!==start);
      const corners=loop.filter((p,i)=>direction(loop[(i+loop.length-1)%loop.length],p)!==direction(p,loop[(i+1)%loop.length]));
      const points=corners.map(p=>[p%stride*1024/size,900-Math.floor(p/stride)*1024/size]);
      loops.push(points.map((p,i)=>`${i?'L':'M'}${p[0]} ${p[1]}`).join('')+'Z');
    }
    // Pixel boundaries are deliberately unsmoothed to isolate segmentation from simplification errors.
    return loops.join('');
  });
}
// 两张同尺寸掩码的像素差（按真值比）：diff＝不同的像素数；missing＝a 有而 b 没有；overflow＝b 有而 a 没有。
// raster-node.mjs 有一份同口径的镜像，两份必须逐字节同口径（页面与进程内的一致性比对靠它）。
function maskDiff(a, b) {
  let diff = 0, missing = 0, overflow = 0;
  for (let i = 0; i < a.length; i++) {
    const x = !!a[i], y = !!b[i];
    if (x !== y) diff++;
    if (x && !y) missing++; else if (y && !x) overflow++;
  }
  return {diff, missing, overflow};
}
function uncoveredByMedians(original,medians,size){
  raster.width=raster.height=size;
  const ctx=raster.getContext('2d');
  ctx.setTransform(size/1024,0,0,-size/1024,0,900*size/1024);
  ctx.lineWidth=80;ctx.lineCap='butt';ctx.lineJoin='miter';
  ctx.beginPath();
  // 起收端各顺延 END_EXTENSION 单位（OpenSpec recompute-medians-from-outline）：按轮廓量的中线不进起笔头、撇折不到笔尖，
  // 衬线区离中线可达 50–60 单位，按 80 宽的覆盖带会被算成没盖住；顺延后正好盖住。旧中线本就伸进起笔头，顺延出去是空白，计数不变。
  const END_EXTENSION=50;
  for(const line of medians){
    if(!line||line.length<2)continue;
    const extend=(from,to)=>{const d=[to[0]-from[0],to[1]-from[1]],l=Math.hypot(d[0],d[1])||1;return [to[0]+d[0]/l*END_EXTENSION,to[1]+d[1]/l*END_EXTENSION];};
    ctx.moveTo(...extend(line[1],line[0]));
    for(let i=1;i<line.length;i++)ctx.lineTo(...line[i]);
    ctx.lineTo(...extend(line.at(-2),line.at(-1)));
  }
  ctx.stroke();
  const pixels=ctx.getImageData(0,0,size,size).data;
  let uncovered=0;
  for(let i=0;i<original.length;i++)if(original[i]&&pixels[4*i+3]<128)uncovered++;
  return uncovered;
}
// 连通分量面积小于此像素数（按 1024 栅格计）视为栅格噪声，不计入碎片：针尖、锥形末端切成 1–2 px 的岛不是真断开。
const SMALL_FRAGMENT_PX=20;
function measure(paths, original, medians, size) {
  const union=rasterize(paths,size), {missing,overflow}=maskDiff(original,union), ink=original.reduce((sum,v)=>sum+v,0);
  const queue=new Int32Array(union.length);
  const strokes=paths.map((path,s)=>{
    const mask=rasterize([path],size), areas=[];
    for(let i=0;i<mask.length;i++){
      if(mask[i]!==1)continue;
      let head=0,tail=1;queue[0]=i;mask[i]=2;
      while(head<tail){
        const p=queue[head++],x=p%size;
        if(x&&mask[p-1]===1){mask[p-1]=2;queue[tail++]=p-1;}
        if(x+1<size&&mask[p+1]===1){mask[p+1]=2;queue[tail++]=p+1;}
        if(p>=size&&mask[p-size]===1){mask[p-size]=2;queue[tail++]=p-size;}
        if(p+size<mask.length&&mask[p+size]===1){mask[p+size]=2;queue[tail++]=p+size;}
      }
      areas.push(tail);
    }
    const median=medians[s] || [];
    const outside=median.filter(([x,y])=>{
      const px=Math.floor(x*size/1024),py=Math.floor((900-y)*size/1024);
      return px<0 || py<0 || px>=size || py>=size || !mask[py*size+px];
    }).length;
    return {stroke:s+1, area_px:areas.reduce((a,b)=>a+b,0), components_4:areas.length,
      small_components:areas.filter(a=>a*(1024/size)**2<SMALL_FRAGMENT_PX).length,
      median_points_outside:outside, median_points:median.length};
  });
  return {median_uncovered_px:uncoveredByMedians(original,medians,size),ink_px:ink, missing_px:missing, overflow_px:overflow, missing_ratio:missing/(ink||1), overflow_ratio:overflow/(ink||1),
    empty_strokes:strokes.filter(s=>s.area_px===0).map(s=>s.stroke),
    fragmented_strokes:strokes.filter(s=>s.components_4-s.small_components>1).map(s=>s.stroke), strokes};
}
function smallFragments(mask) {
  const seen=new Uint8Array(mask.length),queue=new Int32Array(mask.length),small=[];
  let count=0,large=0;
  for(let i=0;i<mask.length;i++){
    if(!mask[i]||seen[i])continue;
    let head=0,tail=1;queue[0]=i;seen[i]=1;count++;
    while(head<tail){
      const pixel=queue[head++],x=pixel%1024,y=Math.floor(pixel/1024);
      for(const next of [x>0?pixel-1:-1,x<1023?pixel+1:-1,y>0?pixel-1024:-1,y<1023?pixel+1024:-1]){
        if(next>=0&&mask[next]&&!seen[next]){seen[next]=1;queue[tail++]=next;}
      }
    }
    if(tail<=20)small.push([...queue.subarray(0,tail)]);
    else large++;
  }
  return count>1&&large===1?small:[];
}
function repairMedianEndpoints(paths, medians) {
  return medians.map((line, stroke) => {
    if (line.length < 2) return line;
    const mask = rasterize([paths[stroke]], 1024);
    const inside = ([x,y]) => x >= 0 && x < 1024 && y <= 900 && y > -124 &&
      mask[Math.floor(900-y)*1024+Math.floor(x)];
    return line.map((point,i) => {
      if ((i!==0 && i!==line.length-1) || inside(point)) return point;
      const next=line[i===0?1:i-1];
      const distance=Math.hypot(next[0]-point[0],next[1]-point[1]);
      for(let step=1;step<=Math.min(4,distance/2);step++){
        const moved=point.map((v,d)=>Math.round(v+(next[d]-v)*step/distance));
        if(inside(moved))return moved;
      }
      return point;
    });
  });
}

function repairBoundaryEdges(paths, original, medians, {minimizeResidual=true}={}) {
  let union = rasterize(paths,1024);
  const difference = [];
  for (let i=0;i<union.length;i++) if(union[i]!==original[i]) difference.push(i);
  if (difference.length>64 || !validMedians(medians,paths.length)) return null;
  const initialMissing=difference.filter(pixel=>original[pixel]).length;
  const initialOverflow=difference.length-initialMissing;
  // 主动抹平也处理验收阈值内的差异。完全重合时重复执行返回空。
  const initial=measure(paths,original,medians,1024);
  if(difference.length===0&&!initial.fragmented_strokes.length&&!initial.empty_strokes.length)return null;
  let movedFragments=false;
  let masks=paths.map(path=>rasterize([path],1024));
  const changes=new Map();
  const toggle=(stroke,pixel)=>{
    const key=stroke+':'+pixel;
    if(changes.has(key))changes.delete(key);
    else changes.set(key,{stroke,x:pixel%1024,y:Math.floor(pixel/1024)});
  };
  for(const [stroke,mask] of masks.entries()){
    const fragments=smallFragments(mask);
    const loose=new Set(fragments.flat());
    for(const fragment of fragments){
      // At a one-pixel diagonal contact the neighbouring stroke may
      // already cover the joining pixel. Restore overlap in the original ink.
      const neighbors=p=>[p%1024?p-1:-1,p%1024<1023?p+1:-1,p-1024,p+1024];
      const joint=fragment.flatMap(neighbors).find(p=>p>=0&&original[p]&&!mask[p]&&
        masks.some(other=>other[p])&&neighbors(p).some(q=>q>=0&&mask[q]&&!loose.has(q)));
      if(joint!==undefined){
        movedFragments=true;toggle(stroke,joint);continue;
      }
      const contacts=masks.map(()=>0);
      for(const pixel of fragment){
        const x=pixel%1024,y=Math.floor(pixel/1024);
        for(const next of [x>0?pixel-1:-1,x<1023?pixel+1:-1,y>0?pixel-1024:-1,y<1023?pixel+1024:-1]){
          if(next<0)continue;
          masks.forEach((other,index)=>{if(index!==stroke&&other[next])contacts[index]++;});
        }
      }
      const ranked=contacts.map((count,index)=>({count,index})).sort((a,b)=>b.count-a.count);
      if(!ranked[0]?.count||ranked[0].count===(ranked[1]?.count||0))continue;
      const target=ranked[0].index;
      movedFragments=true;
      for(const pixel of fragment){
        toggle(stroke,pixel);
        if(original[pixel]&&!masks[target][pixel])toggle(target,pixel);
      }
    }
  }
  if(changes.size>64)return null;
  // Keep fragment ownership fixed during any subsequent subpixel repair.
  const fragmentPixels=new Set([...changes.values()].map(p=>p.y*1024+p.x));
  if(changes.size){
    const intermediate=applyPixelPatches(paths,[...changes.values()]);
    union=rasterize(intermediate,1024);
    masks=intermediate.map(path=>rasterize([path],1024));
    difference.length=0;
    for(let i=0;i<union.length;i++)if(union[i]!==original[i])difference.push(i);
    if(difference.length>64)return null;
  }
  for(const pixel of difference){
    const x=pixel%1024,y=Math.floor(pixel/1024);
    let strokes=masks.flatMap((mask,stroke)=>mask[pixel]?[stroke]:[]);
    if(original[pixel]){
      let best=Infinity,chosen=-1;
      // Attach missing edge pixels to a stroke touching them on the raster.
      // At a junction the nearest median can belong to a disconnected stroke.
      const neighbors=[x>0?pixel-1:-1,x<1023?pixel+1:-1,y>0?pixel-1024:-1,y<1023?pixel+1024:-1];
      const touching=masks.map(mask=>neighbors.some(i=>i>=0&&mask[i]));
      const hasContact=touching.includes(true);
      medians.forEach((line,stroke)=>{
        if(hasContact&&!touching[stroke])return;
        for(let j=1;j<line.length;j++){
          const distance=segmentDistanceSquared(x+.5,900-y-.5,line[j-1],line[j]);
          if(distance<best){best=distance;chosen=stroke;}
        }
      });
      strokes=[chosen];
    }
    for(const stroke of strokes)toggle(stroke,pixel);
  }
  let patches=[...changes.values()];
  if(!patches.length||patches.length>64)return null;
  let strokes=applyPixelPatches(paths,patches),metrics=measure(strokes,original,medians,1024);
  // A whole-cell XOR barely changes a half-covered edge. Toggle only
  // the occupied (overflow) or vacant (missing) portion of that cell.
  const needsRefinement=movedFragments
    ? metrics.missing_px>Math.min(3,initialMissing)||metrics.overflow_px>Math.min(3,initialOverflow)
    : Math.max(metrics.missing_px,metrics.overflow_px)>(minimizeResidual&&Math.max(initialMissing,initialOverflow)>3?0:3);
  if(needsRefinement){
    const context=document.createElement('canvas').getContext('2d');
    const shapes=paths.map(path=>new Path2D(path));
    const refined=patches.filter(p=>fragmentPixels.has(p.y*1024+p.x));
    for(const pixel of difference){
      if(fragmentPixels.has(pixel))continue;
      const x=pixel%1024,y=Math.floor(pixel/1024),adding=!!original[pixel];
      const owners=adding?[...changes.values()].filter(p=>p.x===x&&p.y===y).map(p=>p.stroke):shapes.keys();
      for(const stroke of owners){
        let cells=0;
        for(let i=0;i<16;i++){
          const inside=context.isPointInPath(shapes[stroke],x+(i%4+.5)/4,900-y-(Math.floor(i/4)+.5)/4,'evenodd');
          if(inside!==adding)cells|=1<<i;
        }
        if(cells)refined.push({stroke,x,y,cells});
      }
    }
    if(refined.length&&refined.length<=64){
      const refinedStrokes=applyPixelPatches(paths,refined);
      const measured=measure(refinedStrokes,original,medians,1024);
      if(measured.missing_px<=metrics.missing_px&&measured.overflow_px<=metrics.overflow_px){
        strokes=refinedStrokes;metrics=measured;patches=refined;
      }
    }
  }
  // 与验收阈值对齐：残留缺失／溢出各不超过 3 像素且不高于初始值即可。
  const missingLimit=Math.min(3,initialMissing);
  const overflowLimit=Math.min(3,initialOverflow);
  if(metrics.missing_px>missingLimit||metrics.overflow_px>overflowLimit||metrics.empty_strokes.length||metrics.fragmented_strokes.length||
      metrics.strokes.some(stroke=>stroke.median_points_outside))return null;
  if(metrics.missing_px+metrics.overflow_px>=initialMissing+initialOverflow&&
     metrics.fragmented_strokes.length>=initial.fragmented_strokes.length)return null;
  return {strokes,patches,metrics};
}
// A taper can cross several pixel cells below the raster threshold. Keep
// its thin islands on the same stroke if its vector ink connects them.
function repairBoundary(paths, original, medians, options) {
  const direct=repairBoundaryEdges(paths,original,medians,options);
  if(direct||!validMedians(medians,paths.length))return direct;
  const before=measure(paths,original,medians,1024);
  if(!before.fragmented_strokes.length||before.missing_px+before.overflow_px>64)return null;
  const ctx=document.createElement('canvas').getContext('2d');
  const patches=[];
  const neighbors=p=>[p%1024?p-1:-1,p%1024<1023?p+1:-1,p-1024,p+1024];
  for(const number of before.fragmented_strokes){
    const stroke=number-1,mask=rasterize([paths[stroke]],1024),islands=smallFragments(mask);
    if(!islands.length)return null;
    const main=mask.slice(),shape=new Path2D(paths[stroke]);
    for(const p of islands.flat())main[p]=0;
    const coverage=new Map();
    function cells(p){
      if(!coverage.has(p)){
        let bits=0;
        for(let k=0;k<16;k++)if(ctx.isPointInPath(shape,p%1024+(k%4+.5)/4,
          900-(p>>10)-(Math.floor(k/4)+.5)/4,'evenodd'))bits|=1<<k;
        coverage.set(p,bits);
      }
      return coverage.get(p);
    }
    const remaining=new Set(islands);
    while(remaining.size){
      let joined=false;
      for(const island of remaining){
        const queue=[...island],parent=new Map(queue.map(p=>[p,-1]));
        let end;
        for(let i=0;i<queue.length&&end===undefined;i++){
          const p=queue[i];
          for(const q of neighbors(p)){
            if(!original[q]||parent.has(q))continue;
            if(main[q]){end=p;break;}
            if(mask[q]||queue.length>=island.length+64)continue;
            const bits=cells(q);
            if(!bits||bits===65535)continue;
            parent.set(q,p);queue.push(q);
          }
        }
        if(end===undefined)continue;
        const gap=[];
        for(let p=end;parent.get(p)!==-1;p=parent.get(p))gap.push(p);
        if(gap.length>8)continue;
        for(const p of gap){
          patches.push({stroke,x:p%1024,y:p>>10,cells:65535^cells(p)});
          main[p]=1;
        }
        for(const p of island)main[p]=1;
        remaining.delete(island);joined=true;
      }
      if(!joined||patches.length>64)return null;
    }
  }
  const joined=applyPixelPatches(paths,patches);
  const extra=repairBoundaryEdges(joined,original,medians,options);
  const all=patches.concat(extra?.patches??[]);
  if(all.length>64||new Set(all.map(p=>[p.stroke,p.x,p.y].join(','))).size!==all.length)return null;
  const strokes=applyPixelPatches(paths,all),metrics=measure(strokes,original,medians,1024);
  if(metrics.fragmented_strokes.length||metrics.empty_strokes.length||metrics.strokes.some(s=>s.median_points_outside)||
     metrics.missing_px>Math.min(3,before.missing_px)||metrics.overflow_px>Math.min(3,before.overflow_px))return null;
  return {strokes,patches:all,metrics};
}
// Complete a transfer on the target font's own pixel grid. The same
// decision is used by the review page, batch driver and read-only verifier.
export function transferBoundary(candidate,original,metrics){
  if(candidate.raw?.length!==candidate.expected_count||
     !candidate.bridges.length||!candidate.glyph.medians.every(m=>m?.length>=2))return null;
  // 边界本来就合格、只是端点落在栅格填充外（模板贴附的中线端点压在笔尖边上，往 的彳第二笔）时，只把端点沿中线收进笔画并重测。
  const endpointsOutside=metrics.strokes.some(s=>s.median_points_outside);
  const boundaryFine=Math.max(metrics.missing_px,metrics.overflow_px)<=3&&!metrics.fragmented_strokes.length;
  if(!endpointsOutside&&(boundaryFine||metrics.missing_px+metrics.overflow_px>64))return null;
  const paths=candidate.order.map(i=>candidate.raw[i]);
  const medians=endpointsOutside?repairMedianEndpoints(paths,candidate.glyph.medians):candidate.glyph.medians;
  if(boundaryFine){
    const repaired=measure(paths,original,medians,1024);
    if(!repaired.strokes.some(s=>s.median_points_outside)&&repaired.missing_px<=metrics.missing_px&&repaired.overflow_px<=metrics.overflow_px&&repaired.empty_strokes.length<=metrics.empty_strokes.length&&repaired.fragmented_strokes.length<=metrics.fragmented_strokes.length)
      return {metrics:repaired,patches:[],medians};
    return null;
  }
  const repaired=repairBoundary(paths,original,medians,{minimizeResidual:false});
  if(!repaired||repaired.metrics.missing_px>metrics.missing_px||repaired.metrics.overflow_px>metrics.overflow_px||
     repaired.metrics.missing_px+repaired.metrics.overflow_px>=metrics.missing_px+metrics.overflow_px&&repaired.metrics.fragmented_strokes.length>=metrics.fragmented_strokes.length)return null;
  return {...repaired,medians};
}
function experiment(sample,medians=sample.medians,override=null) {
  const size=1024;
  const started=performance.now(), base={char:sample.char,tier:sample.tier,tags:sample.tags,size,
    expected_count:sample.count, input_count:medians?.length??0, review:'pending',reason:'', source:medians===sample.medians?'upstream':'manual_input'};
  if(!medians) return {...base,status:'missing_medians',elapsed_ms:performance.now()-started};
  if(!validMedians(medians,sample.count)) return {...base,status:'count_or_input_mismatch',elapsed_ms:performance.now()-started};
  const original=rasterize([sample.outline],size);
  assert(original.some(Boolean),'Empty source glyph');
  const {labels,maxDistance}=assign(original,medians,size);
  const paths=override??vectorize(labels,size,medians.length);
  assert(Array.isArray(paths) && paths.length===sample.count && paths.every(p=>typeof p==='string'), 'Expected one SVG path string per stroke');
  const metrics=measure(paths,original,medians,size);
  const flags=[];
  if(metrics.empty_strokes.length) flags.push('empty_strokes');
  if(metrics.fragmented_strokes.length) flags.push('fragmented_strokes');
  if(metrics.missing_px || metrics.overflow_px) flags.push('composite_difference');
  if(metrics.strokes.some(s=>s.median_points_outside)) flags.push('median_points_outside');
  return {...base,status:flags.length?'needs_review':'machine_pass', flags,metrics,
    reveal_widths:maxDistance.map(d=>2*d+2*1024/size),geometry_method:override?'edited_svg':'nearest_segment_pixel_contours',
    elapsed_ms:performance.now()-started,glyph:{char:sample.char,strokes:paths,medians}};
}
function selfCheck() {
  assert(segmentDistanceSquared(1,1,[0,0],[2,0])===1,'Segment distance');
  assert(segmentDistanceSquared(1,1,[0,0],[0,0])===2,'Zero-length segment');
  assert(!validMedians([[[0,0],[NaN,1]]],1),'Reject non-finite points');
  const size=8,labels=new Int16Array(64).fill(-1);
  // A ring with a hole, a diagonal separate pixel, a second label, and an empty label.
  for(let y=1;y<5;y++) for(let x=1;x<5;x++) if(x===1||x===4||y===1||y===4) labels[y*size+x]=0;
  labels[5*size+5]=0;labels[6*size+1]=1;
  const paths=vectorize(labels,size,3), mask=Uint8Array.from(labels,v=>v>=0?1:0);
  assert(paths[2]==='', 'Preserve empty stroke');
  const m=measure(paths,mask,[[],[],[]],size);
  assert(m.missing_px===0 && m.overflow_px===0,'Contour roundtrip preserves hole and diagonal');
  assert(m.strokes[0].components_4===2 && m.empty_strokes[0]===3,'Fragment and empty detection');
  const bad=measure([paths[1]],mask,[[]],size);
  assert(bad.missing_px>0,'Missing detector');
  const extra=measure(['M0 900L1024 900L1024 -124L0 -124Z'],mask,[[]],size);
  assert(extra.overflow_px>0,'Overflow detector');
  const split=assign(Uint8Array.from([1,1,1,1]),[[[0,644],[0,-124]],[[1024,644],[1024,-124]]],2);
  assert(split.labels[0]===0&&split.labels[1]===1,'Nearest stroke assignment');
  // 噪声岛不计碎片（1024 栅格）：≥20 px 的主体旁一个 1 px 岛不算碎片；两个各 ≥20 px 的分离矩形才算。
  const body='M100 100 L130 100 L130 130 L100 130 Z';
  const withIsland=body+' M200 200 L201 200 L201 201 L200 201 Z', inTwo=body+' M400 400 L420 400 L420 420 L400 420 Z';
  const noise=measure([withIsland],rasterize([withIsland],1024),[[[115,115]]],1024);
  assert(noise.strokes[0].components_4===2 && noise.strokes[0].small_components===1 && noise.fragmented_strokes.length===0,'Noise island is not a fragment');
  const pieces=measure([inTwo],rasterize([inTwo],1024),[[[115,115]]],1024);
  assert(pieces.strokes[0].components_4===2 && pieces.strokes[0].small_components===0 && pieces.fragmented_strokes.length===1,'Two sizeable pieces are a fragment');
  return 'passed';
}
function svgPath(path,color,extra='') { return `<path d="${path}" fill="${color}" fill-rule="evenodd" ${extra}/>`; }
function medianPath(points) { return points.map((p,i)=>`${i?'L':'M'}${p[0]} ${p[1]}`).join(''); }

export { maskDiff, uncoveredByMedians, assert, validMedians, rasterize, segmentDistanceSquared, assign, components, vectorize, measure, repairBoundary, repairMedianEndpoints, experiment, selfCheck, svgPath, medianPath };
