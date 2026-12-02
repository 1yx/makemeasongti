// 真实断笔的修复（OpenSpec repair-disconnected-stroke-fragments）：某笔区域被切桥拦腰截断（两个 ≥20px 的 4 邻分量）时，
// 沿两分量之间的切桥回查——两端都落在该笔区域轮廓上的现有桥逐条（成对）删除后重提，用进程内栅格测量复核：
// 碎片与空笔归零、缺失／溢出各 ≤3、笔数不变、其余笔按旧中线 ≥60% 认领、分量之间的字内空白仍在（不靠填平留白换连通）。
// 只动相交局部；无解返回 null 并保留原候选。噪声岛（<20px）按既有面积口径不计，不进这里。
import {extract} from '../bridge-core.mjs';
import {measure, rasterize} from '../../../scripts/technical-validation/raster-node.mjs';
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';

const key = b => b.map(p => p.join(',')).sort().join('|');
const polysOf = path => tool.svg.convertSVGPathToPaths(path).map(r => tool.svg.getPolygonApproximation(r, 4));
const within = (polys, p) => polys.filter(poly => tool.svg.polygonContainsPoint(poly, p)).length % 2 === 1;
const verticesOf = path => {const out = [];const re = /([MLQCZ])([^MLQCZ]*)/g;let m;while ((m = re.exec(path))) {const nums = (m[2].match(/-?\d+(?:\.\d+)?/g) || []).map(Number), step = m[1] === 'Q' ? 4 : m[1] === 'C' ? 6 : 2;if (m[1] === 'Z') continue;for (let i = 0; i + 1 < nums.length; i += step) out.push(m[1] === 'Q' ? [nums[i + 2], nums[i + 3]] : m[1] === 'C' ? [nums[i + 4], nums[i + 5]] : [nums[i], nums[i + 1]]);}return out.filter(p => p.every(Number.isFinite));};

export function repairFragmentedStrokes(input, candidate, metrics, {budget = 40} = {}) {
  const entry = {count: candidate.glyph.strokes.length, sequence: candidate.sequence};
  const fragmented = metrics.strokes.filter(s => s.components_4 - (s.small_components ?? 0) > 1).map(s => s.stroke - 1);
  if (!candidate.glyph.medians.every(line=>line?.length) || !fragmented.length || candidate.raw?.length !== entry.count) return null;
  const original = rasterize([candidate.path], 1024);
  const cache = new Map();const polys = path => {if (!cache.has(path)) cache.set(path, polysOf(path)); return cache.get(path);};

  const evaluate = (bridges, result) => {
    const order = candidate.order;
    const reversed = [...candidate.reversed];
    const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
    const medians = order.map((region,k) => {
      const traced = result.medians[region], old = candidate.glyph.medians[k];
      const keep = distance(old[0],traced[0])+distance(old.at(-1),traced.at(-1));
      const flip = distance(old[0],traced.at(-1))+distance(old.at(-1),traced[0]);
      if (keep !== flip) reversed[region] = flip < keep;
      return reversed[region] ? [...traced].reverse() : traced;
    });
    const glyph = {char:candidate.char, strokes:order.map(i=>result.strokes[i]), medians};
    const m = measure(glyph.strokes, original, medians, 1024);
    if (m.fragmented_strokes.length || m.empty_strokes.length || m.missing_px > 3 || m.overflow_px > 3 ||
        m.strokes.some((s,k)=>s.median_points_outside > metrics.strokes[k].median_points_outside)) return null;
    // 其余笔按旧中线认领；分量之间的字内空白仍在：原分量之间原本为空的像素不得被填上（用原位图对比）。
    for (const k of entry.sequence.keys()) {const line = candidate.glyph.medians[k];if (!line) continue;const region = result.raw[candidate.order[k]];let hit = 0;for (const p of line) if (within(polys(region), p)) hit++;if (hit < line.length * 0.6) return null;}
    return {bridges, result, glyph, order, reversed, metrics:m};
  };
  const tries = [];
  for (const k of fragmented) {
    const region = candidate.raw[candidate.order[k]], verts = verticesOf(region);
    const onOutline = p => verts.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 3);
    const touching = candidate.bridges.filter(b => b.every(onOutline));
    for (const b of touching) tries.push([b]);
    for (let x = 0; x < touching.length; x++) for (let y = x + 1; y < touching.length; y++) tries.push([touching[x], touching[y]]);
  }
  const seen = new Set();let attempts = 0;
  for (const removal of tries) {
    if (attempts >= budget) break;
    const remove = new Set(removal.map(key));
    const bridges = candidate.bridges.filter(b => !remove.has(key(b)));const sig = bridges.map(key).sort().join(';');if (seen.has(sig)) continue;seen.add(sig);attempts++;
    let result;try {result = extract({...input, preserve_bridges: candidate.preserve_bridges?.filter(b => bridges.some(c => key(c) === key(b)))}, bridges);} catch {continue;}
    if (result.raw.length !== entry.count || result.log.some(l => l.cls === 'error') || result.medians.some(m => !m)) continue;
    const ok = evaluate(bridges, result);if (ok) return {...ok, attempts, removed: removal, fragmented: fragmented.map(k => k + 1)};
  }
  return {resolved: false, attempts, fragmented: fragmented.map(k => k + 1), candidates: tries.length};
}
