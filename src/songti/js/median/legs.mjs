// 笔身测量入口。直线段按主轴投影，曲线段保留横截面的实际中点。
import {
  FOOT_COLLAPSE,
  FOOT_INSET,
  LINE_END_DEV,
  STATION_STEP,
} from "./parameters.mjs";
import { resampleN } from "./polyline.mjs";
import { add, dot, sub, unit } from "./vectors.mjs";

import { segmentPath } from "./segments.mjs";
import { prepareIntersections, measureStations } from "./stations.mjs";
import { initialAxis, refineAxis } from "./axes.mjs";
import { connectLegs } from "./turns.mjs";
import { traceLegs } from "./chain.mjs";

// 捺脚突然收窄时，用最后一段连续测站的曲率外推，找到笔身离开墨迹的位置。
// 取样在最大宽度前结束，避开被脚口急转带偏的中点。
function trimFootAlongCurve(leg, inside, notes) {
  const cw = leg.centerW ?? leg.validW ?? [];
  let e = cw.length;
  while (e > 0 && cw[e - 1] == null) e--;
  let b0 = e;
  while (b0 > 0 && cw[b0 - 1] != null) b0--;
  const c = leg.center.slice(b0, e),
    w = cw.slice(b0, e);
  if (c.length < 16) return false;
  let kmax = Math.floor(c.length * 0.55);
  for (let k = kmax + 1; k < c.length; k++) if (w[k] > w[kmax]) kmax = k;
  if (!(w.at(-1) < FOOT_COLLAPSE * w[kmax]) || kmax < 16) return false;
  const A = c[kmax - 16],
    B = c[kmax - 9],
    P = c[kmax - 2];
  const u = unit(sub(P, B));
  let stepAt = null;
  const d =
    2 * (A[0] * (B[1] - P[1]) + B[0] * (P[1] - A[1]) + P[0] * (A[1] - B[1]));
  if (Math.abs(d) > 1e-6) {
    const cx =
      ((A[0] ** 2 + A[1] ** 2) * (B[1] - P[1]) +
        (B[0] ** 2 + B[1] ** 2) * (P[1] - A[1]) +
        (P[0] ** 2 + P[1] ** 2) * (A[1] - B[1])) /
      d;
    const cy =
      ((A[0] ** 2 + A[1] ** 2) * (P[0] - B[0]) +
        (B[0] ** 2 + B[1] ** 2) * (A[0] - P[0]) +
        (P[0] ** 2 + P[1] ** 2) * (B[0] - A[0])) /
      d;
    const r = Math.hypot(A[0] - cx, A[1] - cy);
    if (r < 5000) {
      const ang0 = Math.atan2(P[1] - cy, P[0] - cx),
        radial = [P[0] - cx, P[1] - cy];
      const sgn = u[0] * radial[1] - u[1] * radial[0] > 0 ? -1 : 1;
      stepAt = (n) => [
        cx + r * Math.cos(ang0 + (sgn * n * 0.5) / r),
        cy + r * Math.sin(ang0 + (sgn * n * 0.5) / r),
      ];
    }
  }
  if (!stepAt) stepAt = (n) => add(P, u, n * 0.5);
  const trail = [];
  for (let n = 1; n <= 600; n++) {
    const q = stepAt(n);
    if (!inside(q)) break;
    trail.push(q);
  }
  if (trail.length < 4) return false;
  const kept = trail.slice(0, trail.length - Math.round(FOOT_INSET / 0.5));
  const arc = kept.filter(
    (_, i) => (i + 1) % Math.round(STATION_STEP / 0.5) === 0,
  );
  arc.push(kept.at(-1));
  leg.center = [...leg.center.slice(0, b0), ...c.slice(0, kmax - 1), ...arc];
  leg.footTrimmed = {
    from: P.map(Math.round),
    to: kept.at(-1).map((v) => Math.round(v * 10) / 10),
    drop: c.length - kmax + 1,
  };
  notes.push(
    `捺脚不算墨迹：最宽测站 ${Math.round(w[kmax])} 之后宽度塌到 ${Math.round(w.at(-1))}，中线自 ${P.map(Math.round)} 沿走势延长到出墨迹处 ${kept.at(-1).map((v) => Math.round(v * 10) / 10)}，去掉脚里 ${c.length - kmax + 1} 个中心点`,
  );
  return true;
}

