// 由测站估计笔段主轴。骨架给出初值，实际笔缘决定直线能否成立。
import {
  AXIS_SNAP,
  AXIS_SNAP_TIGHT,
  BODY_WIDTH_MIN,
  LEG_MIN,
  LINE_END_DEV,
  STRAIGHT_FORCED,
  STRAIGHT_RESIDUAL,
  STRAIGHT_TURN_MAX,
} from "./parameters.mjs";
import { add, deg, dot, median, rad, sub, unit } from "./vectors.mjs";

const snapTight = (d, ref) => {
  if (Math.abs(d[1]) <= Math.sin(rad(AXIS_SNAP_TIGHT)))
    d = [Math.sign(d[0]) || 1, 0];
  else if (Math.abs(d[0]) <= Math.sin(rad(AXIS_SNAP_TIGHT)))
    d = [0, Math.sign(d[1]) || 1];
  return dot(d, ref) < 0 ? [-d[0], -d[1]] : d;
};

// 取中部 60% 拟合主轴，以整段第 90 百分位的残差判断是否确实平直。
function fitLine(points) {
  const mid = points.slice(
    Math.floor(points.length * 0.2),
    Math.ceil(points.length * 0.8),
  );
  const mu = mid.reduce((a, p) => add(a, p, 1 / mid.length), [0, 0]);
  let xx = 0,
    xy = 0,
    yy = 0;
  for (const p of mid) {
    const d = sub(p, mu);
    xx += d[0] * d[0];
    xy += d[0] * d[1];
    yy += d[1] * d[1];
  }
  const phi = 0.5 * Math.atan2(2 * xy, xx - yy),
    d = [Math.cos(phi), Math.sin(phi)],
    n = [-d[1], d[0]];
  const res = points
    .map((p) => Math.abs(dot(sub(p, mu), n)))
    .sort((a, b) => a - b);
  return { mu, d, n, residual: res[Math.floor(res.length * 0.9)] };
}

// 微弓形的笔段用两端中点之间的弦表示。只取全段重心会把端点推向弓顶。
function refineLineByMidpoints(leg, valid, notes) {
  const L = leg.line;
  const midOf = (s) => add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2);
  const M = valid.map(midOf);
  const mid = M.slice(Math.floor(M.length * 0.1), Math.ceil(M.length * 0.9));
  const mu = mid.reduce((acc, p) => add(acc, p, 1 / mid.length), [0, 0]);
  let xx = 0,
    xy = 0,
    yy = 0;
  for (const p of mid) {
    const d = sub(p, mu);
    xx += d[0] * d[0];
    xy += d[0] * d[1];
    yy += d[1] * d[1];
  }
  const phi = 0.5 * Math.atan2(2 * xy, xx - yy);
  let d = [Math.cos(phi), Math.sin(phi)];
  const n = [-d[1], d[0]];
  const res = M.map((p) => Math.abs(dot(sub(p, mu), n))).sort((x, y) => x - y);
  if (res[Math.floor(res.length * 0.9)] > STRAIGHT_RESIDUAL) {
    if (L.d0) leg.line.d = snapTight(L.d0, L.d);
    return;
  }
  d = snapTight(d, L.d);
  const q = Math.max(2, Math.floor(M.length * 0.12)),
    mean = (pts) => pts.reduce((acc, p) => add(acc, p, 1 / pts.length), [0, 0]);
  const A = mean(M.slice(0, q)),
    B = mean(M.slice(-q)),
    chordMid = add(A, sub(B, A), 0.5),
    shift = dot(sub(chordMid, mu), [-d[1], d[0]]);
  leg.line = { ...L, mu: add(mu, [-d[1], d[0]], shift), d, n: [-d[1], d[0]] };
  notes.push(
    `腿方向按测站中点 ${deg(Math.atan2(d[1], d[0])).toFixed(1)}°，位置过两端中点连线${Math.abs(shift) >= 1 ? `（较质心侧移 ${shift.toFixed(1)}）` : ""}`,
  );
}

// 保存未吸附的方向。检查端点是否弯曲时，沿这个方向取法线，
// 否则一根略倾斜的直线也会在两个端点产生较大偏差。
function orientLine(leg) {
  if (!leg.line) return;
  leg.line.d0 = [...leg.line.d];
  if (Math.abs(leg.line.d[1]) <= Math.sin(rad(AXIS_SNAP)))
    leg.line.d = [Math.sign(leg.line.d[0]) || 1, 0];
  else if (Math.abs(leg.line.d[0]) <= Math.sin(rad(AXIS_SNAP)))
    leg.line.d = [0, Math.sign(leg.line.d[1]) || 1];
}

