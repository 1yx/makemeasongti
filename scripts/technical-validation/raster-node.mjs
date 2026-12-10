// 服务端进程内栅格测量（OpenSpec in-process-raster-measurement）：与 scripts/technical-validation/geometry.js 同口径的 Node 实现。
// 规则照页面：坐标变换 x·size/1024、(900−y)·size/1024；路径 even-odd 填充；canvas 抗锯齿后 alpha≥128 记 1——这里用每像素 4×4 超采样
// （16 个采样点落进区域 ≥8 个即记 1）逼近；逐笔 4 邻连通分量，面积 <20px（按 1024 栅格计）为噪声岛不计碎片；中线采样点按同一变换取像素判越界。
// 曲线（Q／C）按 12 段折线逼近。与浏览器的残余差异由 app/test/raster-node.test.mjs 对冻结对照集逐字标定。
const SUB = 8, SUB2 = SUB * SUB, THRESH = SUB2 / 2;

// 绝对／相对命令都收；输出折线段 [x0,y0,x1,y1]（字形坐标）。
export function pathToSegments(path) {
  const tokens = path.match(/[MLQCZHVTmlqczhvt]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) || [];
  const segs = []; let i = 0, cx = 0, cy = 0, sx = 0, sy = 0, cmd = '';
  const num = () => Number(tokens[i++]);
  const push = (x, y) => {segs.push([cx, cy, x, y]); cx = x; cy = y;};
  const curve = (pts, n, quadratic) => {
    const at = t => {const u = 1 - t;
      return quadratic ? [u * u * cx + 2 * u * t * pts[0][0] + t * t * pts[1][0], u * u * cy + 2 * u * t * pts[0][1] + t * t * pts[1][1]]
        : [u * u * u * cx + 3 * u * u * t * pts[0][0] + 3 * u * t * t * pts[1][0] + t * t * t * pts[2][0], u * u * u * cy + 3 * u * u * t * pts[0][1] + 3 * u * t * t * pts[1][1] + t * t * t * pts[2][1]];};
    let px = cx, py = cy;
    for (let k = 1; k <= n; k++) {const [x, y] = at(k / n); segs.push([px, py, x, y]); px = x; py = y;}
    cx = pts.at(-1)[0]; cy = pts.at(-1)[1];};
  while (i < tokens.length) {
    const t = tokens[i]; if (/^[A-Za-z]$/.test(t)) {cmd = t; i++; if (cmd === 'Z' || cmd === 'z') {if (cx !== sx || cy !== sy) segs.push([cx, cy, sx, sy]); cx = sx; cy = sy; continue;} if (cmd === 'H' || cmd === 'h' || cmd === 'V' || cmd === 'v' || cmd === 'T' || cmd === 't') {i++; continue;}}
    switch (cmd) {
      case 'M': sx = cx = num(); sy = cy = num(); cmd = 'L'; break;
      case 'm': sx = cx += num(); sy = cy += num(); cmd = 'l'; break;
      case 'L': push(num(), num()); break;
      case 'l': push(cx + num(), cy + num()); break;
      case 'Q': case 'q': {const rel = cmd === 'q'; const c = [num(), num()], e = [num(), num()]; if (rel) {c[0] += cx; c[1] += cy; e[0] += cx; e[1] += cy;} curve([c, e], 24, true); break;}
      case 'C': case 'c': {const rel = cmd === 'c'; const c1 = [num(), num()], c2 = [num(), num()], e = [num(), num()]; if (rel) {for (const p of [c1, c2, e]) {p[0] += cx; p[1] += cy;}} curve([c1, c2, e], 24, false); break;}
      default: i++;
    }
  }
  return segs;
}

// even-odd 填充：每个像素行取 SUB 条子扫描线，求所有边与子扫描线的交点，奇偶配对成区间，区间内的 x 子采样点计数；≥8 记 1。
export function rasterize(paths, size) {
  // 页面是逐条路径分别 fill('evenodd')：路径之间重叠处不会抵消（两次填充都盖黑）。所以按路径各自 even-odd 填充后取并集。
  const list = paths.filter(Boolean);
  if (list.length > 1) {const union = new Uint8Array(size * size); for (const path of list) {const m = rasterize([path], size); for (let i = 0; i < union.length; i++) if (m[i]) union[i] = 1;} return union;}
  return rasterizeEvenOdd(list[0], size);
}

