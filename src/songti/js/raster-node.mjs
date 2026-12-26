// 生成时的局部栅格近似。曲线按十二段展平，每行分八个子行积分。
// 像素坐标由 (x, 900 - y) 按 size / 1024 缩放。最终显示验收另由浏览器执行。
const SUB = 8,
  SUB2 = SUB * SUB,
  THRESH = SUB2 / 2;

// 绝对／相对命令都收；输出折线段 [x0,y0,x1,y1]（字形坐标）。
function pathToSegments(path) {
  const tokens =
    path.match(/[MLQCZHVTmlqczhvt]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) || [];
  const segs = [];
  let i = 0,
    cx = 0,
    cy = 0,
    sx = 0,
    sy = 0,
    cmd = "";
  const num = () => Number(tokens[i++]);
  const push = (x, y) => {
    segs.push([cx, cy, x, y]);
    cx = x;
    cy = y;
  };
  const curve = (pts, n, quadratic) => {
    const at = (t) => {
      const u = 1 - t;
      return quadratic
        ? [
            u * u * cx + 2 * u * t * pts[0][0] + t * t * pts[1][0],
            u * u * cy + 2 * u * t * pts[0][1] + t * t * pts[1][1],
          ]
        : [
            u * u * u * cx +
              3 * u * u * t * pts[0][0] +
              3 * u * t * t * pts[1][0] +
              t * t * t * pts[2][0],
            u * u * u * cy +
              3 * u * u * t * pts[0][1] +
              3 * u * t * t * pts[1][1] +
              t * t * t * pts[2][1],
          ];
    };
    let px = cx,
      py = cy;
    for (let k = 1; k <= n; k++) {
      const [x, y] = at(k / n);
      segs.push([px, py, x, y]);
      px = x;
      py = y;
    }
    cx = pts.at(-1)[0];
    cy = pts.at(-1)[1];
  };
  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[A-Za-z]$/.test(t)) {
      cmd = t;
      i++;
      if (cmd === "Z" || cmd === "z") {
        if (cx !== sx || cy !== sy) segs.push([cx, cy, sx, sy]);
        cx = sx;
        cy = sy;
        continue;
      }
      if (
        cmd === "H" ||
        cmd === "h" ||
        cmd === "V" ||
        cmd === "v" ||
        cmd === "T" ||
        cmd === "t"
      ) {
        i++;
        continue;
      }
    }
    switch (cmd) {
      case "M":
        sx = cx = num();
        sy = cy = num();
        cmd = "L";
        break;
      case "m":
        sx = cx += num();
        sy = cy += num();
        cmd = "l";
        break;
      case "L":
        push(num(), num());
        break;
      case "l":
        push(cx + num(), cy + num());
        break;
      case "Q":
      case "q": {
        const rel = cmd === "q";
        const c = [num(), num()],
          e = [num(), num()];
        if (rel) {
          c[0] += cx;
          c[1] += cy;
          e[0] += cx;
          e[1] += cy;
        }
        curve([c, e], 24, true);
        break;
      }
      case "C":
      case "c": {
        const rel = cmd === "c";
        const c1 = [num(), num()],
          c2 = [num(), num()],
          e = [num(), num()];
        if (rel) {
          for (const p of [c1, c2, e]) {
            p[0] += cx;
            p[1] += cy;
          }
        }
        curve([c1, c2, e], 24, false);
        break;
      }
      default:
        i++;
    }
  }
  return segs;
}

// even-odd 填充：每个像素行取 SUB 条子扫描线，求所有边与子扫描线的交点，奇偶配对成区间，区间内的 x 子采样点计数；≥8 记 1。
export function rasterize(paths, size, mode = "center") {
  // 页面是逐条路径分别 fill('evenodd')：路径之间重叠处不会抵消（两次填充都盖黑）。所以按路径各自 even-odd 填充后取并集。
  const list = paths.filter(Boolean);
  if (list.length > 1) {
    const union = new Uint8Array(size * size);
    for (const path of list) {
      const m = rasterize([path], size, mode);
      for (let i = 0; i < union.length; i++) if (m[i]) union[i] = 1;
    }
    return union;
  }
  return rasterizeEvenOdd(list[0], size, false, mode);
}

