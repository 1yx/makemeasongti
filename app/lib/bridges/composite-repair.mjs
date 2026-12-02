// 整字合成缺失的成段漏墨（OpenSpec repair-glyph-composite-differences）：差异掩膜里 ≥20px 的缺失连通域是「围出来没归属的面」——
// 几条桥沿着某笔的边缘切出一条封闭的墨面，提取器不把它算进任何区域。按任务 2.1：对照差异掩膜与原轮廓，回溯围住该面的切桥
// （两端都落在缺失连通域包围盒附近的现有桥），删 1～2 条后重提，让这一面并回相邻的笔；用进程内栅格测量复核：
// 缺失明显下降且 ≤3、溢出 ≤3、无碎片／空笔、笔数不变、其余笔按旧中线 ≥60% 认领。少量边缘残差（≤20px）不在这里处理，仍交页面的边界修补。
import {extract, endpointsFor} from '../bridge-core.mjs';
import {measure, rasterize} from '../../../scripts/technical-validation/raster-node.mjs';
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';

const key = b => b.map(p => p.join(',')).sort().join('|');
const polysOf = path => tool.svg.convertSVGPathToPaths(path).map(r => tool.svg.getPolygonApproximation(r, 4));
const within = (polys, p) => polys.filter(poly => tool.svg.polygonContainsPoint(poly, p)).length % 2 === 1;
const MIN_SEGMENT_PX = 20;

// 缺失连通域（4 邻），按像素数降序；坐标用字形坐标（y 向上）。
export function missingSegments(original, union) {
  const seen = new Uint8Array(union.length), q = [], out = [];
  for (let i = 0; i < union.length; i++) {
    if (seen[i] || !original[i] || union[i]) continue;
    let head = 0, tail = 0; q[tail++] = i; seen[i] = 1; let x0 = 1024, x1 = 0, y0 = 1024, y1 = 0;
    while (head < tail) {const p = q[head++], x = p % 1024, y = (p / 1024) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const n of [x > 0 ? p - 1 : -1, x < 1023 ? p + 1 : -1, p >= 1024 ? p - 1024 : -1, p + 1024 < union.length ? p + 1024 : -1]) if (n >= 0 && !seen[n] && original[n] && !union[n]) {seen[n] = 1; q[tail++] = n;}}
    if (tail >= MIN_SEGMENT_PX) out.push({px: tail, box: [x0, 900 - y1 - 1, x1 + 1, 900 - y0]});
  }
  return out.sort((a, b) => b.px - a.px);
}

