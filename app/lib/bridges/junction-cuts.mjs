// 交点处的原生切刀几何（OpenSpec complete-stroke-junction-cuts）：三条原生切刀围成的三角与其位置、未被采用的原生凹角端点对、
// 跨过已切交点的长桥。只做判定与枚举，供 draft-diff.mjs／survey-junction-blocks.mjs 量测，以及 generate.mjs 的三道守卫使用。
import {distance} from './shared.mjs';
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';

const MATCH = 1.5;
export const near = (a, b) => distance(a, b) < MATCH;
const sharedEndpoint = (a, b) => a.find(p => b.some(q => near(p, q))) ?? null;
// 同一条桥（端点相等，不分方向）。
export const sameBridge = (a, b) => near(a[0], b[0]) && near(a[1], b[1]) || near(a[0], b[1]) && near(a[1], b[0]);
const contains = (set, b) => set.some(x => sameBridge(x, b));
export const length = b => distance(b[0], b[1]);

// 三条原生切刀两两共端点、三个端点互不相同即三角；边长与面积设上下限，只取交点处的小块。
export function nativeTriangles(native, {maxSide = 110, minArea = 20} = {}) {
  const out = [];
  for (let i = 0; i < native.length; i++) for (let j = i + 1; j < native.length; j++) for (let k = j + 1; k < native.length; k++) {
    const [a, b, c] = [native[i], native[j], native[k]];
    const sab = sharedEndpoint(a, b), sbc = sharedEndpoint(b, c), sca = sharedEndpoint(c, a);
    if (!sab || !sbc || !sca || near(sab, sbc) || near(sab, sca) || near(sbc, sca)) continue;
    const P = sab, R = sbc, Q = sca;
    const sides = [distance(P, Q), distance(P, R), distance(Q, R)];
    if (Math.max(...sides) > maxSide) continue;
    const area = Math.abs((Q[0] - P[0]) * (R[1] - P[1]) - (R[0] - P[0]) * (Q[1] - P[1])) / 2;
    if (area < minArea) continue;
    out.push({P, Q, R, sides, area, centroid: [(P[0] + Q[0] + R[0]) / 3, (P[1] + Q[1] + R[1]) / 3], cuts: [a, b, c]});
  }
  return out;
}

// 三角旁的笔：三角外 6–14 单位一圈探测点的归属（一基笔号）。owner(point) 由调用方给（栅格标签图或多边形）。
export function adjacentStrokes(t, owner) {
  const {centroid: c, P, Q, R} = t, owners = new Set();
  const radius = Math.max(...t.sides) / 2 + 14;
  const inside = p => [[P, Q], [Q, R], [R, P]].every(([a, b]) => ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) * ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) > 0);
  for (let i = 0; i < 72; i++) {
    const ang = i * Math.PI / 36;
    for (const r of [radius - 8, radius]) {
      const p = [c[0] + r * Math.cos(ang), c[1] + r * Math.sin(ang)];
      if (inside(p)) continue;
      const o = owner(p);
      if (o > 0) owners.add(o);
    }
  }
  return [...owners];
}

export const isVerticalName = name => name.startsWith('竖');
export const isSlantedName = name => name.startsWith('撇') || name.startsWith('捺');

