// 沿笔段取横截面。每个测站保留两侧交点、法向和宽度，便于检查采样是否跨入衬线或邻笔。
import { outerSide } from "./body.mjs";
import {
  BLOCK_MAX,
  GRAZE_MIN,
  MAX_WIDTH,
  STATION_STEP,
  WIDTH_JUMP,
} from "./parameters.mjs";
import { add, cross, dot, rad, sub, unit } from "./vectors.mjs";

export function prepareIntersections(ctx) {
  const { ring0, inside } = ctx;
  const rayHit = (p, d) => {
    let best = null;
    for (let i = 0; i < ring0.length; i++) {
      const A = ring0[i],
        B = ring0[(i + 1) % ring0.length],
        e = sub(B, A),
        den = cross(d, e);
      if (Math.abs(den) < 1e-9) continue;
      const ac = sub(A, p),
        t = cross(ac, d) / den,
        s = cross(ac, e) / den;
      if (t < 0 || t > 1 || s < 0.75) continue;
      if (!best || s < best.s) {
        const en = unit([-e[1], e[0]]);
        best = {
          s,
          p: add(p, d, s),
          grazing: Math.abs(dot(d, en)),
          normal: dot(en, d) > 0 ? [-en[0], -en[1]] : en,
        };
      }
    }
    return best;
  };
  const lineExit = (mu, d, sign) => {
    let hi = 0;
    while (hi < 2000 && inside(add(mu, d, sign * (hi + 2)))) hi += 2;
    if (hi >= 2000) return add(mu, d, 0);
    let lo = hi;
    for (let k = 0; k < 4; k++) {
      const mid = (lo + hi) / 2;
      if (inside(add(mu, d, sign * mid))) lo = mid;
      else hi = mid;
    }
    return add(mu, d, sign * Math.max(0, lo - 0.5));
  };
  ctx.rayHit = rayHit;
  ctx.lineExit = lineExit;
}

// 钩段按整段方向取截面，其他弯曲段使用局部切线。射线擦过边缘时宽度不可靠。
function sampleStations(leg, li, { dense, stride, hookLeg, dir, h }, rayHit) {
  const hookDir0 = unit(sub(leg.points.at(-1), leg.points[0]));
  const hookDir =
    Math.abs(hookDir0[1]) <= Math.sin(rad(20))
      ? [Math.sign(hookDir0[0]) || 1, 0]
      : Math.abs(hookDir0[0]) <= Math.sin(rad(20))
        ? [0, Math.sign(hookDir0[1]) || 1]
        : hookDir0;
  const idx = [];
  for (let i = leg.from + Math.floor(stride / 2); i < leg.to; i += stride)
    idx.push(i);
  if (!idx.length) idx.push(Math.round((leg.from + leg.to) / 2));
  const travel = dot(
    sub(dense[leg.to], dense[leg.from]),
    leg.line?.d ?? [1, 0],
  );
  const stations = idx.map((i) => {
    const d = leg.line
      ? travel >= 0
        ? leg.line.d
        : [-leg.line.d[0], -leg.line.d[1]]
      : li === hookLeg
        ? hookDir
        : dir(dense[Math.max(leg.from, i - h)], dense[Math.min(leg.to, i + h)]);
    let n = [-d[1], d[0]];
    if (dot(n, outerSide(d)) < 0) n = [-n[0], -n[1]];
    const fo = rayHit(dense[i], n),
      fi = rayHit(dense[i], [-n[0], -n[1]]);
    const w = fo && fi ? fo.s + fi.s : null;
    return {
      i,
      p: dense[i],
      d,
      n,
      fo,
      fi,
      w,
      ok:
        !!(fo && fi) &&
        w <= MAX_WIDTH &&
        fo.grazing >= Math.cos(rad(GRAZE_MIN)) &&
        fi.grazing >= Math.cos(rad(GRAZE_MIN)),
    };
  });
  return stations;
}

// 宽度短暂增加又回到笔身宽，通常对应接合块或衬线。单向变宽的笔端仍属于笔身。
// 临近转折处保留一个笔宽，避免把相邻两段的真实交点标成凸块。
function markWidening(leg, li, { step, legs, hookLeg }, name, stations) {
  const widthsOk = stations
    .filter((s) => s.ok)
    .map((s) => s.w)
    .sort((a, b) => a - b);
  const wBand =
    widthsOk.length >= 4 ? widthsOk[Math.floor(widthsOk.length * 0.2)] : null;
  const wide = stations.map(
    (s) => !!(wBand && s.ok && s.w > wBand * WIDTH_JUMP + 4),
  );
  const inBand = stations.map(
    (s) =>
      !!(wBand && s.ok && s.w >= 0.6 * wBand && s.w <= wBand * WIDTH_JUMP + 4),
  );
  const nearJunction = (k) =>
    (li > 0 ? (k - leg.from) * step : Infinity) <= (wBand ?? 0) ||
    (li < legs.length - 1 ? (leg.to - k) * step : Infinity) <= (wBand ?? 0);
  const count = (from, dir, pred) => {
    let n = 0;
    for (let k = from; k >= 0 && k < stations.length && pred(k); k += dir) n++;
    return n;
  };
  const runOk = wide.map(() => false);
  for (let k = 0; k < stations.length;) {
    if (!wide[k]) {
      k++;
      continue;
    }
    let j = k,
      peak = k;
    while (j < stations.length && wide[j]) {
      if (stations[j].w > stations[peak].w) peak = j;
      j++;
    }
    let before = 0;
    for (let t = k - 1; t >= 0 && inBand[t]; t--)
      if (stations[t].w <= wBand * 1.1 + 2) before++;
    const after = count(j, 1, (t) => inBand[t]);
    const rise = (peak - k) * step <= 1.2 * (wBand ?? 0),
      endW = stations[j - 1].w,
      peakW = stations[peak].w;
    const terminalSerif =
      j === stations.length &&
      before >= 2 &&
      rise &&
      endW >= 0.9 * wBand &&
      peakW - endW >= 0.2 * (peakW - wBand);
    if (
      (rise &&
        (j - 1 - peak) * step <= 1.2 * (wBand ?? 0) &&
        before >= 2 &&
        after >= 2) ||
      terminalSerif
    )
      for (let t = k; t < j; t++) runOk[t] = true;
    k = j;
  }
  const blockEligible = li !== hookLeg && !/点|捺|提|撇/.test(name ?? "");
  for (const [k, s] of stations.entries())
    s.block = blockEligible && wide[k] && runOk[k] && !nearJunction(k);
  return wBand;
}