export function initialAxis(leg, li, { legs, hookLeg, turn, h, forced }, name) {
  leg.hook = li === hookLeg;
  const chord0 = unit(sub(leg.points.at(-1), leg.points[0]));
  const headDirOk =
    li === 0 &&
    legs.length > 1 &&
    leg.len >= 60 &&
    ((/横/.test(name ?? "") &&
      Math.abs(chord0[1]) <= 0.35 * Math.abs(chord0[0])) ||
      (/^竖/.test(name ?? "") &&
        Math.abs(chord0[0]) <= 0.35 * Math.abs(chord0[1])) ||
      (/^提/.test(name ?? "") &&
        chord0[0] > 0 &&
        chord0[1] > -0.2 * chord0[0]));
  const f = leg.len >= 120 || headDirOk ? fitLine(leg.points) : null;
  const inner = turn.slice(
    leg.from + h,
    Math.max(leg.from + h + 1, leg.to - h),
  );
  const sorted = inner.slice().sort((a, b) => a - b);
  leg.turnMax = sorted.length
    ? deg(sorted[Math.floor(sorted.length * 0.8)])
    : 0;
  const skelLine =
    li === hookLeg
      ? null
      : f &&
          f.residual <=
            (forced.has(li) ? STRAIGHT_FORCED : STRAIGHT_RESIDUAL) &&
          leg.turnMax <= STRAIGHT_TURN_MAX
        ? f
        : null;
  leg.line = skelLine;
  const tailDirOk =
    li === legs.length - 1 &&
    legs.length === 2 &&
    name === "竖折" &&
    leg.len >= LEG_MIN &&
    Math.abs(chord0[1]) <= 0.35 * Math.abs(chord0[0]);
  const byName =
    li !== hookLeg &&
    /^(横|竖)/.test(name ?? "") &&
    leg.len >= (forced.has(li) ? LEG_MIN : 60) &&
    (forced.has(li) || headDirOk || tailDirOk);
  if (byName && !leg.line) {
    const c = leg.chord,
      d =
        Math.abs(c[1]) <= Math.sin(rad(AXIS_SNAP))
          ? [Math.sign(c[0]) || 1, 0]
          : Math.abs(c[0]) <= Math.sin(rad(AXIS_SNAP))
            ? [0, Math.sign(c[1]) || 1]
            : c;
    const mid = leg.points.slice(
      Math.floor(leg.points.length * 0.2),
      Math.ceil(leg.points.length * 0.8),
    );
    leg.line = {
      mu: mid.reduce((a, p) => add(a, p, 1 / mid.length), [0, 0]),
      d,
      n: [-d[1], d[0]],
      residual: 0,
      byName: true,
    };
  }
  orientLine(leg);
  return skelLine;
}

// 端点斜切和局部凸起会干扰均值。只在接近众数宽度的样本覆盖笔段大部时采用它们。
function widthBand(valid, wBand) {
  const body = valid.filter((s) => !s.block);
  const widthBins = new Map();
  for (const s of valid) {
    const b = Math.round(s.w);
    widthBins.set(b, (widthBins.get(b) ?? 0) + 1);
  }
  const modeWidth =
    [...widthBins].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
  const fullWidth = (s) =>
    modeWidth != null &&
    s.w >= BODY_WIDTH_MIN * modeWidth &&
    s.w <= modeWidth * 1.1 + 2;
  const twoSided = body.filter(fullWidth),
    oneSided = body.filter((s) => wBand && s.w <= wBand * 1.1 + 2);
  const spread = (list) => (list.length >= 2 ? list.at(-1).i - list[0].i : 0);
  const bodyStations =
    twoSided.length >= 6 &&
    twoSided.length >= 0.5 * body.length &&
    spread(twoSided) >= 0.6 * Math.max(1, spread(body))
      ? twoSided
      : null;
  return { body, bodyStations, oneSided, modeWidth };
}