// 三角的位置：旁有竖类笔与斜笔时，按竖的起笔与斜笔的关系分。
//   亻肩            竖与斜（撇）同属一个名为 亻 的部件节点（含 府 俯 这类嵌在别的部件里的单人旁）——「竖挂在撇上」
//   竖挂斜（非亻）  竖的起笔在斜笔中线之下、同一部件（不是亻）
//   竖尖伸出斜笔    竖的起笔在斜笔中线之上（撇×竖起笔：还 遂 一类）
//   骑线／其它
// strokeNode：一基笔号 → 部件叶节点名（stroke-prior.mjs 的 strokeNodes），没有就传 null。
export function trianglePosition({names, adjacent, medians, strokeNode = null}) {
  const verticals = adjacent.filter(k => isVerticalName(names[k - 1]));
  const slanted = adjacent.filter(k => isSlantedName(names[k - 1]));
  if (!verticals.length || !slanted.length) return {kind: '其它', vertical: null, slanted: null, dy: null};
  const node = k => strokeNode?.[k - 1] ?? null;
  const ren = verticals.find(v => slanted.some(s => node(v) && node(v) === node(s) && /亻|⺅|rén|人/.test(node(v))));
  const pick = (v, s) => {
    const start = medians[v - 1]?.[0], line = medians[s - 1];
    let best = null, bd = Infinity;
    if (start && line?.length) for (let i = 0; i < line.length - 1; i++) for (let f = 0; f <= 1; f += 0.1) {
      const p = [line[i][0] + (line[i + 1][0] - line[i][0]) * f, line[i][1] + (line[i + 1][1] - line[i][1]) * f];
      const d = distance(p, start);
      if (d < bd) { bd = d; best = p; }
    }
    return {dy: best ? start[1] - best[1] : null};
  };
  if (ren) { const s = slanted.find(x => node(x) === node(ren)) ?? slanted[0]; return {kind: '亻肩', vertical: ren, slanted: s, ...pick(ren, s)}; }
  const sameComponent = verticals.find(v => slanted.find(s => node(v) && node(v) === node(s)));
  const v = sameComponent ?? verticals[0], s = sameComponent ? slanted.find(x => node(x) === node(sameComponent)) : slanted[0];
  const {dy} = pick(v, s);
  const kind = dy === null ? '其它' : dy < -15 ? '竖挂斜（非亻）' : dy > 15 ? '竖尖伸出斜笔' : '骑线';
  return {kind, vertical: v, slanted: s, dy};
}

// 未被采用的原生凹角端点对：两端都是凹角端点、没有任何原生桥经过、相距不超过 maxDistance。
export function unusedCornerPairs(endpoints, native, {maxDistance = 60} = {}) {
  const used = new Set(native.flat().map(p => p.map(v => v.toFixed(3)).join(',')));
  const key = p => p.map(v => v.toFixed(3)).join(',');
  const free = endpoints.filter(e => e.corner && !used.has(key(e.point)));
  const out = [];
  for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) {
    const d = distance(free[i].point, free[j].point);
    if (d > maxDistance || d < 4) continue;
    out.push({pair: [free[i].point, free[j].point], length: d});
  }
  return out;
}

// 原生端点簇：40 单位内聚为一簇（并查集），簇号以簇内第一个端点为准。
export function endpointClusters(native, radius = 40) {
  const pts = native.flat();
  const parent = pts.map((_, i) => i);
  const find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) if (distance(pts[i], pts[j]) < radius) parent[find(i)] = find(j);
  return p => { const k = pts.findIndex(q => distance(p, q) < radius); return k < 0 ? null : find(k); };
}

// 跨过已切交点的长桥：后加桥的一端是 ≥2 条仍保留的原生切刀的公共端点，另一端落在别的端点簇（或原生端点之外）。
// 返回 {bridge, junction, natives（共端点的原生切刀）, longest, shortest, length, ratio}；ratio＝桥长／较短的原生切刀。
export function longBridgesOverCutJunction(bridges, native) {
  const kept = native.filter(n => contains(bridges, n));
  const clusterOf = endpointClusters(native);
  const out = [];
  for (const b of bridges) {
    if (contains(native, b)) continue;
    for (const end of b) {
      const shared = kept.filter(n => n.some(p => near(p, end)));
      if (shared.length < 2) continue;
      const other = b[0] === end ? b[1] : b[0];
      const ca = clusterOf(end), cb = clusterOf(other);
      if (ca !== null && cb !== null && ca === cb) continue;
      const lens = shared.map(length).sort((x, y) => x - y);
      out.push({bridge: b, junction: end, other, natives: shared, shortest: lens[0], longest: lens.at(-1), length: length(b), ratio: length(b) / lens[0]});
    }
  }
  return out;
}

// 轮廓路径的线段（多边形逼近）。
const segments = path => tool.svg.convertSVGPathToPaths(path).flatMap(ring => tool.svg.getPolygonApproximation(ring, 2).map((p, i, poly) => [p, poly[(i + 1) % poly.length]]));
// 点到轮廓边的距离不超过 tolerance。
export const pointNearPath = (path, point, tolerance = 3) => segments(path).some(([a, b]) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(point[0] - (a[0] + dx * t), point[1] - (a[1] + dy * t)) <= tolerance;
});
// 两个区域相接：一个的某个顶点落在另一个的边上（≤2 单位）。
export const pathsTouch = (a, b) => segments(a).some(([p]) => pointNearPath(b, p, 2)) || segments(b).some(([p]) => pointNearPath(a, p, 2));
