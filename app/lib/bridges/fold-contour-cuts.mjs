// 同一部件在压缩、伸展或衬线略变时，按轮廓分别匹配切刀端点。
// 孔洞不会和邻孔交换端点；同一轮廓上的不同端点必须一一对应并保持循环次序。
import { tool } from '../../../scripts/upstream-vector-validation/tool.mjs';
import { bounds, distance, fit } from './shared.mjs';

const segments = (path) => tool.svg.convertSVGPathToPaths(path)[0];
const unit = (a, b) => {
  const l = distance(a, b) || 1;
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
};
function vertices(path) {
  const ring = segments(path);
  return ring.map((edge, i) => {
    const prev = ring[(i + ring.length - 1) % ring.length];
    return {
      p: edge.start,
      incoming: unit(prev.control || prev.start, edge.start),
      outgoing: unit(edge.start, edge.control || edge.end)
    };
  });
}
export function foldedContourCuts(template, scope) {
  if (
    !scope ||
    !template.contours?.length ||
    !template.fallingTurns?.length ||
    template.contours.length !== scope.input.contours?.length
  )
    return null;
  const target = scope.input.contours.map(vertices);
  const ends = new Set(template.bridges.flat().map((p) => p.join(',')));
  const endpointKeys = new Set(scope.endpoints.map((e) => e.point.join(',')));
  const used = new Set(),
    mapped = new Map();
  for (const path of template.contours) {
    const src = vertices(path),
      box = bounds(src.map((v) => v.p)),
      local = src.filter((v) => ends.has(v.p.join(',')));
    if (!local.length) continue;
    const targetBox = fit([box.slice(0, 2), box.slice(2)], template.box, scope.box);
    const options = target
      .map((ring, index) => {
        const b = bounds(ring.map((v) => v.p));
        return { index, b, cost: distance(b.slice(0, 2), targetBox[0]) + distance(b.slice(2), targetBox[1]) };
      })
      .sort((a, b) => a.cost - b.cost);
    const { index, b } = options[0];
    if (used.has(index)) return null;
    used.add(index);
    const ring = target[index].filter((v) => endpointKeys.has(v.p.join(',')));
    if (local.length > ring.length) return null;
    const guide = fit(
      local.map((v) => v.p),
      box,
      b
    );
    const costs = local.map((v, i) =>
      ring.map(
        (t) => distance(guide[i], t.p) + 16 * (distance(t.incoming, v.incoming) + distance(t.outgoing, v.outgoing))
      )
    );
    const order = cyclicAssignment(costs);
    if (!order || order.some((j, i) => distance(guide[i], ring[j].p) > distance(b.slice(0, 2), b.slice(2)) * 0.16))
      return null;
    local.forEach((v, i) => mapped.set(v.p.join(','), ring[order[i]].p));
  }
  const cuts = template.bridges.map((b) => b.map((p) => mapped.get(p.join(','))));
  return cuts.every((b) => b.every(Boolean)) ? cuts : null;
}

function cyclicAssignment(costs) {
  const n = costs[0].length;
  let best = null,
    bestCost = Infinity;
  for (let start = 0; start < n; start++) {
    if (costs[0][start] >= bestCost) continue;
    let prev = Array(n).fill(Infinity);
    prev[0] = costs[0][start];
    const parents = [];
    for (let i = 1; i < costs.length; i++) {
      let min = Infinity,
        k = -1;
      const row = Array(n).fill(Infinity),
        back = [];
      for (let j = 1; j < n; j++) {
        if (prev[j - 1] < min) {
          min = prev[j - 1];
          k = j - 1;
        }
        row[j] = min + costs[i][(start + j) % n];
        back[j] = k;
      }
      prev = row;
      parents[i] = back;
    }
    const total = Math.min(...prev);
    if (total >= bestCost) continue;
    bestCost = total;
    let j = prev.indexOf(total);
    best = [];
    for (let i = costs.length - 1; i >= 0; i--) {
      best[i] = (start + j) % n;
      if (i) j = parents[i][j];
    }
  }
  return best;
}

// 横撇的转角衬尖可把骨架吸向轮廓边缘。按下降段的水平截面取笔身中心，
// 用中间两截的走向外推转角，再接回原有的横起笔。
export function centerFallingTurn(path, line) {
  const turn = line.reduce((i, p, j) => (p[0] > line[i][0] ? j : i), 0);
  if (turn < 1 || turn >= line.length - 1) return null;
  const rings = tool.svg.convertSVGPathToPaths(path).map((r) => tool.svg.getPolygonApproximation(r, 2));
  const at = (y) => {
    const xs = [];
    for (const ring of rings)
      for (const [i, a] of ring.entries()) {
        const b = ring[(i + 1) % ring.length];
        if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
      }
    return xs.length === 2 ? [(xs[0] + xs[1]) / 2, y] : null;
  };
  const y = line[turn][1],
    dy = y - line.at(-1)[1];
  if (dy < 45) return null;
  const lower = [0.35, 0.55, 0.75, 0.94].map((t) => at(y - t * dy));
  if (lower.some((p) => !p) || lower[0][0] <= lower[2][0]) return null;
  const elbow = [lower[0][0] + ((lower[0][0] - lower[2][0]) * 0.35) / 0.4, y];
  if (elbow[0] < line[0][0] + 40 || elbow[0] > line[turn][0]) return null;
  const result = [...line.slice(0, turn).filter((p) => p[0] < elbow[0] - 10), elbow, ...lower, line.at(-1)];
  return result.every((p) => rings.filter((r) => tool.svg.polygonContainsPoint(r, p)).length % 2) ? result : null;
}