function rasterizeEvenOdd(path, size, nonzero = false, mode = "center") {
  const scale = size / 1024,
    mask = new Uint8Array(size * size),
    cover = new Uint8Array(size * size);
  const edges = [];
  for (const [x0, y0, x1, y1] of pathToSegments(path)) {
    const a = [x0 * scale, (900 - y0) * scale],
      b = [x1 * scale, (900 - y1) * scale];
    if (a[1] !== b[1])
      edges.push(
        a[1] < b[1]
          ? [a[0], a[1], b[0], b[1], 1]
          : [b[0], b[1], a[0], a[1], -1],
      );
  }
  const xs = [];
  // 只扫边覆盖到的像素行：路径包围盒之外没有交点。
  let rowLo = 0,
    rowHi = size;
  if (edges.length) {
    let y0 = Infinity,
      y1 = -Infinity;
    for (const e of edges) {
      if (e[1] < y0) y0 = e[1];
      if (e[3] > y1) y1 = e[3];
    }
    rowLo = Math.max(0, Math.floor(y0));
    rowHi = Math.min(size, Math.ceil(y1));
  }
  for (let row = rowLo; row < rowHi; row++)
    for (let k = 0; k < SUB; k++) {
      const y = row + (k + 0.5) / SUB;
      xs.length = 0;
      for (const [x0, y0, x1, y1, winding] of edges)
        if (y >= y0 && y < y1) {
          const x = x0 + ((y - y0) * (x1 - x0)) / (y1 - y0);
          xs.push(nonzero ? { x, winding } : x);
        }
      if (xs.length < 2) continue;
      if (nonzero) {
        xs.sort((a, b) => a.x - b.x);
        let count = 0,
          winding = 0;
        for (const edge of xs) {
          const next = winding + edge.winding;
          if (!winding || !next) xs[count++] = edge.x;
          winding = next;
        }
        xs.length = count;
      } else xs.sort((a, b) => a - b);
      for (let m = 0; m + 1 < xs.length; m += 2) {
        let xa = xs[m],
          xb = xs[m + 1];
        if (xb <= 0 || xa >= size) continue;
        // 与 Skia 路径填充的抗锯齿同口径：纵向 SUB 条子扫描线，横向按区间与像素的精确重叠长度计覆盖；覆盖 ≥ 0.5 记 1（alpha ≥128）。
        if (mode === "grid") {
          // 纯 SUB×SUB 网格采样（每像素 16 或 64 个采样点计数）
          const pa = Math.max(0, Math.floor(xa - 0.5)),
            pb = Math.min(size - 1, Math.floor(xb - 0.5));
          for (let px = pa; px <= pb; px++) {
            let c = 0;
            for (let q = 0; q < SUB; q++) {
              const x = px + (q + 0.5) / SUB;
              if (x >= xa && x < xb) c++;
            }
            if (c) cover[row * size + px] += c;
          }
        } else {
          const pa = Math.max(0, Math.floor(xa)),
            pb = Math.min(size - 1, Math.floor(xb));
          for (let px = pa; px <= pb; px++) {
            const c = Math.max(0, Math.min(px + 1, xb) - Math.max(px, xa));
            if (c > 0)
              cover[row * size + px] +=
                mode === "center"
                  ? Math.max(0, Math.min(px + 1, xb) - Math.max(px, xa)) >= 0.5
                    ? SUB
                    : 0
                  : Math.round(c * SUB);
          }
        }
      }
    }
  for (let i = 0; i < mask.length; i++) if (cover[i] >= THRESH) mask[i] = 1;
  return mask;
}
