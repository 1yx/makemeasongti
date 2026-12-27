// 连接相邻笔段。先定接缝，再裁掉两条中线在转角处的多余部分。
import { AXIS_SNAP } from "./parameters.mjs";
import { polylineLength } from "./polyline.mjs";
import { add, cross, dot, median, rad, sub, unit } from "./vectors.mjs";

// 撇折的外尖与内凹口夹出接头。把两者的中点分别投影到撇和折的走向。
function joinSlopingFold(legs, { name, ring0, rings, D, scale, notes }) {
  let pieIdx = -1,
    pieLen = 0;
  legs.forEach((l, i) => {
    if (
      i < legs.length - 1 &&
      !l.line &&
      l.center.length >= 3 &&
      l.len > pieLen
    ) {
      pieIdx = i;
      pieLen = l.len;
    }
  });
  if (name === "撇折" && pieIdx >= 0 && pieIdx + 1 < legs.length) {
    const zheIdx = legs.length - 1,
      pie = legs[pieIdx],
      zhe = legs[zheIdx];
    const tipV = ring0.reduce((b, p) => (p[0] < b[0] ? p : b), ring0[0]);
    const chainsHere = (rings.straight ?? [])
      .filter(([ri]) => rings[ri] === ring0)
      .map(([, a0, a1]) => ({
        a0,
        a1,
        len: polylineLength(ring0.slice(a0, a1 + 1)),
      }))
      .filter(
        (c) =>
          c.len >= 8 &&
          (Math.hypot(ring0[c.a0][0] - tipV[0], ring0[c.a0][1] - tipV[1]) <
            1.5 ||
            Math.hypot(ring0[c.a1][0] - tipV[0], ring0[c.a1][1] - tipV[1]) <
              1.5),
      )
      .sort((x, y) => x.len - y.len);
    const E = chainsHere.length
      ? [
          (ring0[chainsHere[0].a0][0] + ring0[chainsHere[0].a1][0]) / 2,
          (ring0[chainsHere[0].a0][1] + ring0[chainsHere[0].a1][1]) / 2,
        ]
      : tipV;
    const pieEnd0 = pie.center.at(-1),
      zheStart0 = zhe.center[0];
    const tPie = unit(
        sub(pieEnd0, pie.center[Math.max(0, pie.center.length - 6)]),
      ),
      tZhe = unit(sub(zhe.center.at(-1), zheStart0));
    let nInner = [-tPie[1], tPie[0]];
    if (dot(nInner, sub(zheStart0, pieEnd0)) < 0)
      nInner = [-nInner[0], -nInner[1]];
    const N = add(pieEnd0, nInner, D(pieEnd0) / scale),
      M = [(E[0] + N[0]) / 2, (E[1] + N[1]) / 2];
    const foot = (P, P0, t) => add(P0, t, dot(sub(P, P0), t));
    const A = foot(M, pieEnd0, tPie),
      S = foot(M, zheStart0, tZhe);
    const aAlong = dot(sub(A, pieEnd0), tPie),
      eAlong = dot(sub(E, pieEnd0), tPie),
      sBack = dot(sub(S, zheStart0), tZhe);
    const joint =
      aAlong > 0 &&
      aAlong < eAlong + 30 &&
      sBack < 40 &&
      Math.hypot(A[0] - S[0], A[1] - S[1]) < 120
        ? { A, S, M }
        : null;
    if (!joint)
      notes.push(
        `撇折接头：几何不合（A 沿撇 ${aAlong.toFixed(0)}／E ${eAlong.toFixed(0)}，S 沿折 ${sBack.toFixed(0)}），不接`,
      );
    if (joint) {
      pie.center = [...pie.center, joint.A];
      zhe.center = [joint.S, ...zhe.center];
      if (zheIdx > pieIdx + 1) {
        notes.push(`撇折接头：并掉折尖处 ${zheIdx - pieIdx - 1} 条小腿`);
        legs.splice(pieIdx + 1, zheIdx - pieIdx - 1);
      }
      notes.push(
        `撇折接头（脚中段）：端边中点 ${E.map((v) => Math.round(v))} 凹口 ${N.map((v) => Math.round(v))}，撇止于 ${joint.A.map((v) => Math.round(v))}，折从 ${joint.S.map((v) => Math.round(v))} 起`,
      );
    }
  }
  return pieIdx;
}

