import fs from "node:fs";
import { rightEdge as right, tiStrategies } from "../geometry/ti-median.mjs";
import { tool, contours } from "../geometry/svg.mjs";
import { distance as dist, bounds, resample } from "../geometry/shared.mjs";
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
import {
  measure,
  makeInside,
  referenceMedian,
} from "../geometry/outer-edge-median.mjs";
const hand = read("../../data/hand-medians/次.json"),
  h = hand.strokes.find((x) => x.stroke === 2).points;
const ks = "次冰冷决冲冯况冻冶汉汝沙沃沦泛没沟沈沉江池汛汤汰";
const length = (p) => p.slice(1).reduce((a, b, i) => a + dist(b, p[i]), 0);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1],
  sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
// Retain measured midpoints, balancing path length against skipped samples.
function select(m, span) {
  const costs = [0],
    from = [-1];
  for (let i = 1; i < m.length; i++) {
    costs[i] = Infinity;
    for (let j = i - 1; j >= 0 && i - j <= span; j--) {
      const c = costs[j] + dist(m[i], m[j]) + 0.035 * (i - j - 1) ** 2;
      if (c < costs[i]) {
        costs[i] = c;
        from[i] = j;
      }
    }
  }
  const out = [];
  for (let i = m.length - 1; i >= 0; i = from[i]) out.push(m[i]);
  return out.reverse();
}
function stats(line, inside, truth) {
  let outside = 0;
  for (let i = 1; i < line.length; i++) {
    const n = Math.ceil(dist(line[i], line[i - 1]));
    for (let j = 0; j < n; j++)
      if (
        !inside(
          line[i].map((x, k) => (x * j) / n + line[i - 1][k] * (1 - j / n)),
        )
      )
        outside++;
  }
  const samples = resample(line),
    s = truth && resample(truth);
  const turn = Math.max(
    ...samples.slice(2).map((p, i) => {
      const a = sub(samples[i + 1], samples[i]),
        b = sub(p, samples[i + 1]);
      return (
        (Math.acos(
          Math.min(
            1,
            Math.max(-1, dot(a, b) / Math.hypot(...a) / Math.hypot(...b)),
          ),
        ) *
          180) /
        Math.PI
      );
    }),
  );
  return {
    length: length(line),
    outside,
    turn,
    err: s && samples.reduce((a, p, i) => a + dist(p, s[i]), 0) / 24,
    start: s && dist(line[0], s[0]),
    end: s && dist(line.at(-1), s.at(-1)),
  };
}
function run(k) {
  const i = read("build/gsc1_strict1000/detail/" + k + ".json").names.indexOf(
      "提",
    ),
    g = read("build/gsc1_strict1000/glyphs/" + k + ".json"),
    path = g.strokes[i],
    ring = tool.svg.getPolygonApproximation(contours(path)[0], 1),
    inside = makeInside(ring);
  const edge =
    k === "次"
      ? hand.outer_edges.find((o) => o.stroke === 2).runs[0]
      : right(ring);
  const orient = (p) => (p[0][0] > p.at(-1)[0] ? p.slice().reverse() : p);
  const stations = measure(ring, edge, inside).raw.filter((x) => x.rayR > 0);
  const mid = orient(
    stations.map(({ p, exit }) => p.map((x, i) => (x + exit[i]) / 2)),
  );
  const ref = referenceMedian(ring, edge, tiStrategies.竖身提);
  const full = orient(ref.points);
  const long = right(ring, 0);
  const longStations = measure(ring, long, inside).raw.filter(
    (x) => x.rayR > 0,
  );
  const variants = {
    long: orient(
      longStations.map(({ p, exit }) => p.map((x, i) => (x + exit[i]) / 2)),
    ),
    full,
    noGuide: [full[0], ...select(mid, 16), full.at(-1)],
  };
  const statsByName = Object.fromEntries(
    Object.entries(variants).map(([id, p]) => [
      id,
      stats(p, inside, k === "次" ? h : null),
    ]),
  );
  return {
    k,
    i,
    path,
    long,
    box: bounds(ring),
    edge,
    longLines: longStations.map((s) => [s.p, s.exit]),
    lines: stations.map((s) => [s.p, s.exit]),
    variants,
    stats: statsByName,
    hand: k === "次" ? h : null,
  };
}
const data = Array.from(ks, run),
  dest = "data/candidates/ti_edge/";
fs.mkdirSync(dest, { recursive: true });
const json = JSON.stringify(data, (k, v) =>
  typeof v === "number" ? Math.round(v * 100) / 100 : v,
);
fs.writeFileSync(dest + "experiment.json", json);
console.table(JSON.parse(json)[0].stats);
for (const key in data[0].variants)
  console.log(
    key,
    "outside",
    data
      .filter((x) => x.stats[key].outside)
      .map((x) => x.k)
      .join(""),
    "meanTurn",
    Math.round(data.reduce((n, x) => n + x.stats[key].turn, 0) / data.length),
  );
if (fs.existsSync("bench/ti_edge.html"))
  fs.writeFileSync(
    dest + "index.html",
    fs.readFileSync("bench/ti_edge.html", "utf8").replace("DATA_JSON", json),
  );
