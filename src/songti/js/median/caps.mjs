// 从笔缘的收拢处推定起收点。平整端面与圆头分别处理。
import { CAP_MAX, CAP_REACH, LEG_MIN } from "./parameters.mjs";
import { polylineLength, segDist } from "./polyline.mjs";
import { add, cross, dot, median, rad, sub, unit } from "./vectors.mjs";

// 由端部切线与较长的笔身弦共同确定轴向。斜切时优先取两者的交点，
// 夹角太小、交点落在后方或笔身过短时，改用端面中心。
function axisOnCap(ptsBefore, cut, local, cap, inside) {
  const rest = ptsBefore.slice(cut);
  if (rest.length < 3) return null;
  const cum = [0];
  for (let i = 1; i < rest.length; i++)
    cum.push(
      cum.at(-1) +
        Math.hypot(rest[i][0] - rest[i - 1][0], rest[i][1] - rest[i - 1][1]),
    );
  const total = cum.at(-1);
  if (total < 60) return null;
  const at = (d) => {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    return rest[i];
  };
  const a = at(Math.min(30, total * 0.4)),
    b = at(Math.min(90, total * 0.8));
  let u = unit(sub(a, b));
  let i0 = 0;
  while (i0 < local.length && segDist(local[i0], cap.C, cap.V) < 8) i0++;
  const body = [];
  for (let i = i0; i < local.length; i++) {
    if (
      body.length &&
      Math.hypot(local[i][0] - local[i0][0], local[i][1] - local[i0][1]) > 60
    )
      break;
    body.push(local[i]);
  }
  if (body.length >= 4) {
    const n = body.length,
      mu = body.reduce((acc, p) => add(acc, p, 1 / n), [0, 0]);
    let xx = 0,
      xy = 0,
      yy = 0;
    for (const p of body) {
      const d = sub(p, mu);
      xx += d[0] * d[0];
      xy += d[0] * d[1];
      yy += d[1] * d[1];
    }
    const phi = 0.5 * Math.atan2(2 * xy, xx - yy),
      d = [Math.cos(phi), Math.sin(phi)];
    const sign = dot(d, sub(body[0], body.at(-1))) >= 0 ? 1 : -1;
    const local = [d[0] * sign, d[1] * sign];
    if (dot(local, u) > Math.cos(rad(25))) u = unit(add(u, local, 2));
  }
  const e = sub(cap.V, cap.C),
    den = cross(u, e);
  if (
    Math.abs(den) <
    Math.sin(rad(30)) * Math.hypot(e[0], e[1]) * Math.hypot(u[0], u[1])
  )
    return null;
  const ac = sub(cap.C, a),
    t = cross(ac, e) / den,
    s = cross(ac, u) / den;
  if (t < 0) return null;
  const X =
      s >= 0.15 && s <= 0.85
        ? add(a, u, t)
        : add(cap.C, e, Math.max(0.15, Math.min(0.85, s))),
    tangent = unit(e),
    normal = [-tangent[1], tangent[0]];
  return add(
    X,
    inside(add(X, normal, 2)) ? normal : [-normal[0], -normal[1]],
    2,
  );
}