function startLine(leg) {
  const c = leg.center;
  if (c.length < 6) return null;
  const cum = [0];
  for (let i = 1; i < c.length; i++)
    cum.push(
      cum.at(-1) + Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]),
    );
  let n = 1;
  while (n < c.length && cum[n] < 110) n++;
  const pts = c.slice(0, n);
  if (pts.length < 6 || cum[n - 1] < Math.min(80, 0.6 * leg.len)) return null;
  const mu = pts.reduce((acc, p) => add(acc, p, 1 / pts.length), [0, 0]);
  let xx = 0,
    xy = 0,
    yy = 0;
  for (const p of pts) {
    const d = sub(p, mu);
    xx += d[0] * d[0];
    xy += d[0] * d[1];
    yy += d[1] * d[1];
  }
  const phi = 0.5 * Math.atan2(2 * xy, xx - yy),
    d = [Math.cos(phi), Math.sin(phi)],
    nn = [-d[1], d[0]];
  const res = pts
    .map((p) => Math.abs(dot(sub(p, mu), nn)))
    .sort((x, y) => x - y);
  return res[Math.floor(res.length * 0.9)] <= 4 ? { mu, d } : null;
}

function cornerTurn(ring, i) {
  const n = ring.length,
    same = (p, q) => p[0] === q[0] && p[1] === q[1];
  let a0 = i,
    a2 = i;
  do {
    a0 = (a0 - 1 + n) % n;
  } while (same(ring[a0], ring[i]) && a0 !== i);
  do {
    a2 = (a2 + 1) % n;
  } while (same(ring[a2], ring[i]) && a2 !== i);
  const p0 = ring[a0],
    p1 = ring[i],
    p2 = ring[a2];
  let t =
    Math.atan2(p2[1] - p1[1], p2[0] - p1[0]) -
    Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
  while (t > Math.PI) t -= 2 * Math.PI;
  while (t < -Math.PI) t += 2 * Math.PI;
  return Math.abs(t);
}

