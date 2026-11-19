import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {bounds} from './shared.mjs';

const outlineBounds = path => bounds(tool.svg.convertSVGPathToPaths(path).flat()
  .flatMap(segment => [segment.start, segment.end, segment.control].filter(Boolean)));

// 只检测标准「十」组合里的单侧横切；其他交叉类型需要单独证据后才能套用该验收规则。
export function hasMisassignedCrossing(glyph, sequence) {
  if (glyph?.strokes?.length !== sequence?.length || !glyph?.medians) return false;
  for (let i = 0; i + 1 < sequence.length; i++) {
    const [horizontal, source, hIndex] = sequence[i];
    const [vertical, vSource, vIndex] = sequence[i + 1];
    if (source !== '十' || vSource !== source || hIndex !== 0 || vIndex !== 1 ||
        horizontal !== '横' || vertical !== '竖') continue;
    if (!glyph.medians[i]?.length || !glyph.medians[i + 1]?.length) continue;
    const h = outlineBounds(glyph.strokes[i]);
    const y = (h[1] + h[3]) / 2;
    const median = glyph.medians[i + 1];
    const segment = median.slice(1).map((point, j) => [median[j], point])
      .filter(([a, b]) => Math.min(a[1], b[1]) < y && Math.max(a[1], b[1]) > y &&
        Math.abs(a[1] - b[1]) > 3 * Math.abs(a[0] - b[0]))
      .sort(([a, b], [c, d]) => Math.abs(c[1] - d[1]) - Math.abs(a[1] - b[1]))[0];
    if (!segment) continue;
    const [a, b] = segment;
    const x = a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]);
    const v = outlineBounds(glyph.strokes[i + 1]);
    const reach = Math.max(64, (h[2] - h[0]) * 0.2);
    if ((h[0] >= x - 12 && v[0] < x - reach) || (h[2] <= x + 12 && v[2] > x + reach)) return true;
  }
  return false;
}
