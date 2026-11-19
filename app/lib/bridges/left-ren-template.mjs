import {extract, endpointsFor, validateBridges} from '../bridge-core.mjs';
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {bounds, distance, fit, bridgeKey, cloudCost} from './shared.mjs';

export function hasLeftRen(model) {
  const glyph = model?.glyph;
  return glyph?.operator === '⿰' && glyph.operandList?.[0] === '亻';
}

export function outerContour(input, slot) {
  if (!input.contours || input.contours.length < 2) return null;
  const contours = input.contours.flatMap(path => {
    const {endpoints} = endpointsFor({path});
    return endpoints.length ? [{path, endpoints, box: bounds(endpoints.map(e => e.point))}] : [];
  });
  const edge = slot === 0 ? 0 : 2;
  contours.sort((a, b) => slot === 0 ? a.box[edge] - b.box[edge] : b.box[edge] - a.box[edge]);
  const first = contours[0], opposite = slot === 0 ? 2 : 0;
  return first && contours.slice(1).some(c => slot === 0 ? c.box[opposite] > first.box[opposite] : c.box[opposite] < first.box[opposite])
    ? first : null;
}

function belongs(bridge, contour) {
  const keys = new Set(contour.endpoints.map(e => e.point.join(',')));
  return bridge.map(point => keys.has(point.join(',')));
}

function splitRen(contour, bridges) {
  const result = extract({path: contour.path, cut_style: 'straight'}, bridges);
  return result.raw.length === 2 && result.medians.every(m => m?.length >= 2)
    && !result.log.some(entry => entry.cls === 'error') ? result : null;
}

const pathKey = path => tool.svg.convertSVGPathToPaths(path).flat()
  .map(s => JSON.stringify([s.start, s.control || null, s.end])).sort().join(';');

function regionIndices(local, whole) {
  const keys = whole.raw.map(pathKey);
  const indices = local.raw.map(path => keys.indexOf(pathKey(path)));
  return indices.every(i => i >= 0) && new Set(indices).size === 2 ? indices : null;
}

export function componentBridgeTemplate(source, slot = 0) {
  const contour = outerContour(source, slot);
  if (!contour) return null;
  const bridges = source.bridges.filter(bridge => belongs(bridge, contour).every(Boolean));
  const local = bridges.length && splitRen(contour, bridges);
  const indices = local && regionIndices(local, source);
  if (!indices) return null;
  const medians = source.order.flatMap((region, slot) => indices.includes(region) ? [source.glyph.medians[slot]] : []);
  if (medians.length !== 2 || medians.some(m => m?.length < 2 || !m)) return null;
  return {box: contour.box, bridges, medians};
}

export const leftRenTemplate = componentBridgeTemplate;

export function applyComponentBridge(input, bridges, template, result) {
  try {
    const contour = outerContour(input, template.slot ?? 0);
    if (!contour || !template) return null;
    const fitted = template.bridges.map(bridge => fit(bridge, template.box, contour.box));
    const {box, endpoints} = contour;
    const scale = Math.hypot(box[2] - box[0], box[3] - box[1]);
    // 仅处理独立且对位良好的轮廓；相连部件需要各自的修正流程。
    const uniquePoints = [...new Map(endpoints.map(e => [e.point.join(','), e.point])).values()];
    const mapped = fitted.map(([start, end]) => {
      const nearby = point => uniquePoints.map(candidate => ({point: candidate, distance: distance(candidate, point)}))
        .filter(entry => entry.distance <= scale * 0.06);
      const vector = [end[0] - start[0], end[1] - start[1]];
      const pairs = nearby(start).flatMap(a => nearby(end).flatMap(b => {
        if (a.point === b.point) return [];
        const delta = [b.point[0] - a.point[0], b.point[1] - a.point[1]];
        if (distance(vector, delta) > Math.hypot(...vector) * 0.5) return [];
        return [{bridge: [a.point, b.point], score: a.distance + b.distance + distance(vector, delta)}];
      })).sort((a, b) => a.score - b.score);
      if (!pairs.length || pairs[1]?.score - pairs[0].score < scale * 0.005)
        throw Error('Uncertain bridge endpoints');
      return pairs[0].bridge;
    });
    validateBridges(mapped, endpoints);
    const local = splitRen(contour, mapped);
    if (!local) return null;
    const retained = bridges.filter(bridge => {
      const [a, b] = belongs(bridge, contour);
      if (a !== b) throw Error('Connected component boundary');
      return !a;
    });
    const combined = [...retained, ...mapped];
    const next = extract(input, combined);
    const errors = extraction => extraction.log.filter(entry => entry.cls === 'error').map(entry => entry.message);
    const previousErrors = errors(result);
    for (const error of errors(next)) {
      const index = previousErrors.indexOf(error);
      if (index < 0) return null;
      previousErrors.splice(index, 1);
    }
    if (next.medians.filter(m => !m).length > result.medians.filter(m => !m).length) return null;
    const oldKeys = new Set(bridges.map(bridgeKey));
    const unchanged = combined.length === bridges.length && combined.every(bridge => oldKeys.has(bridgeKey(bridge)));
    const final = unchanged ? result : next;
    const indices = regionIndices(local, final);
    if (!indices || indices.some(i => !final.medians[i])) return null;
    const guide = template.medians.map(median => fit(median, template.box, box));
    const score = order => order.reduce((sum, region, slot) => sum + cloudCost(guide[slot], final.medians[region]), 0);
    const swapped = [...indices].reverse();
    const forward = score(indices), backward = score(swapped);
    if (Math.min(forward, backward) > scale * 0.15 || Math.abs(forward - backward) < scale * 0.02) return null;
    const order = forward < backward ? indices : swapped;
    const reversed = order.map((region, slot) => {
      const median = final.medians[region], [a, b] = [median[0], median.at(-1)];
      const [start, end] = [guide[slot][0], guide[slot].at(-1)];
      return distance(start, a) + distance(end, b) > distance(start, b) + distance(end, a);
    });
    return {bridges: unchanged ? bridges : combined, result: final, unchanged, order, reversed, protectedPoints: new Set(uniquePoints.map(p => p.join(',')))};
  } catch { return null; }
}
