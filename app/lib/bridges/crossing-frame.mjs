// 相邻交点与框顶共用轮廓时，一起试切，避免先按笔数搜索把折笔或贯穿笔拆开。
import { tool } from '../../../scripts/upstream-vector-validation/tool.mjs';
import { extract } from '../bridge-core.mjs';
import { bridgeKey, distance } from './shared.mjs';
import { containsPoint, bandOwnedBy } from './crossing-bands.mjs';

const byX = (a, b) => a[0] - b[0];
const byY = (a, b) => b[1] - a[1];
const near = (a, b) => distance(a, b) < 0.1;
const mean = (a, b) => a.map((v, i) => (v + b[i]) / 2);

// 一边是三角接点的横带：斜侧切一直延伸到相邻撇的起笔，需沿竖身外缘收回。
function branchBand(cuts) {
  for (const side of cuts) {
    const [top, bottom] = [...side].sort(byY),
      h = top[1] - bottom[1];
    if (h < 18 || h > 55 || top[0] - bottom[0] < 8 || top[0] - bottom[0] > h) continue;
    const opposite = cuts
      .map((c) => [...c].sort(byY))
      .find(
        ([a, b]) =>
          a[0] > top[0] + 30 &&
          a[0] < top[0] + 100 &&
          Math.abs(a[0] - b[0]) < 1 &&
          Math.abs(top[1] - a[1]) < 1 &&
          Math.abs(bottom[1] - b[1]) < 1
      );
    if (!opposite) continue;
    const foot = cuts
      .flat()
      .find(
        (p) =>
          Math.abs(p[0] - top[0]) < 0.1 &&
          p[1] < bottom[1] - 70 &&
          p[1] > bottom[1] - 240 &&
          cuts.filter((c) => c.some((q) => near(q, p))).length === 2
      );
    if (!foot) continue;
    const [rightTop, rightBottom] = opposite,
      center = mean(top, rightBottom);
    return {
      width: rightTop[0] - top[0],
      height: h,
      connectors: [
        [top, rightTop],
        [bottom, rightBottom]
      ],
      remove: [side],
      add: [
        [top, rightTop],
        [bottom, rightBottom],
        [top, foot]
      ],
      probes: {
        center,
        left: [bottom[0] - 20, center[1]],
        right: [rightTop[0] + 20, center[1]],
        above: [center[0], top[1] + 20],
        below: [center[0], bottom[1] - 20]
      }
    };
  }
  return null;
}

export function pairedFrameRecovery(input, entry, native, bands) {
  const names = entry.sequence.map((row) => row[0]);
  if (!bands.length || !names.some((name, i) => name === '竖' && names[i + 1] === '横折')) return null;
  const edges = tool.svg.convertSVGPathToPaths(input.path).flat();
  const points = edges.map((e) => e.start);
  const isVerticalEnd = (p, min) =>
    edges.some(
      (e) =>
        !e.control &&
        [e.start, e.end].some(
          (q, i) =>
            near(q, p) && Math.abs(p[0] - (i ? e.start : e.end)[0]) < 1 && p[1] - (i ? e.start : e.end)[1] > min
        )
    );
  for (const corner of native) {
    const [inner, outer] = [...corner].sort(byX),
      w = outer[0] - inner[0];
    if (
      w < 35 ||
      w > 95 ||
      inner[1] - outer[1] < 3 ||
      inner[1] - outer[1] > 25 ||
      !isVerticalEnd(inner, 55) ||
      !isVerticalEnd(outer, 55)
    )
      continue;
    const remove = [corner],
      add = [],
      probes = [];
    // 斜撇穿过框左竖上端：保留横跨左竖的端切，移去侵入撇身的两边。
    const triangle = native
      .map((c) => [...c].sort(byY))
      .find(
        ([a, b]) =>
          Math.abs(a[0] - b[0]) < 1 &&
          a[1] - b[1] > 18 &&
          a[1] - b[1] < 60 &&
          a[0] < inner[0] - 120 &&
          Math.abs(a[1] - inner[1]) < 32 &&
          native.some(
            (c) =>
              c.some((p) => near(p, a)) &&
              c.some((p) => p[0] > a[0] + 35 && p[0] < a[0] + 100 && p[1] < a[1] && p[1] > b[1])
          )
      );
    let left;
    if (triangle) {
      const [a, b] = triangle;
      const leg = native.find(
        (c) =>
          c.some((p) => near(p, a)) &&
          c.some((p) => p[0] > a[0] + 35 && p[0] < a[0] + 100 && p[1] < a[1] && p[1] > b[1])
      );
      const tip = leg.find((p) => !near(p, a));
      if (!native.some((c) => c.some((p) => near(p, b)) && c.some((p) => near(p, tip)))) continue;
      remove.push(triangle, leg);
      left = mean(b, tip);
    } else {
      // 左竖并进框顶，而右上转折被切断。沿左竖内外轮廓端点换角刀。
      const leftCandidates = points.filter(
        (p) => p[0] < inner[0] - 120 && Math.abs(p[1] - inner[1]) < 1 && isVerticalEnd(p, 70)
      );
      const outerFor = (leftInner) =>
        points.find(
          (p) =>
            p[0] < leftInner[0] - 35 &&
            p[0] > leftInner[0] - 100 &&
            p[1] > leftInner[1] + 35 &&
            p[1] < leftInner[1] + 95 &&
            isVerticalEnd(p, 70)
        );
      const leftInner = leftCandidates.find((p) => outerFor(p));
      if (!leftInner) continue;
      const leftOuter = outerFor(leftInner),
        branch = branchBand(native);
      if (!leftOuter || !branch || branch.probes.center[0] >= leftOuter[0]) continue;
      left = mean(leftInner, leftOuter);
      add.push([leftInner, leftOuter], ...branch.add);
      remove.push(...branch.remove);
      probes.push(branch);
    }
    const removed = new Set(remove.map(bridgeKey));
    const bridges = [
      ...native.filter((c) => !removed.has(bridgeKey(c))),
      ...bands.flatMap((b) => b.connectors),
      ...add
    ];
    const result = extract(input, bridges);
    if (
      result.raw.length !== entry.count ||
      result.log.some((l) => l.cls === 'error') ||
      result.medians.some((m) => !m)
    )
      continue;
    if (![...bands, ...probes].every((b) => bandOwnedBy(b, result.raw, containsPoint))) continue;
    const frame = mean(inner, outer);
    const owners = (p) => result.raw.flatMap((r, i) => (containsPoint(r, p) ? [i] : []));
    const top = owners([inner[0] - 35, inner[1] + 14]),
      down = owners([frame[0], frame[1] - 60]),
      side = owners([left[0], left[1] - 60]);
    if (top.length === 1 && down.length === 1 && top[0] === down[0] && side.length === 1 && side[0] !== top[0]) {
      return {
        bridges,
        result,
        proof: {
          top: [inner[0] - 35, inner[1] + 14],
          down: [frame[0], frame[1] - 60],
          side: [left[0], left[1] - 60],
          bands: [...bands, ...probes]
        }
      };
    }
  }
  return null;
}

