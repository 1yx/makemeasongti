import {extract, endpointsFor} from '../bridge-core.mjs';
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {bridgeKey, cloudCost} from './shared.mjs';
import * as gridTemplate from './grid-template.mjs';

// 横、竖/竖钩、撇，其后可选捺。前方允许已单独切分的笔画，如禾的平撇。
// 其他交叉形态继续走原有模板。
export function applyThreeWayCrossing(input, bridges, entry, guide, prepareGrid=true) {
  const features=entry.sequence.map(([feature])=>feature);
  const offset=features.findIndex((feature,i)=>feature==='横'&&
    ['竖','竖钩'].includes(features[i+1])&&features[i+2]==='撇');
  if(offset<0)return null;
  const [h, v, p, n] = features.slice(offset);
  if (h !== '横' || !['竖', '竖钩'].includes(v) || p !== '撇' ||
      (entry.count-offset !== 3 && (entry.count-offset !== 4 || n !== '捺')) || guide.length !== entry.count) return null;
  // A frame pierced by the vertical may add inner contours (秉).

  const [start, end] = [guide[offset+2][0], guide[offset+2].at(-1)];
  if (end[0] >= start[0] || end[1] >= start[1]) return null;
  const {endpoints, bridges: native} = endpointsFor(input);
  const corners = endpoints.filter(endpoint => endpoint.corner).map(endpoint => endpoint.point);
  const old = new Set(bridges.map(bridgeKey));
  if(offset&&prepareGrid){
    const prepared=gridTemplate.apply(input,bridges,entry,extract(input,bridges),guide,true);
    if(prepared)bridges=prepared.bridges;
  }
  let best = null;
  for (const bridge of native) {
    const [topRight, bottomRight] = [...bridge].sort((a, b) => b[1] - a[1]);
    const height = topRight[1] - bottomRight[1];
    if (height < 16 || height > 65 || Math.abs(topRight[0] - bottomRight[0]) > 8) continue;
    for (const topLeft of corners) {
      const width = topRight[0] - topLeft[0];
      if (width < 25 || width > 125 || Math.abs(topLeft[1] - topRight[1]) > 8) continue;
      for (const branch of corners) {
        if (topLeft[0] - branch[0] < 8 || topLeft[0] - branch[0] > width + 8 ||
            Math.abs(branch[1] - bottomRight[1]) > 8) continue;
        for (const lower of corners) {
          const drop = topLeft[1] - lower[1];
          if (Math.abs(lower[0] - topLeft[0]) > 8 || drop < height * 1.5 || drop > height * 8) continue;
          const junction = [topRight, bottomRight, topLeft, branch, lower].map(point => point.join(','));
          const retained = bridges.filter(cut => cut.every(point => !junction.includes(point.join(','))));
          const cuts = [[topRight, topLeft], [topLeft, lower], [branch, bottomRight], bridge];
          const combined = [...retained, ...cuts];
          const unchanged = combined.length === bridges.length && combined.every(cut => old.has(bridgeKey(cut)));
          if (unchanged) continue;
          let result;
          try { result = extract(input, combined); } catch { continue; }
          if (result.raw.length !== entry.count || result.medians.some(m => !m) ||
              result.log.some(item => item.cls === 'error')) continue;
          const costs = guide.map(line => result.medians.map(m => cloudCost(line, m)));
          const order = [...new tool.Hungarian(costs.map(row => row.map(cost => -cost))).x_match];
          const scores = order.map((region, slot) => costs[slot][region]);
          const horizontal = result.medians[order[offset]], vertical = result.medians[order[offset+1]], falling = result.medians[order[offset+2]];
          if (!horizontal.some(([x]) => x < branch[0] - 25) || !horizontal.some(([x]) => x > topRight[0] + 25) ||
              !vertical.some(([, y]) => y > topRight[1] + 25) || !vertical.some(([, y]) => y < lower[1] - 25) ||
              !falling.some(([x, y]) => x < branch[0] - 25 && y < lower[1])) continue;
          const score = scores.reduce((sum, value) => sum + value, 0);
          if (!best || score < best.score) best = {bridges: combined, result, score};
        }
      }
    }
  }
  return best;
}