// 合并相邻共线边，沿笔身方向寻找相交的端面。两侧的长直边不参与。
function capFinder({ rings, ring0, inside }) {
  const ring = ring0,
    n = ring.length;
  const chains = [];
  let cur = null;
  for (const [ri, a0, a1] of rings.straight ?? []) {
    if (ri !== rings.indexOf(ring)) continue;
    const d = unit(sub(ring[a1], ring[a0]));
    if (cur && cur[1] === a0 && Math.abs(cross(cur[2], d)) < 0.02) {
      cur[1] = a1;
      cur[2] = d;
    } else {
      cur = [a0, a1, d];
      chains.push(cur);
    }
  }
  const rayHit2 = (p, d) => {
    let best = null;
    for (let i = 0; i < n; i++) {
      const A = ring[i],
        B = ring[(i + 1) % n],
        e = sub(B, A),
        den = cross(d, e);
      if (Math.abs(den) < 1e-9) continue;
      const ac = sub(A, p),
        t = cross(ac, d) / den,
        s = cross(ac, e) / den;
      if (t < 0 || t > 1 || s <= 0 || s > CAP_REACH) continue;
      if (!best || s < best.s) best = { s, p: add(p, d, s) };
    }
    return best;
  };
  const chainsAll = chains
    .map(([a0, a1]) => ({
      a0,
      a1,
      len: polylineLength(ring.slice(a0, a1 + 1)),
      mid: [(ring[a0][0] + ring[a1][0]) / 2, (ring[a0][1] + ring[a1][1]) / 2],
    }))
    .filter((c) => c.len >= 8 && c.len <= CAP_MAX);
  const segIntersect = (p, d, A, B) => {
    const e = sub(B, A),
      den = cross(d, e);
    if (Math.abs(den) < 1e-9) return false;
    const ac = sub(A, p),
      t = cross(ac, d) / den,
      s = cross(ac, e) / den;
    return t >= 0 && t <= 1 && s > 0 && s <= CAP_REACH;
  };
  const capFor = (endPoint, d, side) => {
    const hit = rayHit2(endPoint, d),
      H = hit?.p ?? endPoint;
    const dist = (c) =>
      Math.hypot(c.mid[0] - endPoint[0], c.mid[1] - endPoint[1]);
    const endUnit = unit(d);
    const usable = chainsAll.filter(
      (c) =>
        Math.abs(cross(unit(sub(ring[c.a1], ring[c.a0])), endUnit)) >=
        Math.sin(rad(25)),
    );
    if (!usable.length) return null;
    let cands = usable.filter((c) =>
      segIntersect(endPoint, d, ring[c.a0], ring[c.a1]),
    );
    if (!cands.length)
      cands = usable.filter((c) =>
        ring
          .slice(c.a0, c.a1 + 1)
          .some((v) => Math.hypot(v[0] - H[0], v[1] - H[1]) <= 15),
      );
    if (!cands.length) cands = usable.filter((c) => dist(c) <= 40);
    if (!cands.length) return null;
    const c = cands.sort((x, y) => dist(x) - dist(y))[0];
    const tangent = unit(sub(ring[c.a1], ring[c.a0])),
      normal = [-tangent[1], tangent[0]];
    const inward = inside(add(c.mid, normal, 2))
      ? normal
      : [-normal[0], -normal[1]];
    return {
      C: ring[c.a0],
      V: ring[c.a1],
      M: add(c.mid, inward, 2),
      len: c.len,
    };
  };
  return capFor;
}

function pointBack(pts, side, backUnits) {
  const seq = side === "start" ? pts.slice() : [...pts].reverse();
  let acc = 0;
  for (let i = 1; i < seq.length; i++) {
    const d = Math.hypot(seq[i][0] - seq[i - 1][0], seq[i][1] - seq[i - 1][1]);
    if (acc + d >= backUnits) {
      const t = d ? (backUnits - acc) / d : 0;
      return [
        seq[i - 1][0] + (seq[i][0] - seq[i - 1][0]) * t,
        seq[i - 1][1] + (seq[i][1] - seq[i - 1][1]) * t,
      ];
    }
    acc += d;
  }
  return seq.at(-1);
}

// 方向只从端部所在的那一段量取，避免跨过转折后取到上一段的走向。
function legDirection(ctx, side, legIndex = null) {
  const leg =
      legIndex === null
        ? side === "start"
          ? ctx.legs[0]
          : ctx.legs.at(-1)
        : ctx.legs[legIndex],
    c = leg?.center ?? [];
  if (c.length < 2) return null;
  const seq = side === "start" ? c : [...c].reverse();
  const cum = [0];
  for (let i = 1; i < seq.length; i++)
    cum.push(
      cum.at(-1) +
        Math.hypot(seq[i][0] - seq[i - 1][0], seq[i][1] - seq[i - 1][1]),
    );
  const total = cum.at(-1);
  const at = (d) => {
    if (d <= 0) return seq[0];
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    return seq[i];
  };
  const far = Math.min(total, 120),
    near = Math.min(total, 30);
  return unit(sub(at(far), at(far - near < 10 ? 0 : near)));
}

function endDirection(ctx, side, pts) {
  const inward = legDirection(ctx, side);
  return inward
    ? [-inward[0], -inward[1]]
    : unit(
        sub(side === "start" ? pts[0] : pts.at(-1), pointBack(pts, side, 30)),
      );
}