function rasterizeEvenOdd(path, size, nonzero = false) {
  const scale = size / 1024, mask = new Uint8Array(size * size), cover = new Uint8Array(size * size);
  const edges = [];
  for (const [x0, y0, x1, y1] of pathToSegments(path)) {
    const a = [x0 * scale, (900 - y0) * scale], b = [x1 * scale, (900 - y1) * scale];
    if (a[1] !== b[1]) edges.push(a[1] < b[1] ? [a[0], a[1], b[0], b[1], 1] : [b[0], b[1], a[0], a[1], -1]);
  }
  const xs = [];
  // 只扫边覆盖到的像素行：路径包围盒之外没有交点。
  let rowLo = 0, rowHi = size;
  if (edges.length) {let y0 = Infinity, y1 = -Infinity; for (const e of edges) {if (e[1] < y0) y0 = e[1]; if (e[3] > y1) y1 = e[3];} rowLo = Math.max(0, Math.floor(y0)); rowHi = Math.min(size, Math.ceil(y1));}
  for (let row = rowLo; row < rowHi; row++) for (let k = 0; k < SUB; k++) {
    const y = row + (k + 0.5) / SUB; xs.length = 0;
    for (const [x0, y0, x1, y1, winding] of edges) if (y >= y0 && y < y1) {
      const x = x0 + (y - y0) * (x1 - x0) / (y1 - y0);
      xs.push(nonzero ? {x, winding} : x);
    }
    if (xs.length < 2) continue;
    if (nonzero) {
      xs.sort((a,b) => a.x-b.x);
      let count = 0, winding = 0;
      for (const edge of xs) {
        const next = winding + edge.winding;
        if (!winding || !next) xs[count++] = edge.x;
        winding = next;
      }
      xs.length = count;
    } else xs.sort((a, b) => a - b);
    for (let m = 0; m + 1 < xs.length; m += 2) {
      let xa = xs[m], xb = xs[m + 1]; if (xb <= 0 || xa >= size) continue;
      // 与 Skia 路径填充的抗锯齿同口径：纵向 SUB 条子扫描线，横向按区间与像素的精确重叠长度计覆盖；覆盖 ≥ 0.5 记 1（alpha ≥128）。
      const mode = process.env.RASTER_MODE || 'center';
      if (mode === 'grid') {
        // 纯 SUB×SUB 网格采样（每像素 16 或 64 个采样点计数）
        const pa = Math.max(0, Math.floor(xa - 0.5)), pb = Math.min(size - 1, Math.floor(xb - 0.5));
        for (let px = pa; px <= pb; px++) {let c = 0; for (let q = 0; q < SUB; q++) {const x = px + (q + 0.5) / SUB; if (x >= xa && x < xb) c++;} if (c) cover[row * size + px] += c;}
      } else {
        const pa = Math.max(0, Math.floor(xa)), pb = Math.min(size - 1, Math.floor(xb));
        for (let px = pa; px <= pb; px++) {const c = Math.max(0, Math.min(px + 1, xb) - Math.max(px, xa)); if (c > 0) cover[row * size + px] += mode === 'center' ? (Math.max(0, Math.min(px + 1, xb) - Math.max(px, xa)) >= 0.5 ? SUB : 0) : Math.round(c * SUB);}
      }
    }
  }
  for (let i = 0; i < mask.length; i++) if (cover[i] >= THRESH) mask[i] = 1;
  return mask;
}

// 两张同尺寸掩码的像素差（按真值比）：diff＝不同的像素数；missing＝a 有而 b 没有；overflow＝b 有而 a 没有。
// measure 里 a 为原字形、b 为合成并集，missing／overflow 就是合成缺失／溢出；测试与脚本要问「墨迹是否相同」也用它，不再各写一遍逐像素循环。
// 页面 geometry.js 有一份同口径的镜像（页面不能 import node 文件），两份必须逐字节同口径。
export function maskDiff(a, b) {
  let diff = 0, missing = 0, overflow = 0;
  for (let i = 0; i < a.length; i++) {
    const x = !!a[i], y = !!b[i];
    if (x !== y) diff++;
    if (x && !y) missing++; else if (y && !x) overflow++;
  }
  return {diff, missing, overflow};
}

