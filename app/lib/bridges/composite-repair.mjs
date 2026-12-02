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

export function repairCompositeMissing(input, candidate, metrics, {budget = 60} = {}) {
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
  // 补桥：删桥若把两笔并成一笔（桥同时隔着两笔与一个面），改为从原生端点里取两端落在面附近的桥补上（把面挂回所属笔），与删桥组合枚举。
  const endpoints = endpointsFor(input).endpoints, existing = new Set(candidate.bridges.map(key));
  for (const seg of segments.slice(0, 2)) {
    const [x0, y0, x1, y1] = seg.box, pad = 10;
    const pts = endpoints.filter(e => e.corner && e.point[0] >= x0 - pad && e.point[0] <= x1 + pad && e.point[1] >= y0 - pad && e.point[1] <= y1 + pad);
    const adds = [];
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {const b = [pts[i].point, pts[j].point];if (existing.has(key(b))) continue;const L = Math.hypot(b[0][0] - b[1][0], b[0][1] - b[1][1]);if (L >= 4 && L <= 160) adds.push(b);}
    for (const b of adds) candidates.push({add: b});
    for (const b of adds.slice(0, 8)) for (const r of candidates.filter(c => Array.isArray(c) && c.length === 1).slice(0, 6)) candidates.push({add: b, remove: r[0]});
  }
  const seen = new Set();let attempts = 0, best = null;
  const evaluate = (bridges, result) => {
    const strokes = candidate.order.map(i => result.strokes[i]);
    const lines = result.medians.map((_, k) => {const m = result.medians[candidate.order[k]];return candidate.reversed[candidate.order[k]] && m ? [...m].reverse() : m;});
    const m = measure(strokes, original, lines, 1024);
    if (m.fragmented_strokes.length || m.empty_strokes.length || m.overflow_px > 3 || m.missing_px >= metrics.missing_px) return null;
    for (const k of candidate.sequence.keys()) {const line = candidate.glyph.medians[k];if (!line) continue;let hit = 0;for (const p of line) if (within(polys(result.raw[candidate.order[k]]), p)) hit++;if (hit < line.length * 0.6) return null;}
    return m;
  };
  for (const combo of candidates) {
    if (attempts >= budget) break;
    const removal = Array.isArray(combo) ? combo : [combo.remove].filter(Boolean), addition = Array.isArray(combo) ? [] : [combo.add].filter(Boolean);
    const remove = new Set(removal.map(key)), bridges = [...candidate.bridges.filter(b => !remove.has(key(b))), ...addition];
    const sig = bridges.map(key).sort().join(';');if (seen.has(sig)) continue;seen.add(sig);attempts++;
    let result;try {result = extract({...input, preserve_bridges: candidate.preserve_bridges?.filter(b => bridges.some(c => key(c) === key(b)))}, bridges);} catch {continue;}
    if (result.raw.length !== candidate.glyph.strokes.length || result.log.some(l => l.cls === 'error') || result.medians.some(m => !m)) continue;
    const m = evaluate(bridges, result);
    if (m && (!best || m.missing_px < best.metrics.missing_px)) {best = {bridges, result, metrics: m, removed: removal, added: addition, segments};if (m.missing_px <= 3) break;}
  }
  return best ? {...best, attempts, added: best.added ?? []} : {resolved: false, attempts, segments, candidates: candidates.length};
}
