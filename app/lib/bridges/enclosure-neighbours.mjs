// Compensating cuts can give the right region count while splitting a fold
// and attaching its other arm to a neighbouring stroke.
import { tool } from '../../../scripts/upstream-vector-validation/tool.mjs';
import { BLOCKING } from './acceptance-judgment.mjs';
import { pathKey } from './region-identity.mjs';
import { extract, endpointsFor } from '../bridge-core.mjs';
import { bridgeKey, bounds } from './shared.mjs';
import { enclosureCornerCandidates, cornerOwned } from './enclosure-corner-cuts.mjs';
import { proposeCrossingBands } from './crossing-bands.mjs';

const same = (a, b) => bridgeKey(a) === bridgeKey(b);
const unique = (cuts) => [...new Map(cuts.map((b) => [bridgeKey(b), b])).values()];
const without = (cuts, remove) => cuts.filter((b) => !remove.some((c) => same(c, b)));
const byX = (a, b) => a[0] - b[0];
const vertices = (path) =>
  tool.svg
    .convertSVGPathToPaths(path)
    .flat()
    .map((e) => e.start);
const edgeKeys = (path) =>
  new Set(
    tool.svg
      .convertSVGPathToPaths(path)
      .flat()
      .filter((e) => !e.control)
      .map((e) => bridgeKey([e.start, e.end]))
  );

function fullFold(line) {
  const [first, last] = [line[0], line.at(-1)];
  return line.some(
    (p) =>
      p[0] > first[0] + 75 &&
      p[1] > last[1] + 65 &&
      Math.abs(p[1] - first[1]) < 55 &&
      Math.abs(p[0] - last[0]) < 70
  );
}

function elbowCuts(cuts, paths) {
  const edges = paths.map(edgeKeys);
  return cuts.filter((c) => {
    const [a, b] = [...c].sort(byX),
      dx = b[0] - a[0],
      dy = a[1] - b[1];
    return dx > 35 && dx < 100 && dy > 2 && dy < 26 && edges.some((keys) => keys.has(bridgeKey(c)));
  });
}

function splitAtSide(cuts) {
  // A long native rail may cross a side tip just off the straight line.
  // Route through the actual tip to keep the two diagonal branches separate.
  const split = cuts.flatMap((c) => {
    const [a, b] = [...c].sort(byX);
    if (b[0] - a[0] < 100 || Math.abs(b[1] - a[1]) > 1) return [c];
    const tips = cuts
      .filter((s) => Math.abs(s[0][0] - s[1][0]) < 1)
      .flat()
      .filter(
        (p) => p[0] > a[0] + 15 && p[0] < b[0] - 15 && Math.abs(p[1] - a[1]) > 0.1 && Math.abs(p[1] - a[1]) < 2
      );
    return tips.length === 1
      ? [
          [a, tips[0]],
          [tips[0], b]
        ]
      : [c];
  });
  // The extractor resolves shared rail tips in insertion order. Give the split
  // junction a stable traversal order independent of the search history.
  return split.sort((a, b) => bridgeKey(a).localeCompare(bridgeKey(b), 'en'));
}