// 两轴交点必须靠近真实折点。优先沿边缘已有的斜切线，否则按角平分线截短。
function chamfer(j, legs, segs, hookLeg, { rings, ring0, notes }) {
  if (
    !(legs[j - 1].line && segs[j - 1].length && segs[j].length) ||
    j === hookLeg
  )
    return;
  const L2 = legs[j].line ?? startLine(legs[j]);
  if (!L2) return;
  if (!legs[j].line) legs[j].startLine = L2;
  const u =
    dot(legs[j - 1].line.d, legs[j - 1].chord) >= 0
      ? legs[j - 1].line.d
      : [-legs[j - 1].line.d[0], -legs[j - 1].line.d[1]];
  const v = dot(L2.d, legs[j].chord) >= 0 ? L2.d : [-L2.d[0], -L2.d[1]];
  const den = cross(u, v);
  if (Math.abs(den) < Math.sin(rad(35))) return;
  const w = (median(legs[j - 1].validW) + median(legs[j].validW)) / 2;
  const t = cross(sub(L2.mu, legs[j - 1].line.mu), v) / den,
    P = add(legs[j - 1].line.mu, u, t);
  const near =
    Math.hypot(
      P[0] - legs[j - 1].center.at(-1)[0],
      P[1] - legs[j - 1].center.at(-1)[1],
    ) <=
      2.5 * w + 20 &&
    Math.hypot(P[0] - legs[j].center[0][0], P[1] - legs[j].center[0][1]) <=
      2.5 * w + 20;
  if (!near) return;
  const awayPrev = den > 0 ? [u[1], -u[0]] : [-u[1], u[0]],
    awayNext = den > 0 ? [v[1], -v[0]] : [-v[1], v[0]];
  const c = 0.2 * w;
  let e = unit(sub(v, u));
  const chains = (rings.straight ?? [])
    .filter(([ri, a0, a1]) => rings[ri] === ring0)
    .map(([, a0, a1]) => ({
      a0,
      a1,
      mid: [
        (ring0[a0][0] + ring0[a1][0]) / 2,
        (ring0[a0][1] + ring0[a1][1]) / 2,
      ],
      len: polylineLength(ring0.slice(a0, a1 + 1)),
    }))
    .filter(
      (ch) =>
        ch.len >= 8 &&
        Math.hypot(ch.mid[0] - P[0], ch.mid[1] - P[1]) <= 1.5 * w + 20 &&
        (dot(sub(ch.mid, P), awayPrev) > 0 ||
          dot(sub(ch.mid, P), awayNext) > 0),
    )
    .map((ch) => ({ ...ch, d: unit(sub(ring0[ch.a1], ring0[ch.a0])) }))
    .filter(
      (ch) => Math.abs(cross(u, ch.d)) > 0.2 && Math.abs(cross(v, ch.d)) > 0.2,
    )
    .sort((x, y) => y.len - x.len);
  if (!chains.length) {
    const eOut = unit(add(awayPrev, awayNext, 1));
    const reach = Math.min(
      3 * w,
      Math.max(
        w + 20,
        w /
          2 /
          Math.max(0.1, Math.sin(0.5 * Math.asin(Math.min(1, Math.abs(den))))) +
          12,
      ),
    );
    const cand = ring0
      .map((q, qi) => ({
        q,
        qi,
        s: dot(sub(q, P), eOut),
        r: Math.hypot(q[0] - P[0], q[1] - P[1]),
      }))
      .filter((o) => o.r <= reach && o.s > 0.3 * o.r)
      .sort((x, y) => y.s - x.s);
    if (cand.length && cornerTurn(ring0, cand[0].qi) >= rad(40)) {
      if (legs[j].line) {
        segs[j - 1] = segs[j - 1].filter((p) => dot(sub(p, P), u) <= 0.5);
        segs[j - 1].push(P);
        segs[j] = segs[j].filter((p) => dot(sub(p, P), v) >= -0.5);
        segs[j].unshift(P);
      }
      notes.push(
        `腿 ${j}／${j + 1} 的拐角外侧是尖角 ${cand[0].q.map(Math.round)}，中线经过拐角 ${P.map(Math.round)}，不切角`,
      );
      return;
    }
  }
  let eUsed = chains.length ? chains[0].d : e;
  const a = c / Math.abs(cross(u, eUsed));
  let b = (-a * cross(u, eUsed)) / cross(v, eUsed);
  if (b < 0) {
    eUsed = e;
    b = (a * Math.abs(cross(u, e))) / Math.abs(cross(v, e));
  }
  if (Math.abs(b) > w + 30) return;
  const A1 = add(P, u, -a),
    A2 = add(P, v, b);
  segs[j - 1] = segs[j - 1].filter((p) => dot(sub(p, A1), u) <= 0.5);
  segs[j - 1].push(A1);
  segs[j] = segs[j].filter((p) => dot(sub(p, A2), v) >= -0.5);
  if (!legs[j].line) {
    const alongOf = (p) => dot(sub(p, A2), v),
      run = segs[j].filter((p) => alongOf(p) > 0.3 * w && alongOf(p) <= w);
    if (run.length >= 4) {
      const n2 = run.length,
        mu2 = run.reduce((acc, p) => add(acc, p, 1 / n2), [0, 0]);
      let xx2 = 0,
        xy2 = 0,
        yy2 = 0;
      for (const p of run) {
        const d = sub(p, mu2);
        xx2 += d[0] * d[0];
        xy2 += d[0] * d[1];
        yy2 += d[1] * d[1];
      }
      const d2 = unit([
          Math.cos(0.5 * Math.atan2(2 * xy2, xx2 - yy2)),
          Math.sin(0.5 * Math.atan2(2 * xy2, xx2 - yy2)),
        ]),
        nPerp = [-d2[1], d2[0]];
      if (run.every((p) => Math.abs(dot(sub(p, mu2), nPerp)) <= 0.6))
        segs[j] = segs[j].map((p) =>
          alongOf(p) < 0.3 * w ? add(p, nPerp, -dot(sub(p, mu2), nPerp)) : p,
        );
    }
  }
  segs[j].unshift(A2);
  legs[j].chamferFrom = j - 1;
  notes.push(
    `腿 ${j}／${j + 1} 的拐角切角：交点 ${P.map(Math.round)}，横段止于 ${A1.map(Math.round)}、下一段从 ${A2.map(Math.round)} 起${legs[j].line ? "" : "（下一段按起笔 110 单位的直线）"}，切角线${chains.length ? "平行折角衬线边" : "取角平分线"}，离交点 ${c.toFixed(1)}`,
  );
}

