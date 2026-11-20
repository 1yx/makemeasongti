import {endpointsFor, extract} from '../bridge-core.mjs';
import {bounds, bridgeKey, distance} from './shared.mjs';

export function applyFallingHook(input, bridges, entry) {
  const [first, second] = entry.sequence.map(([feature]) => feature);
  if (first !== '撇' || !['横折钩', '横折弯钩'].includes(second)) return null;

  const {endpoints, bridges: native} = endpointsFor(input);
  const [left, bottom, right, top] = bounds(endpoints.map(e => e.point));
  const height = top - bottom;
  const width = right - left;
  const oldCut = native.find(([a, b]) => Math.min(a[1], b[1]) > top - height * 0.14 &&
    Math.abs(a[0] - b[0]) >= 35 && Math.abs(a[1] - b[1]) <= Math.abs(a[0] - b[0]) / 2 &&
    Math.min(a[0], b[0]) > left + width / 2);
  if (!oldCut) return null;

  const [stemX] = bounds(oldCut);
  const upper = endpoints.filter(({point: [x, y]}) => x < stemX - width * 0.15 && y > top - height * 0.15);
  const retained = entry.count === 2 && input.contours?.length === 1 ? []
    : bridges.filter(bridge => bridgeKey(bridge) !== bridgeKey(oldCut));
  for (const {point: a, corner} of upper) {
    if (!corner) continue;
    for (const {point: b} of upper) {
      const dx = a[0] - b[0], dy = a[1] - b[1];
      if (dx < 3 || dx > 30 || dy < 18 || dy > 55 || dx > dy) continue;
      const bridge = [a, b];
      const combined = [...retained.filter(cut => bridgeKey(cut) !== bridgeKey(bridge)), bridge];
      let result;
      try {result = extract(input, combined);} catch {continue;}
      if (result.raw.length !== entry.count || result.medians.some(m => !m) || result.log.some(l => l.cls === 'error')) continue;

      // 撇从切口左侧落下，折钩从切口起笔，先横向右走再下折。
      const topEnds = result.medians.map(m => m[0][1] >= m.at(-1)[1] ? m : [...m].reverse());
      const falling = topEnds.findIndex(m => m[0][0] < b[0] && m[0][1] > b[1] &&
        m.at(-1)[0] < m[0][0] && m[0][1] - m.at(-1)[1] > height / 2);
      const hook = topEnds.findIndex(m => [m, [...m].reverse()].some(points =>
        distance(points[0], b) < 42 && points.some(([x, y]) => x >= stemX - 24 && y > b[1]) &&
        points[0][1] - points.at(-1)[1] > height / 2));
      if (falling >= 0 && hook >= 0 && falling !== hook) return {bridges: combined, result};
    }
  }
  return null;
}