// Where 日 touches a falling stroke, identify the two ends of the current
// seam on both outlines. Rejoin the upper edge of the falling stroke or
// return its head to it, using only existing outline vertices.
function stemContact(out, slot, fall, above) {
  const stem = out.raw[out.order[slot]],
    pie = out.raw[out.order[fall]],
    points = vertices(pie);
  const stemEdges = edgeKeys(stem),
    pieEdges = edgeKeys(pie);
  for (const cut of out.bridges) {
    const [a, b] = [...cut].sort(byX);
    if (b[0] - a[0] < 40 || b[0] - a[0] > 95 || !stemEdges.has(bridgeKey(cut)) || !pieEdges.has(bridgeKey(cut)))
      continue;
    if (above) {
      const ends = points.filter((p) => Math.abs(p[0] - a[0]) < 1 && p[1] > a[1] + 22 && p[1] < a[1] + 75);
      const tips = points.filter(
        (p) =>
          p[0] >= b[0] &&
          p[0] < b[0] + 28 &&
          p[1] > b[1] + 28 &&
          p[1] < b[1] + 75 &&
          !points.some((q) => q[1] === p[1] && q[0] > p[0] && q[0] - p[0] < 16)
      );
      if (b[1] - a[1] > 12 && ends.length === 1 && tips.length === 1)
        return unique([...out.bridges, [a, ends[0]], [b, tips[0]], [ends[0], tips[0]]]);
    } else {
      const tips = vertices(stem).filter(
        (p) => p[0] > a[0] + 5 && p[0] < a[0] + 30 && p[1] > a[1] + 22 && p[1] < a[1] + 55
      );
      if (a[1] > b[1] + 5 && tips.length === 1) return [...without(out.bridges, [cut]), [a, tips[0]]];
    }
  }
  return null;
}