function findEnd(ctx, side, pts, capFor) {
  const { notes } = ctx;
  let cap = capFor(
    side === "start" ? pts[0] : pts.at(-1),
    endDirection(ctx, side, pts),
    side,
  );
  const spur0 = ctx.legs[0],
    inward0 = ctx.legs.length > 1 ? legDirection(ctx, "start", 1) : null;
  const spurChord =
    spur0.center?.length >= 2
      ? unit(sub(spur0.center.at(-1), spur0.center[0]))
      : null;
  const sideways =
    !/^(横|竖|提)/.test(ctx.name ?? "") &&
    !!(inward0 && spurChord && dot(spurChord, inward0) < Math.cos(rad(30)));
  if (
    (!cap || sideways) &&
    side === "start" &&
    ctx.legs.length > 1 &&
    spur0.len < LEG_MIN &&
    !spur0.line &&
    spur0.valid != null &&
    (spur0.valid < 0.6 * spur0.stationCount || sideways)
  ) {
    const inward = inward0,
      o = ctx.legs[1].center?.[0];
    if (inward && o) {
      const c2 = capFor(o, [-inward[0], -inward[1]], side);
      const idx = pts.findIndex(
        (p) => Math.hypot(p[0] - o[0], p[1] - o[1]) < 2,
      );
      if (c2 && idx > 0) {
        cap = c2;
        pts = pts.slice(idx);
        notes.push(
          `起端：首腿是起笔斜面里的细刺（${spur0.len} 单位，有效测站 ${spur0.valid}/${spur0.stationCount}${sideways ? "，横在笔身头上" : ""}），去掉它，从斜面起笔`,
        );
      }
    }
  }
  return { pts, cap };
}

// 沿两个边界的中点向外补短点列。一旦宽度连续增大，就可能已进入接合区。
function extendRound(ctx, side, pts) {
  const { legDirs, inside, rayHit, lineExit, notes } = ctx;
  const d = legDirs[side];
  if (d) {
    const sign = side === "start" ? -1 : 1;
    const step = add(side === "start" ? pts[0] : pts.at(-1), d, sign * 6);
    if (inside(step)) {
      const added = [];
      let p = side === "start" ? pts[0] : pts.at(-1),
        dir = [d[0] * sign, d[1] * sign],
        prevW = null,
        grow = 0;
      const d0 = [d[0] * sign, d[1] * sign];
      for (let i = 0; i < 80; i++) {
        const q2 = add(p, dir, 6);
        if (!inside(q2)) break;
        const nrm = [-dir[1], dir[0]],
          fo = rayHit(q2, nrm),
          fi = rayHit(q2, [-nrm[0], -nrm[1]]);
        if (!fo || !fi) break;
        const w = fo.s + fi.s;
        if (prevW !== null && w > prevW + 1) {
          grow++;
          if (grow >= 2) break;
        } else grow = 0;
        if (prevW === null || w <= prevW + 1) prevW = w;
        const m = add(fo.p, [-nrm[0], -nrm[1]], w / 2);
        if (
          !(side === "end" && /撇点/.test(ctx.name ?? "")) &&
          Math.hypot(m[0] - p[0], m[1] - p[1]) >= 2 &&
          dot(unit(sub(m, p)), d0) >= Math.cos(rad(30))
        )
          dir = unit(sub(m, p));
        added.push(m);
        p = m;
      }
      if (added.length) {
        const tip = lineExit(p, dir, 1),
          last = inside(add(tip, dir, -1)) ? add(tip, dir, -1) : tip;
        added.push(last);
        pts =
          side === "start" ? [...added.reverse(), ...pts] : [...pts, ...added];
        notes.push(
          `${side === "start" ? "起" : "收"}端是圆头：沿尾巴中心线补 ${added.length} 个点，末端 ${last.map(Math.round)}`,
        );
      }
    }
  }
  return pts;
}

