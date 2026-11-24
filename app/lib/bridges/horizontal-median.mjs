// A Songti serif can pull the skeleton of a short 横 up to its triangular tip.
// Extend the axis of the shaft inside the outline, keeping the original order.
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';

export function horizontalMedian(feature, path, median) {
  if (feature !== '横' || !path || !median || median.length < 4) return median;
  const backward = median[0][0] > median.at(-1)[0];
  const line = backward ? [...median].reverse() : median;
  const tip = line.at(-1), bend = line.at(-2);
  if (tip[1] - bend[1] < Math.max(8, 2 * Math.abs(tip[0] - bend[0]))) return median;

  // Use the longest forward shaft segment. Its own slope survives the repair.
  let shaft, span = 0;
  for (let i = 1; i < line.length - 1; i++) {
    const a = line[i - 1], b = line[i], dx = b[0] - a[0], dy = b[1] - a[1];
    if (dx > span && Math.abs(dy) <= dx * 0.3) {
      shaft = {end: i, slope: dy / dx};
      span = dx;
    }
  }
  if (!shaft) return median;
  const anchor = line[shaft.end];
  const yAt = x => anchor[1] + (x - anchor[0]) * shaft.slope;
  if (tip[1] - yAt(tip[0]) < 12 || line.slice(shaft.end, -1).some(([x, y]) =>
    x < anchor[0] || Math.abs(y - yAt(x)) > tip[1] - bend[1])) return median;
  const polygons = tool.svg.convertSVGPathToPaths(path).map(p => tool.svg.getPolygonApproximation(p, 4));
  const inside = p => polygons.filter(poly => tool.svg.polygonContainsPoint(poly, p)).length % 2 === 1;
  let x = anchor[0];
  while (inside([x + 1, Math.round(yAt(x + 1))])) x++;
  // Require actual ink beyond the branch and keep the endpoint inside the cap.
  x -= 3;
  if (x <= Math.max(bend[0], tip[0]) + 3) return median;
  const corrected = [...line.slice(0, shaft.end + 1), [x, Math.round(yAt(x))]];
  return backward ? corrected.reverse() : corrected;
}