export function recoverNeighbourSlots(input, entry, out, rebuild, deep) {
  if (!out.raw?.length || out.raw.length !== entry.count || !out.glyph?.medians?.every((m) => m?.length >= 2))
    return out;
  const names = entry.sequence,
    lines = out.glyph.medians,
    paths = out.glyph.strokes;
  const valid = (o) =>
    o?.raw?.length === entry.count &&
    o.glyph?.medians.every((m) => m?.length >= 2) &&
    !o.log.some((l) => l.cls === 'error') &&
    !o.reasons.some((reason) => BLOCKING.includes(reason));
  const trial = (cuts, accept) => {
    if (!cuts) return null;
    if (extract(input, cuts).raw.length !== entry.count) return null;
    const candidate = rebuild(cuts);
    return valid(candidate) && accept(candidate) ? candidate : null;
  };
  const stem = names.findIndex(([f, part]) => f === '竖' && part === '日');
  if (stem >= 0) {
    const above = names[stem - 1]?.[0] === '撇',
      fall = above ? stem - 1 : stem + 4;
    if (names[fall]?.[0] === '撇') {
      const cuts = stemContact(out, stem, fall, above);
      const fixed = trial(cuts, (c) => {
        if (
          !out.order.every(
            (region, i) => i === stem || i === fall || pathKey(out.raw[region]) === pathKey(c.raw[c.order[i]])
          )
        )
          return false;
        const old = lines[stem],
          line = c.glyph.medians[stem];
        return above
          ? line[0][1] > old[0][1] + 45
          : Math.abs(line.at(-1)[0] - line[0][0]) + 40 < Math.abs(old.at(-1)[0] - old[0][0]);
      });
      if (fixed) return fixed;
    }
  }
  const fold = names.findIndex(([f], i) => f === '横折' && !fullFold(lines[i]));
  if (fold >= 0 && names.some(([f, part]) => f === '撇' && part === '尸')) {
    const inEnclosure = names[fold + 2]?.[1] === '尸';
    const elbows = elbowCuts(out.bridges, [paths[fold]]);
    if (inEnclosure && elbows.length) {
      const native = endpointsFor(input).bridges;
      const bands = proposeCrossingBands(input, native).bands;
      const sides = bands.filter(
        (b) => b.connectors.length === 2 && b.connectors.every((c) => Math.abs(c[0][1] - c[1][1]) > 2)
      );
      for (const elbow of elbows)
        for (const band of sides) {
          const fixed = trial(
            without(out.bridges, [elbow, ...band.connectors]),
            (c) =>
              fullFold(c.glyph.medians[fold]) &&
              names.some(([f], i) => f === '提' && c.glyph.medians[i].at(-1)[1] > lines[i].at(-1)[1] + 55)
          );
          if (fixed) return fixed;
        }
      // The internal stroke meeting the fold's descending arm has a native
      // terminal cut. Restore it together with the adjacent compound's cuts.
      const candidate = deep();
      if (valid(candidate))
        for (const elbow of elbowCuts(candidate.bridges, [candidate.glyph.strokes[fold]])) {
          const [inner] = [...elbow].sort(byX);
          const terminals = native.filter(
            (b) =>
              b.every((p) => Math.abs(p[0] - inner[0]) < 1 && p[1] < inner[1]) &&
              !candidate.bridges.some((c) => same(b, c))
          );
          for (const cap of terminals) {
            const fixed = trial(splitAtSide([...without(candidate.bridges, [elbow]), cap]), (c) =>
              fullFold(c.glyph.medians[fold])
            );
            if (fixed) return fixed;
          }
        }
    }
    const corners = enclosureCornerCandidates(input, out.bridges);
    for (const corner of corners)
      for (const elbow of elbows) {
        const fixed = trial(
          [...without(out.bridges, [elbow]), corner.cut],
          (c) => fullFold(c.glyph.medians[fold]) && cornerOwned(c.raw, corner).ok
        );
        if (fixed) return fixed;
      }
  }
  if (fold >= 0 && names.some(([, part]) => part === '斤')) {
    const flat = names.findIndex(([f], i) => f === '平撇' && names[i + 1]?.[0] === '撇');
    if (flat >= 0 && lines[flat][0][1] - lines[flat].at(-1)[1] > 200) {
      const c = deep();
      if (
        valid(c) &&
        fullFold(c.glyph.medians[fold]) &&
        bounds(c.glyph.medians[flat])[3] - bounds(c.glyph.medians[flat])[1] < 140
      )
        return c;
    }
  }
  const hook = names.findIndex(([f], i) => f === '竖弯钩' && names[i + 1]?.[0] === '平撇');
  if (hook >= 0) {
    const corners = enclosureCornerCandidates(input, out.bridges);
    for (const corner of corners) {
      const fixed = trial(unique([...out.bridges, ...endpointsFor(input).bridges, corner.cut]), (c) => {
        const pie = c.glyph.medians[hook + 1],
          m = c.glyph.medians[hook];
        return (
          cornerOwned(c.raw, corner).ok &&
          pie[0][0] - pie.at(-1)[0] > 250 &&
          pie[0][1] - pie.at(-1)[1] > 160 &&
          bounds(m)[3] - bounds(m)[1] > 240
        );
      });
      if (fixed) return fixed;
    }
  }
  const fall = names.findIndex(([f, part]) => f === '捺' && part === '大');
  if (fall >= 0 && lines[fall][0][0] > lines[fall].at(-1)[0] + 80) {
    const c = deep(),
      m = c?.glyph?.medians[fall];
    if (valid(c) && m.at(-1)[0] > m[0][0] + 100 && m.at(-1)[1] < m[0][1] - 100) {
      // A slanted join retained across the restored horizontal rails can be
      // redundant. Discard it only if every assigned region stays identical.
      const rails = c.bridges.filter((b) => Math.abs(b[0][1] - b[1][1]) < 1);
      for (const cut of c.bridges) {
        const dx = Math.abs(cut[0][0] - cut[1][0]),
          dy = Math.abs(cut[0][1] - cut[1][1]);
        if (
          dx < 5 ||
          dx > 35 ||
          dy < 18 ||
          dy > 45 ||
          !cut.every((p) => rails.some((b) => b.some((q) => String(q) === String(p))))
        )
          continue;
        const fixed = trial(
          without(c.bridges, [cut]),
          (o) =>
            o.order.every((r, i) => pathKey(o.raw[r]) === pathKey(c.raw[c.order[i]])) &&
            o.glyph.medians.every((line, i) => JSON.stringify(line) === JSON.stringify(c.glyph.medians[i]))
        );
        if (fixed) return fixed;
      }
      return c;
    }
  }
  return out;
}
