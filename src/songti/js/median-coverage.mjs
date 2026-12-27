// 采样点所在像素的被覆盖率估计，与审查页栅格器「像素 alpha ≥128 才算填充」同口径；以及按覆盖收端点的规则。
// 生成端据此在所有路径上预先收点，使候选经审查页测量时中线越界为零（此前多边形偶奇判定与栅格判定在亚像素边界不一致）。
import { tool } from "./svg.mjs";

// 低于此覆盖率的采样点视为会被栅格判出界；比审查端的 50% 高出余量，吸收多边形逼近与反走样的差异。
export const MEDIAN_PIXEL_COVERAGE = 0.6;
// 多边形逼近的弦长上界（svg.getPolygonApproximation 的参数是相邻点距离上界，不是曲线偏差）；弦长 0.25 时曲线偏差远小于 0.01。
const APPROXIMATION_CHORD = 0.25;
// 端点沿中线向邻点收进的整数步数上限，与浏览器端 repairMedianEndpoints 相同。
const MAX_ENDPOINT_STEP = 4;

// 栅格列 px=floor(x)、行 py=floor(900-y) 对应字形坐标里的像素 [px, px+1) × (900-py-1, 900-py]。
function pixelBox(x, y) {
  const px = Math.floor(x),
    top = 900 - Math.floor(900 - y);
  return [px, top - 1, px + 1, top];
}

// 上游 splitPath 要求每个子路径的末点回到起点、且只在整条路径末尾出现一个 Z（生成的笔画路径本就如此）；兜底补闭合段、去掉中间的 Z。
function closeContours(path) {
  if (typeof path !== "string") return path;
  const terms = path.trim().split(/\s+/),
    out = [];
  let start = null,
    current = null;
  for (let i = 0; i < terms.length; i++) {
    const t = terms[i];
    if (t === "M") {
      start = [terms[i + 1], terms[i + 2]];
      current = [...start];
      out.push(t, terms[i + 1], terms[i + 2]);
      i += 2;
      continue;
    }
    if (t === "Q") {
      current = [terms[i + 3], terms[i + 4]];
      out.push(t, terms[i + 1], terms[i + 2], terms[i + 3], terms[i + 4]);
      i += 4;
      continue;
    }
    // 三次曲线（早期产物里带 C 的轮廓）：上游解析器只认 M／L／Q／Z，按两单位一段展平成 L——原先只带走了命令字母，解析器读不下去
    if (t === "C") {
      const [x1, y1, x2, y2, x, y] = terms.slice(i + 1, i + 7).map(Number),
        [x0, y0] = current;
      const n = Math.max(
        8,
        Math.ceil(
          (Math.hypot(x1 - x0, y1 - y0) +
            Math.hypot(x2 - x1, y2 - y1) +
            Math.hypot(x - x2, y - y2)) /
            2,
        ),
      );
      for (let k = 1; k <= n; k++) {
        const u = k / n,
          a = (1 - u) ** 3,
          b = 3 * (1 - u) ** 2 * u,
          c = 3 * (1 - u) * u * u,
          e = u ** 3;
        out.push(
          "L",
          a * x0 + b * x1 + c * x2 + e * x,
          a * y0 + b * y1 + c * y2 + e * y,
        );
      }
      current = [x, y];
      i += 6;
      continue;
    }
    if (t === "L") {
      current = [terms[i + 1], terms[i + 2]];
      out.push(t, terms[i + 1], terms[i + 2]);
      i += 2;
      continue;
    }
    if (t === "Z") {
      if (
        start &&
        current &&
        (current[0] !== start[0] || current[1] !== start[1])
      )
        out.push("L", start[0], start[1]);
      if (i === terms.length - 1) out.push(t);
      start = null;
      current = null;
      continue;
    }
    out.push(t);
  }
  return out.join(" ");
}

// 像素覆盖：对该像素所在的扫描线求轮廓各边交点，按奇偶配对成区间后裁到像素宽度求长度，再对 y 数值积分。
// 不用 Sutherland–Hodgman 裁剪：细长笔画经过像素旁时，裁剪多边形会沿裁剪边生成退化连接边，面积翻倍。
const SCANLINES = 64;
function boxCoverage(edges, [left, bottom, right, top]) {
  const h = (top - bottom) / SCANLINES,
    xs = [];
  let area = 0;
  for (let i = 0; i < SCANLINES; i++) {
    const y = bottom + (i + 0.5) * h;
    xs.length = 0;
    for (const [x0, y0, x1, y1] of edges)
      if (y0 > y !== y1 > y) xs.push(x0 + ((y - y0) * (x1 - x0)) / (y1 - y0));
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2)
      area +=
        Math.max(0, Math.min(right, xs[k + 1]) - Math.max(left, xs[k])) * h;
  }
  return Math.max(0, Math.min(1, area));
}