// 从中段最近的有效位置向两侧走。遇到宽度突变时停下，允许跳过少量擦边点。
function middleInterval(stations, hook) {
  const midIdx = Math.floor(stations.length / 2);
  let seed = midIdx;
  if (!stations[seed].ok || stations[seed].block) {
    for (let d = 1; d < stations.length && seed === midIdx; d++) {
      if (stations[midIdx - d]?.ok && !stations[midIdx - d].block)
        seed = midIdx - d;
      else if (stations[midIdx + d]?.ok && !stations[midIdx + d].block)
        seed = midIdx + d;
    }
  }
  let lo = seed,
    hi = seed;
  if (stations[seed].ok) {
    const step0 = (k) => {
      const c = stations[k];
      for (let n = 1; n <= 3; n++) {
        const q = stations[k - n];
        if (!q) return null;
        if (!q.ok) continue;
        if (q.block) return null;
        const grows = !hook && q.w > c.w * WIDTH_JUMP + 4;
        return grows ? null : k - n;
      }
      return null;
    };
    while (lo > 0) {
      const n = step0(lo);
      if (n === null) break;
      lo = n;
    }
    const step1 = (k) => {
      const c = stations[k];
      for (let n = 1; n <= 3; n++) {
        const q = stations[k + n];
        if (!q) return null;
        if (!q.ok) continue;
        if (q.block) return null;
        return q.w > c.w * WIDTH_JUMP + 4 ? null : k + n;
      }
      return null;
    };
    while (hi < stations.length - 1) {
      const n = step1(hi);
      if (n === null) break;
      hi = n;
    }
  }
  return { lo, hi };
}

// 只向自由端寻找被宽块隔开的后续笔身。跨过内侧折角就会进入下一笔段。
function bodyRuns(stations, leg, legs) {
  const { lo, hi } = middleInterval(stations, leg.hook);
  const middle = [];
  for (let k = lo; k <= hi; k++)
    if (stations[k].ok && !stations[k].block) middle.push(k);
  const runs = middle.length ? [middle] : [];
  if (middle.length) {
    for (const dirSign of [-1, 1]) {
      if (dirSign < 0 ? leg !== legs[0] : leg !== legs.at(-1)) continue;
      let k = dirSign < 0 ? lo - 1 : hi + 1,
        run = null,
        skipped = 0,
        blockMax = 0;
      const fine = (k) =>
        stations[k].ok &&
        !stations[k].block &&
        (blockMax ? stations[k].w <= blockMax * 0.8 - 4 : true);
      while (k >= 0 && k < stations.length) {
        if (fine(k)) {
          (run ??= []).push(k);
          skipped = 0;
        } else {
          if (run) {
            if (run.length >= 2) runs.push(dirSign < 0 ? run.reverse() : run);
            run = null;
          }
          if (stations[k].w != null)
            blockMax = Math.max(blockMax, stations[k].w);
          if (++skipped * STATION_STEP > BLOCK_MAX) break;
        }
        k += dirSign;
      }
      if (run && run.length >= 2) runs.push(dirSign < 0 ? run.reverse() : run);
    }
  }
  runs.sort((a, b) => a[0] - b[0]);
  return { middle, runs };
}

function recordProfile(leg, stations, runs) {
  const accepted = runs.flat(),
    valid = accepted.map((k) => stations[k]);
  leg.validW = valid.map((s) => s.w);
  leg.center = [];
  leg.firstIdx = valid.length ? valid[0].i : leg.from;
  leg.lastIdx = valid.length ? valid.at(-1).i : leg.to;
  leg.runs = runs.length;
  const acceptedSet = new Set(accepted);
  leg.profileStations = stations
    .map((s, k) =>
      s.ok
        ? {
            i: s.i,
            p: s.p,
            n: s.n,
            outer: s.fo.p,
            inner: s.fi.p,
            run: acceptedSet.has(k),
          }
        : null,
    )
    .filter(Boolean);
  leg.allStations = stations.map((s) => ({
    i: s.i,
    w: s.w == null ? null : Math.round(s.w * 10) / 10,
    ok: s.ok,
    grazing:
      s.fo && s.fi
        ? [
            Math.round(s.fo.grazing * 100) / 100,
            Math.round(s.fi.grazing * 100) / 100,
          ]
        : null,
  }));
  return { valid, accepted };
}

export function measureStations(ctx, layout, leg, li) {
  const stations = sampleStations(leg, li, layout, ctx.rayHit);
  const wBand = markWidening(leg, li, layout, ctx.name, stations);
  const { middle, runs } = bodyRuns(stations, leg, layout.legs);
  const { valid, accepted } = recordProfile(leg, stations, runs);
  return { stations, wBand, middle, runs, valid, accepted };
}