function openEnd(ctx, side, pts) {
  const { lineExit, notes, D, legDirs } = ctx;
  if (
    side === "end" &&
    ctx.legs.at(-1)?.tinyHook &&
    ctx.legs.length > 1 &&
    ctx.legs.at(-2).line &&
    ctx.stemEndAt >= 2
  ) {
    const L = ctx.legs.at(-2).line,
      p0 = pts[ctx.stemEndAt - 1],
      sgn = Math.sign(dot(sub(p0, L.mu), L.d)) || 1;
    pts = [...pts.slice(0, ctx.stemEndAt), lineExit(L.mu, L.d, sgn)];
    notes.push(
      `收端：钩腿里没有钩，笔身沿直线走到出墨迹处 ${pts.at(-1).map(Math.round)}`,
    );
    return pts;
  }
  const lst = side === "start" ? pts : [...pts].reverse();
  const legDir = unit(sub(pointBack(pts, side, 60), pointBack(pts, side, 30)));
  const widths = lst.slice(0, 200).map((p) => D(p)),
    refW = median(
      widths.slice(
        Math.floor(widths.length * 0.2),
        Math.ceil(widths.length * 0.8),
      ),
    ),
    endW = D(lst[0]);
  if (
    side === "end" &&
    /提/.test(ctx.name ?? "") &&
    legDirs.end &&
    endW >= 0.5 * refW
  ) {
    pts = [...pts, lineExit(pts.at(-1), legDirs.end, 1)];
    notes.push(
      `收端：提的末端鼓成圆头，沿笔身走向走到出墨迹处 ${pts.at(-1).map(Math.round)}`,
    );
    return pts;
  }
  const footLeg =
    side === "end" &&
    /^(竖折|竖弯)$/.test(ctx.name ?? "") &&
    !ctx.legs.at(-1)?.hook
      ? ctx.legs.at(-1)
      : null;
  if (footLeg?.startLine && endW >= 0.5 * refW && legDirs.end) {
    const L = footLeg.startLine,
      sgn = Math.sign(dot(sub(pts.at(-1), L.mu), L.d)) || 1;
    let keep = pts.length;
    const nL = [-L.d[1], L.d[0]];
    while (keep > 1 && Math.abs(dot(sub(pts[keep - 1], L.mu), nL)) > 6) keep--;
    const lastKept = pts[keep - 1];
    pts = [...pts.slice(0, keep), lineExit(lastKept, L.d, sgn)];
    notes.push(
      `收端：${ctx.name}末腿的脚不算墨迹，去掉翘进脚里的 ${pts.length - keep} 个点，沿腿的直线走到出墨迹处 ${pts.at(-1).map(Math.round)}`,
    );
    return pts;
  }
  if (endW >= 0.5 * refW) return extendRound(ctx, side, pts);
  let cut = 0,
    arc = 0;
  for (let i = 6; i < lst.length && arc < 100; i += 6) {
    const d = unit(sub(lst[i], lst[0]));
    arc = polylineLength(lst.slice(0, i + 1));
    if (dot(d, legDir) >= Math.cos(rad(45))) break;
    cut = i;
  }
  if (cut) {
    pts = side === "start" ? pts.slice(cut) : pts.slice(0, pts.length - cut);
    notes.push(
      `${side === "start" ? "起" : "收"}端没有端帽，截掉偏离腿方向的末梢 ${Math.round(arc)}px`,
    );
  } else
    notes.push(`${side === "start" ? "起" : "收"}端没有端帽，保留骨架末端`);
  return pts;
}

function seatCap(ctx, side, pts, cap, capsInfo) {
  const { notes } = ctx;
  let cut = 0;
  if (side === "start") {
    const before = pts;
    while (cut < pts.length && segDist(pts[cut], cap.C, cap.V) < cap.len / 2)
      cut++;
    pts = pts.slice(cut);
    const startLeg =
      ctx.legs.find((l) => (l.center ?? []).some((p) => p === pts[0])) ??
      ctx.legs.find((l) => l.len >= LEG_MIN) ??
      ctx.legs[0];
    const M =
      axisOnCap(before, cut, startLeg?.center ?? [], cap, ctx.inside) ?? cap.M;
    pts = [M, ...pts];
    cap = { ...cap, M };
  } else {
    while (
      cut < pts.length &&
      segDist(pts.at(-1 - cut), cap.C, cap.V) < cap.len / 2
    )
      cut++;
    pts = [...pts.slice(0, pts.length - cut), cap.M];
  }
  capsInfo.push({ side, ...cap });
  notes.push(
    `${side === "start" ? "起" : "收"}端帽 ${Math.round(cap.len)}px（${cap.C.map(Math.round)}→${cap.V.map(Math.round)}），去掉 ${cut} 个路径点，端点 ${cap.M.map(Math.round)}`,
  );
  return pts;
}

export function applyCaps(ctx, straightEnds) {
  const { notes } = ctx;
  const capFor = capFinder(ctx);
  let points = ctx.points;
  const caps = [];
  for (const side of ["start", "end"]) {
    if (straightEnds[side]) {
      notes.push(
        `${side === "start" ? "起" : "收"}端是延长线的出墨迹处，不过端帽`,
      );
      continue;
    }
    const { pts, cap } = findEnd(ctx, side, points, capFor);
    points = cap ? seatCap(ctx, side, pts, cap, caps) : openEnd(ctx, side, pts);
  }
  return { points, caps };
}