// 返回 coverage(x, y) ∈ [0,1]：该像素被本笔轮廓覆盖的面积比。各子路径的边一起参与奇偶配对，与栅格器的 evenodd 填充一致；
// 边按整数行建索引，只取与像素同一行相交的边；按像素缓存。
export function strokeCoverage(path) {
  const polygons = tool.svg
    .convertSVGPathToPaths(closeContours(path))
    .map((p) => tool.svg.getPolygonApproximation(p, APPROXIMATION_CHORD));
  const rows = new Map();
  const add = (row, edge) => {
    if (!rows.has(row)) rows.set(row, []);
    rows.get(row).push(edge);
  };
  for (const poly of polygons) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i],
        b = poly[(i + 1) % poly.length];
      if (!a.every(Number.isFinite) || !b.every(Number.isFinite)) continue;
      for (
        let row = Math.min(Math.floor(a[1]), Math.floor(b[1]));
        row <= Math.max(Math.floor(a[1]), Math.floor(b[1]));
        row++
      )
        add(row, [a[0], a[1], b[0], b[1]]);
    }
  }
  const cache = new Map();
  return (x, y) => {
    if (![x, y].every(Number.isFinite)) return 0;
    const box = pixelBox(x, y),
      key = box.join(",");
    if (cache.has(key)) return cache.get(key);
    const value = boxCoverage(rows.get(box[1]) ?? [], box);
    cache.set(key, value);
    return value;
  };
}

// 端点收点：沿中线向邻点按整数坐标步进 1..MAX_ENDPOINT_STEP，首个覆盖达标的点即采用；都不达标则保持原值。
// coverage 为 strokeCoverage(path) 返回的 (x, y) => 覆盖率。
function pullEndpoint(point, neighbor, coverage) {
  if (coverage(point[0], point[1]) >= MEDIAN_PIXEL_COVERAGE) return point;
  const distance = Math.hypot(neighbor[0] - point[0], neighbor[1] - point[1]);
  for (
    let step = 1;
    step <= Math.min(MAX_ENDPOINT_STEP, distance / 2);
    step++
  ) {
    const moved = point.map((v, d) =>
      Math.round(v + ((neighbor[d] - v) * step) / distance),
    );
    if (coverage(moved[0], moved[1]) >= MEDIAN_PIXEL_COVERAGE) return moved;
  }
  return point;
}

// 一笔中线的收点（生成端各路径共用）。coverage 为 strokeCoverage(path) 返回的 (x, y) => 覆盖率。
// 中间采样点：所在像素覆盖不足阈值，或 extraInterior(pt) 为真（多边形判定出区、
// 语义恢复路径的 1.5px 贴边）时，以离它最近且 settled 的采样点为锚点，沿连线二分到 settled 再回退 4 单位；
// 端点：只在覆盖不足阈值时向邻点整数步收，人工微调过的端点（manualEndpoint）不动。
// 返回 null 表示没有点改动；否则返回 {line, endpoints, interior, changed}（前两者为触发数，changed 为实际改动点数）。
export function pullMedianByCoverage(
  line,
  coverage,
  settled,
  { extraInterior = () => false, manualEndpoint = false } = {},
) {
  if (!line || line.length < 2) return null;
  const interior = line
    .map((pt, k) =>
      k > 0 &&
      k < line.length - 1 &&
      (coverage(pt[0], pt[1]) < MEDIAN_PIXEL_COVERAGE || extraInterior(pt))
        ? k
        : -1,
    )
    .filter((k) => k >= 0);
  const endpoints = manualEndpoint
    ? []
    : [0, line.length - 1].filter(
        (k) => coverage(line[k][0], line[k][1]) < MEDIAN_PIXEL_COVERAGE,
      );
  if (!endpoints.length && !interior.length) return null;
  const next = [...line];
  for (const k of endpoints)
    next[k] = pullEndpoint(line[k], line[k === 0 ? 1 : k - 1], coverage);
  for (const k of interior) {
    const pt = line[k];
    const anchor = line
      .map((a, j) => ({ a, d: Math.abs(j - k) }))
      .filter((x) => settled(x.a))
      .sort((x, y) => x.d - y.d)[0]?.a;
    if (!anchor) continue;
    let lo = 0,
      hi = 1;
    for (let t = 0; t < 14; t++) {
      const mid = (lo + hi) / 2;
      if (
        settled([
          anchor[0] + (pt[0] - anchor[0]) * mid,
          anchor[1] + (pt[1] - anchor[1]) * mid,
        ])
      )
        lo = mid;
      else hi = mid;
    }
    const span = Math.hypot(pt[0] - anchor[0], pt[1] - anchor[1]) || 1,
      pull = Math.max(0, lo - 4 / span);
    if (pull > 0)
      next[k] = [
        anchor[0] + (pt[0] - anchor[0]) * pull,
        anchor[1] + (pt[1] - anchor[1]) * pull,
      ];
  }
  // 按坐标比较：触发但没动的点（无锚点、二分结果为原位、端点已达标）不算改动。
  const changed = next.filter(
    (pt, k) => pt[0] !== line[k][0] || pt[1] !== line[k][1],
  ).length;
  return changed
    ? {
        line: next,
        endpoints: endpoints.length,
        interior: interior.length,
        changed,
      }
    : null;
}