// 弯段接钩时，转角的骨架会偏向内侧。用两段的实际出入方向补回折角。
function joinCurvedHook(hookLeg, legs, segs, notes) {
  const j = hookLeg;
  if (
    j > 0 &&
    !legs[j - 1].line &&
    legs[j - 1].center.length >= 6 &&
    legs[j].center.length &&
    segs[j - 1].length &&
    segs[j].length
  ) {
    const prev = legs[j - 1],
      center0 = prev.center,
      centerW0 = prev.centerW ?? [],
      seg0 = segs[j - 1];
    const restore = () => {
      prev.center = center0;
      prev.centerW = centerW0;
      segs[j - 1] = seg0;
    };
    const cw = prev.centerW ?? [],
      widths = cw.filter((v) => v != null).sort((a, b) => a - b),
      modeW = widths.length ? median(widths) : null;
    let keep = prev.center.length,
      cutNote = null;
    if (modeW)
      while (
        keep > 6 &&
        cw[keep - 1] != null &&
        cw[keep - 1] > modeW * 1.08 + 2
      )
        keep--;
    if (keep < prev.center.length) {
      cutNote = `弯接钩：横段末 ${prev.center.length - keep} 站并进了钩的墨（宽度 ${cw
        .slice(keep)
        .filter((v) => v != null)
        .map((v) => Math.round(v))
        .join("、")} 对笔身 ${Math.round(modeW)}），不取`;
      prev.center = prev.center.slice(0, keep);
      prev.centerW = cw.slice(0, keep);
      segs[j - 1] = segs[j - 1].slice(0, keep);
    }
    const c = prev.center;
    const cum = [0];
    for (let i = c.length - 1; i > 0; i--)
      cum.push(
        cum.at(-1) + Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]),
      );
    let n = 1;
    while (n < c.length && cum[n] < 110) n++;
    const pts = c.slice(c.length - n);
    let endLine = null;
    if (pts.length >= 6 && cum[n - 1] >= Math.min(80, 0.6 * prev.len)) {
      const mu = pts.reduce((acc, p) => add(acc, p, 1 / pts.length), [0, 0]);
      let xx = 0,
        xy = 0,
        yy = 0;
      for (const p of pts) {
        const d = sub(p, mu);
        xx += d[0] * d[0];
        xy += d[0] * d[1];
        yy += d[1] * d[1];
      }
      const phi = 0.5 * Math.atan2(2 * xy, xx - yy),
        d = [Math.cos(phi), Math.sin(phi)],
        nn = [-d[1], d[0]];
      const res = pts
        .map((p) => Math.abs(dot(sub(p, mu), nn)))
        .sort((x, y) => x - y);
      if (res[Math.floor(res.length * 0.9)] <= 4) endLine = { mu, d };
    }
    if (!endLine) {
      restore();
    }
    if (endLine) {
      const u =
        dot(endLine.d, sub(c.at(-1), c[0])) >= 0
          ? endLine.d
          : [-endLine.d[0], -endLine.d[1]];
      const hd = unit(sub(legs[j].points.at(-1), legs[j].points[0])),
        v =
          Math.abs(hd[1]) <= Math.sin(rad(AXIS_SNAP))
            ? [Math.sign(hd[0]) || 1, 0]
            : Math.abs(hd[0]) <= Math.sin(rad(AXIS_SNAP))
              ? [0, Math.sign(hd[1]) || 1]
              : hd;
      const den = cross(u, v);
      const rightEndUp = u[0] > Math.cos(rad(35)) && v[1] > Math.cos(rad(35));
      if (!(Math.abs(den) >= Math.sin(rad(35)))) restore();
      if (!(rightEndUp && Math.abs(den) >= Math.sin(rad(35)))) restore();
      else if (cutNote) notes.push(cutNote);
    }
  }
}

export function connectLegs(ctx, { legs, hookLeg }) {
  const pieIdx = joinSlopingFold(legs, ctx);
  const segs = legs.map((leg) => leg.center.slice());
  for (let j = 1; j < legs.length; j++) chamfer(j, legs, segs, hookLeg, ctx);
  joinCurvedHook(hookLeg, legs, segs, ctx.notes);
  return { segs, pieIdx };
}