export function repairCompositeMissing(input, candidate, metrics, {budget = 120} = {}) {
  if (candidate.raw?.length !== candidate.glyph.strokes.length || (metrics.missing_px ?? 0) < MIN_SEGMENT_PX) return null;
  const original = rasterize([candidate.path], 1024), cache = new Map();
  const polys = path => {if (!cache.has(path)) cache.set(path, polysOf(path)); return cache.get(path);};
  const segments = missingSegments(original, rasterize(candidate.glyph.strokes, 1024));
  if (!segments.length) return null;
  const candidates = [];
  for (const seg of segments.slice(0, 2)) {
    const [x0, y0, x1, y1] = seg.box, pad = 10;
    const near = candidate.bridges.filter(b => b.every(p => p[0] >= x0 - pad && p[0] <= x1 + pad && p[1] >= y0 - pad && p[1] <= y1 + pad));
    for (const b of near) candidates.push([b]);
    for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) candidates.push([near[i], near[j]]);
  }
  // 换桥：围住面的那条桥往往同时隔着两笔（删了就并笔）。把它换成「原桥的一个端点 ↔ 面附近的原生端点（角点或非角点，60 单位内）」的新桥，
  // 让面落到所属笔那一侧；也枚举单纯补桥与删桥＋补桥。
  const endpoints = endpointsFor(input).endpoints, existing = new Set(candidate.bridges.map(key));
  for (const seg of segments.slice(0, 2)) {
    const [x0, y0, x1, y1] = seg.box, pad = 60;
    const nearPts = endpoints.filter(e => e.point[0] >= x0 - pad && e.point[0] <= x1 + pad && e.point[1] >= y0 - pad && e.point[1] <= y1 + pad).map(e => e.point);
    const faceBridges = candidates.filter(c => Array.isArray(c) && c.length === 1).map(c => c[0]).filter(b => b.every(p => p[0] >= x0 - 10 && p[0] <= x1 + 10 && p[1] >= y0 - 10 && p[1] <= y1 + 10));
    for (const b of faceBridges) for (const end of b) for (const q of nearPts) {
      if (q === end || Math.hypot(q[0] - end[0], q[1] - end[1]) < 4) continue;
      const nb = [end, q];if (existing.has(key(nb))) continue;
      candidates.push({remove: b, add: nb});
    }
    const adds = [];
    for (let i = 0; i < nearPts.length; i++) for (let j = i + 1; j < nearPts.length; j++) {const b = [nearPts[i], nearPts[j]];if (existing.has(key(b))) continue;const L = Math.hypot(b[0][0] - b[1][0], b[0][1] - b[1][1]);if (L >= 4 && L <= 160) adds.push(b);}
    for (const b of adds.slice(0, 12)) candidates.push({add: b});
  }
  const seen = new Set();let attempts = 0, best = null;
  // Use the nearest original centreline to disambiguate which side owns the missing ink.
  const owners = segments.map(({box:[x0,y0,x1,y1]}) => {
    const point = [(x0+x1)/2, (y0+y1)/2];
    const distance = line => Math.min(...line.slice(1).map(([x,y],i) => {
      const [a,b] = line[i], dx=x-a, dy=y-b;
      const t = Math.max(0, Math.min(1, ((point[0]-a)*dx + (point[1]-b)*dy)/(dx*dx+dy*dy || 1)));
      return Math.hypot(point[0]-a-t*dx, point[1]-b-t*dy);
    }));
    const distances = candidate.glyph.medians.map(line => line?.length >= 2 ? distance(line) : Infinity);
    return {point, slot:distances.indexOf(Math.min(...distances))};
  });
  // A bridge can coincide with the chord of an original Bézier on the ink boundary.
  // Restore that curve on its owner before trying cuts that could move the face to a neighbour.
  const originalCurves = new Map(tool.svg.convertSVGPathToPaths(input.path).flat()
    .filter(edge => edge.control).map(edge => [key([edge.start,edge.end]), edge.control]));
  for (const {point,slot} of owners) {
    const region = candidate.order[slot];
    const paths = tool.svg.convertSVGPathToPaths(candidate.raw[region]);
    for (const ring of paths) for (const edge of ring) {
      if (edge.control) continue;
      const chord = [edge.start,edge.end], id = key(chord), control = originalCurves.get(id);
      if (!control || !existing.has(id)) continue;
      edge.control = control;
      const outline = tool.svg.convertPathsToSVGPath(paths);
      delete edge.control;
      if (!within(polys(outline),point)) continue;
      const strokes = [...candidate.glyph.strokes];
      strokes[slot] = outline;
      const measured = measure(strokes,original,candidate.glyph.medians,1024);
      if (measured.missing_px>3 || measured.overflow_px>3 ||
          measured.fragmented_strokes.length || measured.empty_strokes.length) continue;
      const raw=[...candidate.raw], regions=[...candidate.strokes];
      raw[region]=outline; regions[region]=outline;
      return {result:{raw,strokes:regions,medians:candidate.medians,preserve_bridges:candidate.preserve_bridges},
        glyph:{...candidate.glyph,strokes}, bridges:candidate.bridges, order:candidate.order,
        reversed:candidate.reversed, restored_curve:chord, removed:[], added:[], metrics:measured, attempts:1};
    }
  }
  const evaluate = result => {
    const order = [], reversed = [], claimed = new Set();
    const distance = (a,b) => Math.hypot(a[0]-b[0], a[1]-b[1]);
    for (const line of candidate.glyph.medians) {
      if (!line?.length) return null;
      const ranked = result.raw.map((path, region) => ({
        region, hits: line.filter(p => within(polys(path), p)).length,
      })).sort((a,b) => b.hits-a.hits);
      const {region, hits} = ranked[0];
      if (hits < line.length / 2 || hits === ranked[1]?.hits || claimed.has(region)) return null;
      claimed.add(region);
      order.push(region);
      const traced = result.medians[region];
      const direct = distance(line[0], traced[0]) + distance(line.at(-1), traced.at(-1));
      const reverse = distance(line[0], traced.at(-1)) + distance(line.at(-1), traced[0]);
      reversed[region] = reverse < direct;
    }
    const glyph = {char:candidate.char, strokes:order.map(i => result.strokes[i]),
      medians:order.map(i => reversed[i] ? [...result.medians[i]].reverse() : result.medians[i])};
    const measured = measure(glyph.strokes, original, glyph.medians, 1024);
    if (measured.fragmented_strokes.length || measured.empty_strokes.length ||
        measured.overflow_px > 3 || measured.missing_px >= metrics.missing_px) return null;
    return {order, reversed, glyph, metrics:measured};
  };
  for (const combo of candidates) {
    if (attempts >= budget) break;
    const removal = Array.isArray(combo) ? combo : [combo.remove].filter(Boolean), addition = Array.isArray(combo) ? [] : [combo.add].filter(Boolean);
    const remove = new Set(removal.map(key)), bridges = [...candidate.bridges.filter(b => !remove.has(key(b))), ...addition];
    const sig = bridges.map(key).sort().join(';');if (seen.has(sig)) continue;seen.add(sig);attempts++;
    let result;try {result = extract({...input, preserve_bridges: candidate.preserve_bridges?.filter(b => bridges.some(c => key(c) === key(b)))}, bridges);} catch {continue;}
    if (result.raw.length !== candidate.glyph.strokes.length || result.log.some(l => l.cls === 'error') || result.medians.some(m => !m)) continue;
    const trial = evaluate(result);
    if (trial && (!best || trial.metrics.missing_px < best.metrics.missing_px)) {best = {bridges, result, ...trial, removed: removal, added: addition, segments};if (trial.metrics.missing_px <= 3) break;}
  }
  return best ? {...best, attempts, added: best.added ?? []} : {resolved: false, attempts, segments, candidates: candidates.length};
}
