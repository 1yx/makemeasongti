// A flat region assigned to 撇 can be the detached head of the following fold.
// Reconnect both ends of the head and re-check all displaced neighbours together.
import { tool } from '../../../scripts/upstream-vector-validation/tool.mjs';
import { extract, endpointsFor } from '../bridge-core.mjs';
import { bounds, bridgeKey, distance, defaultReversed, resample } from './shared.mjs';
import { containsPoint } from './crossing-bands.mjs';
import { pathKey } from './region-identity.mjs';

const edges = (p) => tool.svg.convertSVGPathToPaths(p).flat();
const box = (p) => bounds(edges(p).flatMap((e) => [e.start, e.end]));
const mid = ([p, q]) => p.map((v, i) => (v + q[i]) / 2);
const near = (p, q) => distance(p, q) < 0.1;
const touches = (b, p) => b.some((q) => near(p, q));
const on = (b, path) => edges(path).some((e) => !e.control && bridgeKey([e.start, e.end]) === bridgeKey(b));
const shared = (a, b, cuts) => cuts.find((c) => on(c, a) && on(c, b));
const sample = (line, k) => resample(line)[k];
const unique = (list) => (list.length === 1 ? list[0] : null);
function triangles(cuts) {
  const out = [];
  for (let i = 0; i < cuts.length; i++)
    for (let j = i + 1; j < cuts.length; j++) {
      const a = cuts[i],
        b = cuts[j],
        joint = a.find((p) => touches(b, p));
      if (!joint) continue;
      const c = cuts.slice(j + 1).find((c) =>
        [a, b].every((edge) =>
          touches(
            c,
            edge.find((p) => !near(p, joint))
          )
        )
      );
      if (c) out.push([a, b, c]);
    }
  return out;
}
function stackedFolds(s, k) {
  const { paths, cuts, native, lines } = s;
  const top = shared(paths[k], paths[k + 1], cuts),
    elbow = shared(paths[k + 1], paths[k + 3], cuts);
  if (!top || !elbow) return null;
  const [inside] = [...elbow].sort((p, q) => p[0] - q[0]),
    region = paths[k + 1];
  const missing = native.filter(
    (b) => !s.present.has(bridgeKey(b)) && b.every((p) => edges(region).some((e) => near(e.start, p)))
  );
  const neck = unique(
    missing.filter(
      ([a, b]) =>
        Math.abs(a[1] - b[1]) < 1 &&
        a[1] > inside[1] + 15 &&
        a[1] < inside[1] + 55 &&
        Math.max(a[0], b[0]) < inside[0]
    )
  );
  const left = edges(region).find(
    (e) =>
      !e.control &&
      Math.abs(e.start[1] - inside[1]) < 1 &&
      Math.abs(e.end[1] - inside[1]) < 1 &&
      Math.min(e.start[0], e.end[0]) < mid(top)[0] - 100
  );
  if (!neck || !left) return null;
  const leftEnd = [left.start, left.end].sort((a, b) => a[0] - b[0])[0];
  const cap = unique(
    missing.filter((b) => touches(b, leftEnd) && b.some((p) => p[1] > leftEnd[1] + 20 && p[0] < leftEnd[0]))
  );
  if (!cap) return null;
  const below = lines[k + 1].reduce((a, b) => (a[1] < b[1] ? a : b));
  return {
    remove: [top, elbow],
    add: [neck, cap],
    proof: new Map([
      [k, [sample(lines[k + 2], 6), sample(lines[k + 2], 17)]],
      [k + 1, [sample(lines[k], 12), mid([mid(neck), mid(top)])]],
      [k + 2, [[below[0], below[1] + 12]]],
      [k + 3, [[leftEnd[0] + 35, inside[1] + 12], sample(lines[k + 3], 12)]]
    ])
  };
}
function hookedHead(s, k) {
  const { paths, cuts, native, lines, names } = s;
  const head = paths[k],
    outline = box(head),
    thick = outline[3] - outline[1];
  if (thick < 15 || thick > 55) return null;
  const bottomRail = edges(head).find(
    (e) => !e.control && Math.abs(e.start[1] - outline[1]) < 1 && Math.abs(e.end[1] - outline[1]) < 1
  );
  if (!bottomRail) return null;
  const joint = [bottomRail.start, bottomRail.end].sort((a, b) => b[0] - a[0])[0];
  const endCuts = cuts.filter((b) => touches(b, joint));
  if (endCuts.length !== 2) return null;
  const tri = triangles(cuts);
  const shoulder = unique(
    tri.filter((group) =>
      group
        .flat()
        .every(
          (p) => Math.abs(p[0] - outline[0]) < 2 * thick && p[1] > outline[3] && p[1] < outline[3] + 2.2 * thick
        )
    )
  );
  if (!shoulder) return null;
  const leftmost = shoulder.flat().reduce((a, b) => (a[0] < b[0] ? a : b));
  const bottom = shoulder.flat().reduce((a, b) => (a[1] < b[1] ? a : b));
  const keep = shoulder.find((b) => touches(b, leftmost) && touches(b, bottom));
  if (!keep) return null;
  const host = paths.findIndex((p, i) => names[i] === '竖' && on(keep, p));
  if (host < 0) return null;
  const displacedBar = paths.findIndex((p, i) => names[i] === '横' && endCuts.some((b) => on(b, p)));
  if (displacedBar < 0 || names[displacedBar + 1] !== '撇') return null;
  const diagonal = paths[displacedBar + 1];
  const serif = unique(
    tri.filter(
      (group) =>
        group.some((b) => Math.abs(b[0][1] - b[1][1]) < 1 && on(b, diagonal)) &&
        group.flat().every((p) => p[0] > outline[2])
    )
  );
  if (!serif) return null;
  const base = serif.find((b) => Math.abs(b[0][1] - b[1][1]) < 1);
  // A small triangular chip at the foot of one frame can occupy the slot of
  // the left upright of another. Resolve both frames before accepting the count.
  const tiny = paths.findIndex(
    (p, i) =>
      names[i] === '竖' &&
      names[i + 1] === '横折' &&
      names[i + 2] === '横' &&
      box(p)[2] - box(p)[0] < thick &&
      box(p)[3] - box(p)[1] < thick
  );
  if (tiny < 0) return null;
  const chip = unique(cuts.filter((b) => on(b, paths[tiny]) && !s.nativeKeys.has(bridgeKey(b))));
  const frame = paths[tiny + 1],
    bar = paths[tiny + 2],
    right = shared(frame, bar, cuts);
  if (!chip || !right) return null;
  const lower = unique(
    native.filter(
      (b) =>
        !s.present.has(bridgeKey(b)) &&
        !on(b, bar) &&
        b.every((p) => edges(bar).some((e) => near(e.start, p))) &&
        Math.abs(b[0][0] - b[1][0]) < 1 &&
        Math.abs(b[0][0] - Math.min(...right.map((p) => p[0]))) < 1
    )
  );
  if (!lower) return null;
  const inside = [...right].sort((a, b) => a[0] - b[0])[0];
  const rail = edges(frame).find(
    (e) => !e.control && touches([e.start, e.end], inside) && Math.abs(e.start[1] - e.end[1]) < 1
  );
  if (!rail) return null;
  const corner = [rail.start, rail.end].sort((a, b) => a[0] - b[0])[0];
  const x0 = box(frame)[0];
  const outer = edges(frame)
    .map((e) => e.start)
    .filter((p) => Math.abs(p[0] - x0) < 1)
    .sort((a, b) => b[1] - a[1])[0];
  if (!outer || outer[1] < corner[1] + 15 || outer[0] > corner[0] - 20) return null;
  const hb = box(paths[host]),
    db = box(diagonal),
    bb = box(bar);
  const stemLow = lines[host].reduce((a, b) => (a[1] < b[1] ? a : b));
  const proof = new Map([
    [k, [stemLow, [(outline[0] + leftmost[0]) / 2, leftmost[1] - 30]]],
    [k + 1, [sample(lines[k], 12), sample(lines[k + 1], 12)]],
    [host, [[leftmost[0] + thick / 2, hb[3] - thick * 1.8]]],
    [displacedBar, [[mid(base)[0] - thick, mid(base)[1] + thick / 2]]],
    [displacedBar + 1, [[db[0] + thick, db[1] + thick / 2]]],
    [tiny, [[mid([outer, corner])[0], (corner[1] + bb[1]) / 2]]],
    [
      tiny + 1,
      [
        [corner[0] + thick, inside[1] + thick / 2],
        [mid(right)[0], (inside[1] + bb[1]) / 2]
      ]
    ],
    [tiny + 2, [[mid([corner, inside])[0], mid(lower)[1]]]]
  ]);
  return {
    remove: [...endCuts, ...shoulder.filter((b) => b !== keep), ...serif.filter((b) => b !== base), chip, right],
    add: [lower, [outer, corner]],
    proof
  };
}
export function repairFoldNeighbours(input, entry, state, locked) {
  const names = entry.sequence.map((e) => e[0]),
    paths = state.order.map((i) => state.result.raw[i]);
  const lines = state.order.map((i) => state.result.medians[i]);
  const k = names.findIndex(
    (f, i) =>
      f === '撇' &&
      ['横折钩', '横撇'].includes(names[i + 1]) &&
      lines[i]?.length &&
      box(paths[i])[2] - box(paths[i])[0] > 2.4 * (box(paths[i])[3] - box(paths[i])[1]) &&
      Math.abs(lines[i][0][1] - lines[i].at(-1)[1]) < 15
  );
  if (k < 0) return null;
  const native = endpointsFor(input).bridges,
    cuts = state.bridges;
  const s = {
    names,
    paths,
    lines,
    cuts,
    native,
    present: new Set(cuts.map(bridgeKey)),
    nativeKeys: new Set(native.map(bridgeKey))
  };
  const plan =
    names[k + 1] === '横折钩'
      ? hookedHead(s, k)
      : names[k + 2] === '撇' && names[k + 3] === '横折钩'
        ? stackedFolds(s, k)
        : null;
  if (!plan) return null;
  const bridges = [...cuts.filter((b) => !plan.remove.includes(b)), ...plan.add],
    result = extract(input, bridges);
  if (
    result.raw.length !== entry.count ||
    result.medians.some((m) => !m) ||
    result.log.some((e) => e.cls === 'error')
  )
    return null;
  const keys = result.raw.map(pathKey),
    order = paths.map((p) => keys.indexOf(pathKey(p)));
  for (const [slot, probes] of plan.proof) {
    const matches = probes.map((p) => result.raw.flatMap((path, i) => (containsPoint(path, p) ? [i] : [])));
    if (matches.some((m) => m.length !== 1 || m[0] !== matches[0][0])) return null;
    order[slot] = matches[0][0];
  }
  const missing = order.flatMap((i, k) => (i < 0 ? [k] : []));
  if (missing.length === 1) {
    const slot = missing[0],
      j = keys.findIndex((_, region) => !order.includes(region));
    if (
      j < 0 ||
      !resample(lines[slot])
        .slice(2, -2)
        .every((p) => containsPoint(result.raw[j], p))
    )
      return null;
    order[slot] = j;
  }
  if (order.some((i) => i < 0) || new Set(order).size !== entry.count) return null;
  const reversed = [];
  for (const [i, j] of order.entries()) {
    const unchanged = keys[j] === pathKey(paths[i]);
    if (!unchanged && locked.has(i)) return null;
    const m = result.medians[j];
    reversed[j] = unchanged
      ? state.reversed[state.order[i]]
      : names[i].startsWith('横') && names[i] !== '横'
        ? m[0][1] < m.at(-1)[1]
        : defaultReversed(names[i], m, state.guide[i]);
    if (!unchanged && ['横撇', '横折', '横折钩'].includes(names[i])) {
      const directed = reversed[j] ? [...m].reverse() : m;
      const corner = directed.reduce((a, b) => (a[0] > b[0] ? a : b)),
        start = directed[0],
        end = directed.at(-1);
      if (
        corner[0] - start[0] < 35 ||
        Math.abs(corner[1] - start[1]) > (corner[0] - start[0]) * 0.6 ||
        corner[1] - end[1] < 30 ||
        (names[i] !== '横折' && corner[0] - end[0] < 15)
      )
        return null;
    }
  }
  return { bridges, result, order, reversed };
}
