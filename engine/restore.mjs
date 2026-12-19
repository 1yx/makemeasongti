import { segDist } from "../geometry/outline-median.mjs";
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const key = (p) => p.map((x) => x.toFixed(2)).join(",");
export function restore(raw, stroke) {
  const curves = new Map();
  for (const path of raw.match(/M[^M]+/g)) {
    let a;
    for (let cmd of path.match(/[MLQ][^MLQZ]*/g)) {
      let nums = cmd.slice(1).trim().split(/\s+/).map(Number),
        b = nums.slice(-2);
      if (cmd[0] === "Q") {
        const c = nums.slice(0, 2);
        for (let [p, q] of [
          [a, b],
          [b, a],
        ]) {
          const samples = Array.from({ length: 25 }, (_, i) =>
            p.map(
              (x, j) =>
                x * (1 - i / 24) ** 2 +
                c[j] * 2 * (i / 24) * (1 - i / 24) +
                q[j] * (i / 24) ** 2,
            ),
          );
          curves.set(key(samples[1]), { p, q, c, samples });
        }
      }
      a = b;
    }
  }
  return (
    stroke
      .match(/M[^M]+/g)
      .map((s) => {
        let list = s.match(/-?[\d.]+(?:e[+-]?\d+)?/g).map(Number),
          pts = [];
        for (let i = 0; i < list.length; i += 2) pts.push(list.slice(i, i + 2));
        // Remove auxiliary collinear vertices before looking up original Béziers.
        pts = pts.filter(
          (p, i, arr) =>
            segDist(p, arr.at(i - 1), arr[(i + 1) % arr.length]) > 1e-6,
        );
        const ix = pts.findIndex((p, i) => {
          const c = curves.get(key(pts[(i + 1) % pts.length]));
          return c && dist(c.p, p) < 0.001;
        });
        if (ix > 0) pts = pts.slice(ix).concat(pts.slice(0, ix));
        pts.push(pts[0]);
        let d = "M " + pts[0].join(" ");
        for (let i = 1; i < pts.length; i++) {
          const m = curves.get(key(pts[i]));
          if (
            m &&
            m.samples.every(
              (p, j) => pts[i + j - 1] && dist(p, pts[i + j - 1]) < 0.003,
            )
          ) {
            d += " Q " + m.c.join(" ") + " " + m.q.join(" ");
            i += 23;
          } else d += " L " + pts[i].join(" ");
        }
        return d;
      })
      .join(" ") + " Z"
  );
}
