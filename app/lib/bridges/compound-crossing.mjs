// A horizontal band split across three slots: the left arm follows an adjacent
// stroke, the crossing stroke owns the middle, and the horizontal owns the right arm.
import { tool } from '../../../scripts/upstream-vector-validation/tool.mjs';
import { extract } from '../bridge-core.mjs';
import { bandOwnedBy, containsPoint } from './crossing-bands.mjs';
import { bridgeKey, distance } from './shared.mjs';
import { crossingAudits } from './crossing-audit.mjs';
import { pathKey } from './region-identity.mjs';

const owners = (paths, p) => paths.flatMap((s, i) => (containsPoint(s, p) ? [i] : []));
const midpoint = (a, b) => a.map((v, k) => (v + b[k]) / 2);
const horizontal = (edge, y) =>
  !edge.control && Math.abs(edge.start[1] - y) < 0.1 && Math.abs(edge.end[1] - y) < 0.1;
const leftmost = (edge) => (edge.start[0] < edge.end[0] ? edge.start : edge.end);
const rightmost = (edge) => (edge.start[0] > edge.end[0] ? edge.start : edge.end);

export function repairCompoundCrossing(input, entry, state, locked) {
  if (state.raw.length !== entry.count) return null;
  const sides = state.bridges
    .map((b) => [...b].sort((a, b) => b[1] - a[1]))
    .filter(([a, b]) => a[1] - b[1] >= 18 && a[1] - b[1] <= 85 && Math.abs(a[0] - b[0]) <= a[1] - b[1]);
  for (const [lt, lb] of sides)
    for (const [rt, rb] of sides) {
      const width = rt[0] - lt[0],
        height = rt[1] - rb[1];
      if (
        width < 22 ||
        width > 140 ||
        Math.abs(lt[1] - rt[1]) > 0.1 ||
        lb[1] > rb[1] + 0.1 ||
        rb[1] - lb[1] > height
      )
        continue;
      const top = midpoint(lt, rt),
        slope = (rt[0] - rb[0]) / height;
      const center = [top[0] - (slope * height) / 2, top[1] - height / 2];
      const probes = [
        [center[0] - width / 2 - 20, center[1]],
        [center[0] + width / 2 + 20, center[1]],
        [top[0] + slope * 16, top[1] + 16],
        [top[0] - slope * (height + 16), rb[1] - 16],
        center
      ];
      const before = probes.map((p) => owners(state.raw, p));
      if (before.some((o) => o.length !== 1)) continue;
      const [left, right, stem, below, middle] = before.map((o) => o[0]);
      if (stem !== below || stem !== middle || new Set([left, right, stem]).size !== 3) continue;
      const slots = [left, right, stem].map((j) => state.order.indexOf(j));
      if (slots.some((i) => i < 0 || locked.has(i))) continue;
      const [donor, bar] = slots.map((i) => entry.sequence[i][0]);
      if (!((donor === '撇' && bar === '横') || (donor === '竖' && bar === '横折钩'))) continue;
      const edges = tool.svg.convertSVGPathToPaths(state.raw[left]).flat();
      const cap = edges.find(
        (e) => horizontal(e, lt[1]) && distance(rightmost(e), lt) < 0.1 && lt[0] - leftmost(e)[0] > 80
      );
      const base = edges.find(
        (e) => horizontal(e, rb[1]) && rightmost(e)[0] <= lt[0] + 2 && distance(e.start, e.end) > 70
      );
      if (!cap || !base) continue;
      const added = [
        [lt, rt],
        [rightmost(base), rb]
      ];
      if (donor === '竖') {
        if (distance(leftmost(cap), leftmost(base)) > height * 1.6) continue;
        added.push([leftmost(cap), leftmost(base)]);
      }
      if (added.some((b) => state.bridges.some((c) => bridgeKey(c) === bridgeKey(b)))) continue;
      const bridges = [...state.bridges, ...added],
        result = extract(input, bridges);
      if (
        result.raw.length !== entry.count ||
        result.log.some((e) => e.cls === 'error') ||
        result.medians.some((m) => !m)
      )
        continue;
      const after = probes.map((p) => owners(result.raw, p));
      if (after.slice(0, 4).some((o) => o.length !== 1) || after[4].length !== 2) continue;
      const h = after[0][0],
        v = after[2][0];
      if (h === v || after[1][0] !== h || after[3][0] !== v || ![h, v].every((j) => after[4].includes(j))) continue;
      const keys = result.raw.map(pathKey);
      const order = state.order.map((j, i) =>
        i === slots[1] ? h : i === slots[2] ? v : i === slots[0] ? -1 : keys.indexOf(pathKey(state.raw[j]))
      );
      if (order.filter((j) => j < 0).length !== 1) continue;
      order[slots[0]] = keys.findIndex((_, j) => !order.includes(j));
      if (order.includes(-1) || new Set(order).size !== entry.count) continue;
      // Keep every sampled part of the old strokes outside the horizontal band.
      // This includes the fold on the far end of a frame and the diagonal's tail.
      const final = order.map((j) => result.raw[j]);
      const previous = state.order.map((j) => state.raw[j]);
      const lost = slots.some((slot) =>
        state.lines[slot].some(
          (p) =>
            (p[1] > rt[1] + height || p[1] < rb[1] - height) &&
            containsPoint(previous[slot], p) &&
            !containsPoint(final[slot], p)
        )
      );
      if (lost) continue;
      // 轮廓定出的交点可能落在引导线之外。对已有正确带逐点保留原笔号。
      const displaced = state.bands.some(
        (b) =>
          bandOwnedBy(b, previous, containsPoint) &&
          Object.values(b.probes).some((p) => owners(previous, p).join(',') !== owners(final, p).join(','))
      );
      if (displaced) continue;
      const oldCrossings = crossingAudits(state.guide, previous).filter(
        (a) => a.ok && a.strokes.some((slot) => slots.includes(slot))
      );
      if (oldCrossings.length) {
        const kept = new Set(
          crossingAudits(state.guide, final)
            .filter((a) => a.ok)
            .map((a) => a.strokes.join(','))
        );
        if (oldCrossings.some((a) => !kept.has(a.strokes.join(',')))) continue;
      }
      const band = { connectors: added.slice(0, 2), probes: { center }, width, height };
      return { result, bridges, order, slots, band };
    }
  return null;
}