// 生成器有机会重排槽位、迁移部件。最后再以实际播放轮廓核对两根框柱和各交点。
export function frameSlotsMatch(proof, strokes, sequence) {
  const owner = (p) => strokes.findIndex((s) => containsPoint(s, p));
  const frame = owner(proof.top);
  if (
    strokes.length !== sequence.length ||
    frame <= 0 ||
    sequence[frame]?.[0] !== '横折' ||
    sequence[frame - 1]?.[0] !== '竖' ||
    owner(proof.down) !== frame ||
    owner(proof.side) !== frame - 1
  )
    return false;
  return proof.bands.every(
    (b) =>
      bandOwnedBy(b, strokes, containsPoint) &&
      ['横', '横折'].includes(sequence[owner(b.probes.left)]?.[0]) &&
      ['竖', '撇'].includes(sequence[owner(b.probes.above)]?.[0])
  );
}

// 两行横带贯穿同一竖时，沿横的下缘穿过连接桥，找到每个横折的实际起笔端。
export function recoverPiercedFoldRows(input, entry, native, bands) {
  if (
    !bands.some((a, i) =>
      bands
        .slice(i + 1)
        .some(
          (b) =>
            Math.abs(a.probes.center[0] - b.probes.center[0]) < 1 &&
            Math.abs(a.probes.center[1] - b.probes.center[1]) > a.height
        )
    )
  )
    return null;
  const edges = tool.svg
    .convertSVGPathToPaths(input.path)
    .flat()
    .filter((e) => !e.control)
    .map((e) => [e.start, e.end]);
  const rails = [...edges, ...bands.flatMap((b) => b.connectors)].filter(([a, b]) => a[1] === b[1]);
  function descends(p) {
    return edges.some((pair) =>
      pair.some((a, i) => near(a, p) && Math.abs(pair[1 - i][0] - p[0]) < 1 && pair[1 - i][1] < p[1] - 55)
    );
  }
  const corners = [],
    caps = [],
    probes = [];
  for (const cut of native) {
    const [inner, outer] = [...cut].sort(byX);
    const width = outer[0] - inner[0];
    if (
      width < 35 ||
      width > 95 ||
      inner[1] - outer[1] < 3 ||
      inner[1] - outer[1] > 25 ||
      !descends(inner) ||
      !descends(outer)
    )
      continue;
    let left = inner;
    for (;;) {
      const next = rails.flatMap((pair) => pair.filter((p, i) => near(pair[1 - i], left) && p[0] < left[0]));
      if (next.length !== 1) break;
      left = next[0];
    }
    if (inner[0] - left[0] < 100) continue;
    const tops = rails
      .map((pair) => [...pair].sort(byX))
      .filter(
        ([a, b]) => Math.abs(a[0] - left[0]) < 16 && a[1] > left[1] + 18 && a[1] < left[1] + 46 && b[0] - a[0] > 55
      );
    if (tops.length !== 1) continue;
    const cap = [left, tops[0][0]];
    if (![...native, ...edges].some((pair) => bridgeKey(pair) === bridgeKey(cap))) caps.push(cap);
    corners.push(cut);
    const middleY = (cap[0][1] + cap[1][1]) / 2;
    probes.push([
      [left[0] + 24, middleY],
      [inner[0] - 24, middleY],
      [(inner[0] + outer[0]) / 2, outer[1] - 45]
    ]);
  }
  if (corners.length < 2 || corners.length !== entry.sequence.filter(([name]) => name === '横折').length)
    return null;
  const bridges = [...native.filter((c) => !corners.includes(c)), ...bands.flatMap((b) => b.connectors), ...caps];
  const result = extract(input, bridges);
  if (
    result.raw.length !== entry.count ||
    result.log.some((l) => l.cls === 'error') ||
    result.medians.some((m) => !m) ||
    !bands.every((b) => bandOwnedBy(b, result.raw, containsPoint))
  )
    return null;
  const owners = probes.map((points) => result.raw.filter((path) => points.every((p) => containsPoint(path, p))));
  if (owners.some((group) => group.length !== 1) || new Set(owners.flat()).size !== corners.length) return null;
  return { result, bridges };
}