function traceCenter(ctx, layout, leg, li, { valid, runs, stations }) {
  const { name, inside, notes } = ctx;
  const { legs, dense, step, hookLeg } = layout;
  let straightEnd = false;
  const midOf = (s) => add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2);
  if (leg.line) {
    const L = leg.line;
    leg.center = valid.length
      ? valid.map((s) => add(L.mu, L.d, dot(sub(s.p, L.mu), L.d)))
      : leg.points.map((p) => add(L.mu, L.d, dot(sub(p, L.mu), L.d)));
    leg.straightLine = L;
  } else {
    const smooth3 = (pts) =>
      pts.map((p, i) =>
        i === 0 || i === pts.length - 1
          ? p
          : [
              (pts[i - 1][0] + p[0] + pts[i + 1][0]) / 3,
              (pts[i - 1][1] + p[1] + pts[i + 1][1]) / 3,
            ],
      );
    const smooth5 = (pts) =>
      pts.map((p, i) => {
        if (i === 0 || i === pts.length - 1) return p;
        let x = 0,
          y = 0,
          c = 0;
        for (
          let j = Math.max(0, i - 2);
          j <= Math.min(pts.length - 1, i + 2);
          j++
        ) {
          x += pts[j][0];
          y += pts[j][1];
          c++;
        }
        return [x / c, y / c];
      });
    const centerW = [];
    runs.forEach((run, r) => {
      if (r > 0) {
        const a = runs[r - 1].at(-1),
          b = run[0];
        if (b > a + 1) {
          const bridge = smooth5(
            resampleN(
              dense.slice(a, b + 1),
              Math.max(2, Math.round(((b - a) * step) / STATION_STEP)),
            ).slice(1, -1),
          );
          leg.center.push(...bridge);
          centerW.push(...bridge.map(() => null));
        }
      }
      const bodyRun = run.filter((k) => !stations[k].block);
      leg.center.push(...smooth3(bodyRun.map((k) => midOf(stations[k]))));
      centerW.push(...bodyRun.map((k) => stations[k].w));
    });
    leg.centerW = centerW;
    if (!leg.center.length) leg.center = leg.points.slice();
    if (
      li === legs.length - 1 &&
      li !== hookLeg &&
      /捺/.test(name ?? "") &&
      trimFootAlongCurve(leg, inside, notes)
    )
      straightEnd = true;
    if (li === hookLeg && leg.center.length > 2) {
      const y0 = leg.center[0][1];
      let ext = 0;
      leg.center.forEach((p, i) => {
        if (Math.abs(p[1] - y0) > Math.abs(leg.center[ext][1] - y0)) ext = i;
      });
      leg.center = leg.center.slice(Math.min(ext, leg.center.length - 2));
    }
  }
  notes.push(
    `腿 ${li + 1}：${leg.line ? "直线" : "曲线"}，有效测站 ${valid.length}/${stations.length}${runs.length > 1 ? `（被并笔块隔成 ${runs.length} 段）` : ""}${leg.endDev > LINE_END_DEV ? `（末端偏离直线 ${leg.endDev.toFixed(1)}，不按直线）` : ""}`,
  );
  return straightEnd;
}

export function measureLegs(ctx, mainPath) {
  prepareIntersections(ctx);
  const layout = segmentPath(ctx, mainPath);
  if (!layout) return null;
  let straightEnd = false;
  for (const [li, leg] of layout.legs.entries()) {
    const axis = initialAxis(leg, li, layout, ctx.name);
    const profile = measureStations(ctx, layout, leg, li);
    refineAxis(leg, li, layout, profile, ctx, axis);
    if (traceCenter(ctx, layout, leg, li, profile)) straightEnd = true;
  }
  const joins = connectLegs(ctx, layout);
  return traceLegs(ctx, layout, joins, straightEnd);
}
