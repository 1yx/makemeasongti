// 按区域集合取范围：被选区域与其余区域共享的切刀是接缝，按接缝把整字轮廓劈成两侧，带接缝的范围给 applyToScope 重放内部切刀。
import {endpointsFor} from '../bridge-core.mjs';
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {bounds, bridgeKey} from './shared.mjs';

export function regionScope(source, selected, includeCrossings = false) {
  if (!source.contours?.length) return null;
  const sides = new Map();
  const segmentKey = s => bridgeKey([s.start, s.end]) + '/' + (s.control ?? '');
  for (const [index, path] of source.raw.entries()) {
    for (const segment of tool.svg.convertSVGPathToPaths(path).flat()) {
      const key = segmentKey(segment);
      sides.set(key, (sides.get(key) ?? 0) | (selected.has(index) ? 1 : 2));
    }
  }

  // Cut only the seams shared by the two components, leaving internal cuts for replay.
  const seams = source.bridges.filter(b => sides.get(bridgeKey(b) + '/') === 3);
  if (includeCrossings) {
    // At a crossing each component owns two opposite sides of the cell.
    // Replay all four cuts to recover both overlapping component outlines.
    for (const indices of gridGroups(source.bridges)) {
      const edges = indices.map(i=>source.bridges[i]);
      const owned = side => edges.filter(b=>sides.get(bridgeKey(b) + '/') === side);
      const opposite = pair => pair.length===2 && new Set(pair.flat().map(p=>p.join(','))).size===4;
      if (opposite(owned(1)) && opposite(owned(2))) seams.push(...edges);
    }
  }
  const split = seams.length ? tool.stroke_extractor.getStrokes(source.path, seams) : null;
  if (split?.log.some(entry => entry.cls === 'error')) return null;
  const contours = [];
  for (const path of split?.strokes ?? source.contours) {
    // A shared seam supplies no evidence for either side.
    const membership = tool.svg.convertSVGPathToPaths(path).flat().reduce((mask, segment) => {
      const side = sides.get(segmentKey(segment));
      return side === 3 ? mask : mask | (side ?? 0);
    }, 0);
    if (membership !== 1 && membership !== 2) return null;
    if (membership === 1) contours.push(path);
  }
  if (!contours.length) return null;
  const input = {...source, contours, path: contours.map(p => p.replace(/\s+Z$/, '')).join(' ') + ' Z'};
  const {endpoints} = endpointsFor(input);
  return {input, endpoints, box: bounds(endpoints.map(e => e.point)), seams};
}

export function gridGroups(bridges) {
  const neighbors = new Map();
  for (const [index, bridge] of bridges.entries()) {
    const [a, b] = bridge.map(point => point.join(','));
    if (!neighbors.has(a)) neighbors.set(a, new Map());
    if (!neighbors.has(b)) neighbors.set(b, new Map());
    neighbors.get(a).set(b, index);
    neighbors.get(b).set(a, index);
  }
  const groups = new Map();
  for (const [a, adjacent] of neighbors) {
    for (const [b, ab] of adjacent) for (const [c, bc] of neighbors.get(b)) {
      if (c === a) continue;
      for (const [d, cd] of neighbors.get(c)) {
        const da = adjacent.get(d);
        if (d === b || da === undefined) continue;
        const indices = [ab, bc, cd, da].sort((i, j) => i - j);
        groups.set(indices.join(','), indices);
      }
    }
  }
  return groups.values();
}
