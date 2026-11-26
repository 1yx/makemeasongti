import {endpointsFor, extract} from '../bridge-core.mjs';
import {bounds, bridgeKey, fit} from './shared.mjs';
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';

// 直接取左/右部件的外轮廓及其包围的孔洞作为局部范围。
// 同时纳入完全落在部件外框中的不连通轮廓，例如凡内的点。
export function componentScope(input, outer, opposite) {
  if (!outer || !opposite || outer.path === opposite.path) return null;
  const [segments] = tool.svg.convertSVGPathToPaths(outer.path);
  const polygon = tool.svg.getPolygonApproximation(segments, 8);
  const contours = input.contours.filter(path => {
    if (path === opposite.path) return false;
    if (path === outer.path) return true;
    const points = endpointsFor({path}).endpoints.map(e => e.point);
    if(!points.length)return false;
    // Detached strokes can extend below the frame. Assign them only when
    // their horizontal span clearly belongs to one of the two components.
    const box=bounds(points), width=box[2]-box[0];
    const overlap=other=>Math.max(0,Math.min(box[2],other[2])-Math.max(box[0],other[0]));
    // 提、捺等收笔可伸到右部下方：按与左右外框的重叠之比归属，不再要求与右部几乎不重叠。
    if(width>0&&overlap(outer.box)>=width*.7&&overlap(outer.box)>=2*overlap(opposite.box))return true;
    return points.every(point => tool.svg.polygonContainsPoint(polygon, point) ||
      point[0]>=outer.box[0]-(outer.box[0]<opposite.box[0]?32:0)&&point[0]<=outer.box[2]+(outer.box[2]>opposite.box[2]?32:0)&&point[1]>=outer.box[1]&&point[1]<=outer.box[3]);
  });
  const box=bounds(contours.flatMap(path=>endpointsFor({path}).endpoints.map(e=>e.point)));
  return {...outer, box, input: {...input, contours, path: contours.map(path => path.replace(/\s+Z$/, '')).join(' ') + ' Z'}};
}

export function refineScope(input, scope, bridges, sequence, guide, refine) {
  try {
    const points = new Set(endpointsFor(scope.input).endpoints.map(e => e.point.join(',')));
    const touches = bridge => bridge.filter(point => points.has(point.join(','))).length;
    if (bridges.some(bridge => touches(bridge) === 1)) return null;
    const localBridges = bridges.filter(bridge => touches(bridge) === 2);
    const guideBounds = bounds(guide.flat());
    const localGuide = guide.map(line => fit(line, guideBounds, scope.box));
    const result = refine(scope.input, localBridges, {count: sequence.length, sequence}, extract(scope.input, localBridges), localGuide, scope);
    if (result.raw.length !== sequence.length || result.medians.some(m => !m) || result.log.some(l => l.cls === 'error')) return null;
    const original = new Set(localBridges.map(bridgeKey));
    if (result.bridges.length === original.size && result.bridges.every(bridge => original.has(bridgeKey(bridge)))) return null;
    const combined = [...bridges.filter(bridge => !touches(bridge)), ...result.bridges];
    return {...extract(input, combined), bridges: combined};
  } catch { return null; }
}