// 中线按 80 单位宽（butt 端、miter 接）描边：折线两侧各偏移 40 围成多边形后 even-odd 填充（与页面 lineWidth=80 的描边口径近似）。
export function uncoveredByMedians(original, medians, size) {
  const paths = [];
  const radius = 40;
  function addPolygon(points) {
    const area = points.reduce((sum,[x,y],i) => {
      const [a,b] = points[(i+1)%points.length];
      return sum+x*b-y*a;
    },0);
    if (!area) return;
    if (area < 0) points.reverse();
    paths.push('M '+points.map(p=>p.join(' ')).join(' L ')+' Z');
  }
  // 起收端各顺延 50 单位（与页面 geometry.js 同口径，OpenSpec recompute-medians-from-outline）：按轮廓量的中线不进起笔头、撇折不到笔尖，
  // 衬线区离中线可达 50–60 单位；旧中线本就伸进起笔头，顺延出去是空白，计数不变。
  const END_EXTENSION=50;
  const extend=(from,to)=>{const d=[to[0]-from[0],to[1]-from[1]],l=Math.hypot(d[0],d[1])||1;return [to[0]+d[0]/l*END_EXTENSION,to[1]+d[1]/l*END_EXTENSION];};
  for (const source of medians) {
    const line = source?.length >= 2 ? [extend(source[1],source[0]),...source,extend(source.at(-2),source.at(-1))] : source;
    let previous = null;
    for (let i=1; i<(line?.length ?? 0); i++) {
      const [x,y] = line[i-1], [a,b] = line[i];
      const length = Math.hypot(a-x,b-y);
      if (!length) continue;
      const ux=(a-x)/length, uy=(b-y)/length;
      const nx=-uy*radius, ny=ux*radius;
      addPolygon([[x+nx,y+ny],[x-nx,y-ny],[a-nx,b-ny],[a+nx,b+ny]]);
      if (previous) {
        const cross=previous.ux*uy-previous.uy*ux;
        const side=cross>0 ? -1 : 1;
        const start=[x+side*previous.nx,y+side*previous.ny], end=[x+side*nx,y+side*ny];
        const join=[[x,y],start];
        const denom=1+previous.ux*ux+previous.uy*uy;
        if (denom>0) {
          const dx=side*(previous.nx+nx)/denom, dy=side*(previous.ny+ny)/denom;
          if (Math.hypot(dx,dy)<=10*radius) join.push([x+dx,y+dy]); // Canvas default miterLimit.
        }
        join.push(end);
        addPolygon(join);
      }
      previous={ux,uy,nx,ny};
    }
  }
  if (!paths.length) return original.reduce((a,b)=>a+b,0);
  const stroked = rasterizeEvenOdd(paths.join(' '),size,true);
  return maskDiff(original, stroked).missing;
}

export const SMALL_FRAGMENT_PX = 20;

// 与页面 measure 同口径：union even-odd 合成全部笔画；missing＝原字形有而 union 无，overflow 反之；逐笔 4 邻连通分量与噪声岛；中线采样点越界数。
export function measure(paths, original, medians, size) {
  // 并集由逐笔掩码取或（页面逐路径填充的语义），顺便复用逐笔掩码算面积与连通分量。
  const queue = new Int32Array(size * size), union = new Uint8Array(size * size);
  const masks = paths.map(path => {const m = path ? rasterize([path], size) : new Uint8Array(size * size); for (let i = 0; i < m.length; i++) if (m[i]) union[i] = 1; return m;});
  const {missing, overflow} = maskDiff(original, union), ink = original.reduce((sum, v) => sum + v, 0);
  const strokes = paths.map((path, s) => {
    const mask = masks[s], areas = [];
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] !== 1) continue;
      let head = 0, tail = 1; queue[0] = i; mask[i] = 2;
      while (head < tail) {
        const p = queue[head++], x = p % size;
        if (x && mask[p - 1] === 1) {mask[p - 1] = 2; queue[tail++] = p - 1;}
        if (x + 1 < size && mask[p + 1] === 1) {mask[p + 1] = 2; queue[tail++] = p + 1;}
        if (p >= size && mask[p - size] === 1) {mask[p - size] = 2; queue[tail++] = p - size;}
        if (p + size < mask.length && mask[p + size] === 1) {mask[p + size] = 2; queue[tail++] = p + size;}
      }
      areas.push(tail);
    }
    const median = medians[s] || [];
    let outside = 0;
    for (const [x, y] of median) {const px = Math.floor(x * size / 1024), py = Math.floor((900 - y) * size / 1024); if (px < 0 || py < 0 || px >= size || py >= size || !mask[py * size + px]) outside++;}
    return {stroke: s + 1, area_px: areas.reduce((a, b) => a + b, 0), components_4: areas.length,
      small_components: areas.filter(a => a * (1024 / size) ** 2 < SMALL_FRAGMENT_PX).length, median_points_outside: outside, median_points: median.length};
  });
  return {median_uncovered_px: uncoveredByMedians(original, medians, size), ink_px: ink, missing_px: missing, overflow_px: overflow, missing_ratio: missing / (ink || 1), overflow_ratio: overflow / (ink || 1),
    empty_strokes: strokes.filter(s => s.area_px === 0).map(s => s.stroke), fragmented_strokes: strokes.filter(s => s.components_4 - s.small_components > 1).map(s => s.stroke), strokes};
}

// 把位图打包成 base64（每像素 1 位），供冻结对照集与测试比较。
export const packBits = mask => {const bytes = new Uint8Array(Math.ceil(mask.length / 8)); for (let i = 0; i < mask.length; i++) if (mask[i]) bytes[i >> 3] |= 1 << (i & 7); return Buffer.from(bytes).toString('base64');};
export const unpackBits = (b64, size) => {const bytes = Buffer.from(b64, 'base64'), mask = new Uint8Array(size * size); for (let i = 0; i < mask.length; i++) mask[i] = (bytes[i >> 3] >> (i & 7)) & 1; return mask;};
