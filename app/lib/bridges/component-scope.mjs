import {endpointsFor, extract} from '../bridge-core.mjs';
import {bounds, bridgeKey, fit} from './shared.mjs';
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';

// 直接取左/右部件的外轮廓及其包围的孔洞作为局部范围。
// 还有其他不连通轮廓的部件需要更强的定位手段。
export function componentScope(input, outer, opposite) {
  if (!outer || !opposite || outer.path === opposite.path) return null;
  const [segments] = tool.svg.convertSVGPathToPaths(outer.path);
  const polygon = tool.svg.getPolygonApproximation(segments, 8);
  const contours = input.contours.filter(path => {
    if (path === opposite.path) return false;
    if (path === outer.path) return true;
    const points = endpointsFor({path}).endpoints.map(e => e.point);
    return points.length > 0 && points.every(point => tool.svg.polygonContainsPoint(polygon, point));
  });
  return {...outer, input: {...input, contours, path: contours.map(path => path.replace(/\s+Z$/, '')).join(' ') + ' Z'}};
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