// 稳定的笔身可以修正因衬线而绕弯的骨架。若只见连续收尖，仍保留原始走向。
function fitBody(
  leg,
  li,
  { legs, hookLeg, forced },
  { valid, wBand, stations },
  name,
  skelLine,
) {
  const { body, bodyStations, oneSided, modeWidth } = widthBand(valid, wBand);
  if (leg.line?.byName) {
    const bandFit = bodyStations ?? oneSided;
    const fm =
      bandFit.length >= 6
        ? fitLine(bandFit.map((s) => add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2)))
        : null;
    if (fm && fm.residual <= STRAIGHT_FORCED) {
      leg.line = { ...fm, byName: true };
      orientLine(leg);
    } else leg.line = skelLine;
  }
  const gradualHump =
    name === "撇折" &&
    li === legs.length - 1 &&
    leg.len >= LEG_MIN &&
    Math.abs(leg.chord[1]) <= 0.35 * Math.abs(leg.chord[0]) &&
    !!bodyStations &&
    valid[0]?.w <= modeWidth * 1.2 + 2 &&
    (() => {
      const fm0 = fitLine(
        bodyStations.map((s) => add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2)),
      );
      if (fm0.residual > STRAIGHT_RESIDUAL) return false;
      const devs = valid.map((s) =>
        dot(sub(add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2), fm0.mu), fm0.n),
      );
      return (
        Math.max(...devs.map(Math.abs)) > 0.4 * modeWidth &&
        Math.abs(devs.at(-1)) < 0.15 * modeWidth
      );
    })();
  if (
    !leg.line &&
    li !== hookLeg &&
    leg.len >= LEG_MIN &&
    body.length >= 6 &&
    (stations.some((s) => s.block) || gradualHump)
  ) {
    const fm =
      gradualHump && bodyStations
        ? fitLine(
            bodyStations.map((s) => add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2)),
          )
        : fitLine(body.map((s) => add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2)));
    if (fm.residual <= (forced.has(li) ? STRAIGHT_FORCED : STRAIGHT_RESIDUAL)) {
      leg.line = { ...fm };
      orientLine(leg);
    }
  }
  const tight =
    (stations.some((s) => s.block) || leg.line?.byName) && leg.line
      ? oneSided
      : body;
  const fitStations =
    leg.line && body.length >= 6 ? (tight.length >= 6 ? tight : body) : valid;
  return { bodyStations, fitStations };
}

// 两侧轮廓同时偏离主轴才表明端点转弯。单侧的突起通常只是装饰。
export function refineAxis(leg, li, layout, profile, ctx, skelLine) {
  const { valid, middle, accepted } = profile;
  const { notes, name } = ctx;
  const { bodyStations, fitStations } = fitBody(
    leg,
    li,
    layout,
    profile,
    name,
    skelLine,
  );
  if (leg.line && valid.length) {
    const L = leg.line;
    const nn =
      fitStations[
        Math.min(
          Math.max(0, middle.length ? middle[0] - accepted[0] : 0),
          fitStations.length - 1,
        )
      ].n;
    const off =
      median(fitStations.map((s) => dot(sub(s.fo.p, L.mu), nn))) -
      median(fitStations.map((s) => s.w)) / 2;
    L.mu = add(L.mu, nn, off);
    L.n = nn;
    const n0 = L.d0 ? [-L.d0[1], L.d0[0]] : nn;
    const along = (p) => dot(sub(p, L.mu), n0),
      q = Math.max(2, Math.floor(fitStations.length * 0.2));
    const oAll = median(fitStations.map((s) => along(s.fo.p))),
      iAll = median(fitStations.map((s) => along(s.fi.p)));
    const bend = (region) => {
      const o = median(region.map((s) => along(s.fo.p))) - oAll,
        i = median(region.map((s) => along(s.fi.p))) - iAll;
      return o * i > 0 ? Math.min(Math.abs(o), Math.abs(i)) : 0;
    };
    leg.endDev = Math.max(
      bend(fitStations.slice(0, q)),
      bend(fitStations.slice(-q)),
    );
    leg.stations = valid.map((s) => ({
      i: s.i,
      p: s.p.map((v) => Math.round(v * 10) / 10),
      w: Math.round(s.w * 10) / 10,
      outer: s.fo.p.map((v) => Math.round(v)),
      inner: s.fi.p.map((v) => Math.round(v)),
    }));
    if (leg.endDev > LINE_END_DEV) leg.line = null;
  }
  if (leg.line && valid.length)
    refineLineByMidpoints(leg, bodyStations ?? fitStations, notes);
}
