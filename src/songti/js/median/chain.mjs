// 按起收顺序拼接笔段，并保存测量结果供端点处理和调试。
import { STATION_STEP } from "./parameters.mjs";
import { resampleN } from "./polyline.mjs";
import { add, dot, median, sub, unit } from "./vectors.mjs";

function endDirections(legs) {
  const legTrend = (pts2, atEnd) => {
    const seq = atEnd ? [...pts2].reverse() : pts2.slice();
    const cum = [0];
    for (let i = 1; i < seq.length; i++)
      cum.push(
        cum.at(-1) +
          Math.hypot(seq[i][0] - seq[i - 1][0], seq[i][1] - seq[i - 1][1]),
      );
    const total = cum.at(-1);
    const at = (d) => {
      let i = 1;
      while (i < cum.length - 1 && cum[i] < d) i++;
      return seq[i];
    };
    const d30 = Math.min(total, 30);
    return atEnd ? unit(sub(at(0), at(d30))) : unit(sub(at(d30), at(0)));
  };
  const legDirs = {
    start: legs[0].center.length > 2 ? legTrend(legs[0].center, false) : null,
    end:
      legs.at(-1).center.length > 2 ? legTrend(legs.at(-1).center, true) : null,
  };
  return legDirs;
}

// 把直段延长到墨迹边界。末端若贴在横贯的邻笔上，延长线应停在接触处。
function extendStraight(ctx, layout, j, seg, straightEnds) {
  const { lineExit, inside, name, notes } = ctx;
  const { legs, dense } = layout;
  const leg = legs[j];
  if (leg.line && seg.length) {
    const L = leg.straightLine,
      sgn = dot(sub(dense[leg.to], dense[leg.from]), L.d) >= 0 ? 1 : -1;
    const half = leg.validW?.length ? median(leg.validW) / 2 : 10;
    const crossingBlock = (p, body, sign) => {
      const q0 = dot(sub(p, L.mu), L.d),
        e = lineExit(L.mu, L.d, sign),
        qe = dot(sub(e, L.mu), L.d),
        run = Math.abs(qe - q0);
      if (run <= 8) return false;
      const q = add(p, L.d, (sign * Math.min(run, 60)) / 2),
        n = [-L.d[1], L.d[0]];
      const reach = (o, dir) => {
        let t = 0;
        while (t < 160 && inside(add(o, dir, t + 1))) t++;
        return t;
      };
      const halfLocal =
        (reach(body, n) + reach(body, [-n[0], -n[1]])) / 2 || half;
      return (
        reach(q, n) >= Math.max(1.6 * half, 3 * halfLocal) &&
        reach(q, [-n[0], -n[1]]) >= Math.max(1.6 * half, 3 * halfLocal)
      );
    };
    const bodyCut = (fromStart) => {
      const w = leg.validW ?? [],
        wb = w.length ? median(w) : null;
      if (wb == null) return 0;
      let k = 0;
      if (fromStart) {
        while (k < w.length - 1 && w[k] > 1.6 * wb + 4) k++;
        return k;
      }
      while (k < w.length - 1 && w[w.length - 1 - k] > 1.6 * wb + 4) k++;
      return k;
    };
    if (j === 0 || leg.extend?.start) {
      const e0 = lineExit(L.mu, L.d, -sgn),
        t0 = dot(sub(e0, L.mu), L.d);
      const k = bodyCut(true);
      if (
        j === 0 &&
        name === "横" &&
        seg.length &&
        crossingBlock(seg[0], seg[Math.min(k, seg.length - 1)], -sgn)
      ) {
        ctx.bodyLimited = true;
        seg = seg.slice(k);
        notes.push(
          `起端落在十字交叉块里：从块的内侧边 ${seg[0].map((v) => Math.round(v)).join(",")} 起笔，不穿到出墨迹处 ${e0.map((v) => Math.round(v)).join(",")}`,
        );
      } else
        seg = [
          e0,
          ...seg.filter((p) => (dot(sub(p, L.mu), L.d) - t0) * sgn >= -0.5),
        ];
      straightEnds.start = true;
    }
    if (j === legs.length - 1 || leg.extend?.end) {
      const e1 = lineExit(L.mu, L.d, sgn),
        t1 = dot(sub(e1, L.mu), L.d);
      seg = [
        ...seg.filter((p) => (t1 - dot(sub(p, L.mu), L.d)) * sgn >= -0.5),
        e1,
      ];
      straightEnds.end = true;
    }
  }
  return seg;
}

export function traceLegs(ctx, layout, { segs, pieIdx }, straightEndsLeg) {
  const { legs, dense, step } = layout;
  const { name } = ctx;
  const legDirs = endDirections(legs);
  const straightEnds = { start: false, end: straightEndsLeg };
  const out = [];
  legs.forEach((leg, j) => {
    let seg = segs[j];
    let link = [];
    if (
      j > 0 &&
      !(legs[j - 1].line && leg.line) &&
      !(name === "撇折" && pieIdx >= 0) &&
      leg.chamferFrom !== j - 1
    ) {
      const a = legs[j - 1].lastIdx,
        b = leg.firstIdx;
      if (b > a + 1)
        link = resampleN(
          dense.slice(a, b + 1),
          Math.max(2, Math.round(((b - a) * step) / STATION_STEP)),
        ).slice(1, -1);
      link = link.map((p, i) => {
        if (i === 0 || i === link.length - 1) return p;
        let x = 0,
          y = 0,
          c = 0;
        for (
          let j = Math.max(0, i - 2);
          j <= Math.min(link.length - 1, i + 2);
          j++
        ) {
          x += link[j][0];
          y += link[j][1];
          c++;
        }
        return [x / c, y / c];
      });
    }
    if (out.length && link.length) out.push(...link);
    seg = extendStraight(ctx, layout, j, seg, straightEnds);
    if (out.length && seg.length) out.push([...out.at(-1)], seg[0]);
    out.push(...seg);
    if (legs[j + 1]?.tinyHook) ctx.stemEndAt = out.length;
  });
  ctx.points = out.filter(
    (p, i) =>
      !i || Math.hypot(p[0] - out[i - 1][0], p[1] - out[i - 1][1]) > 0.3,
  );
  recordLegs(ctx, legs, legDirs, dense);
  return straightEnds;
}

function recordLegs(ctx, legs, legDirs, dense) {
  ctx.legDirs = legDirs;
  ctx.dense = dense;
  ctx.legProfiles = legs.map((leg) => ({
    len: leg.len,
    straight: !!leg.line,
    hook: !!leg.hook,
    stations: leg.profileStations ?? [],
  }));

  ctx.legs = legs.map((leg) => ({
    from: leg.from,
    to: leg.to,
    len: Math.round(leg.len),
    valid: leg.validW?.length ?? null,
    stationCount: leg.allStations?.length ?? null,
    tinyHook: !!leg.tinyHook,
    hook: !!leg.hook,
    startLine: leg.startLine ?? null,
    line: leg.line
      ? {
          mu: leg.line.mu.map((v) => Math.round(v * 10) / 10),
          d: leg.line.d.map((v) => Math.round(v * 1000) / 1000),
        }
      : null,
    endDev: leg.endDev ?? null,
    stations: leg.stations ?? null,
    allStations: leg.allStations ?? null,
    first: leg.firstIdx,
    last: leg.lastIdx,
    center: leg.center.map((p) => p.map((v) => Math.round(v * 10) / 10)),
    extend: leg.extend ?? null,
  }));
}
