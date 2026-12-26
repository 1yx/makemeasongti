// 从两条笔缘的收拢处推定起收位置，保留衬线和笔身的区别。

import { CAP_MAX, CAP_REACH, LEG_MIN } from "./parameters.mjs";
import { polylineLength, segDist } from "./polyline.mjs";
import { add, cross, dot, median, rad, sub, unit } from "./vectors.mjs";

// 端帽（非直线腿的末端）：沿运笔方向打射线，取射线穿过的平直边链为端帽，端点 = 端帽中点内移 2px；
// 没有端帽而末端是圆头（骨架止在圆头中心）的，沿尾巴中心线行进补点；偏离腿方向 ≥ 45° 的末梢截掉。
// 起笔点：笔身中线的走势反向延长，与端帽边链的交点，内移 2；不可用时返回 null（调用方取端帽中点）。
// 走势取两个时间尺度的加权：起笔处的局部走向（刚露出端帽那一段、离端帽线 ≥8 起沿路径 60 单位的最小二乘方向）为主，切掉端帽上的点后离起端 30–90 单位的弦（笔身主体）为辅，2:1。
// 只取主体弦：笔身越走越斜时交点偏到端帽一头（斜钩 贷 4、绕 5 偏 10，用户画在起笔那一段的走向延长线上）；只取局部走向：顶端几站在斜的起笔斜面下会偏（编 7 偏 7）。
// 2:1 加权对 8 个手画起点的偏差：编 7 4.6、练 1 0、练 2 2.5、乡 2 1.5、纵 2 2.6、贷 4 4.7、绕 5 4.8（等权是 3.0／1.6／3.8／4.4／3.8／6.6／6.1；只取主体弦 1.4／1.8／0.8／5.4／11／8.7）。
// 走势与边链夹角不到 30°（平撇 竖着的端帽）返回 null 取端帽中点；局部走向与主体走向相差 ≥25° 时不用局部走向；交点落在边链两头 15% 之外时取边链上最近的可用点。
// local 是起笔墨迹那条腿（不是起笔斜面细刺）的测站中心点序列，从头起取。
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
  // 起笔处的局部走向：起笔墨迹那条腿刚露出端帽（离端帽线 ≥8）的一段、沿路径 60 单位，做最小二乘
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
    // 局部走向只在与主体走向相差不到 25° 时才参与平均：差得多说明顶端那一段不是笔身（横撇 顶上是横、起笔斜面细刺贴着端帽）
    if (dot(local, u) > Math.cos(rad(25))) u = unit(add(u, local, 2)); // 局部走向为主（2:1）：用户看的是起笔那一段的方向
  }
  const e = sub(cap.V, cap.C),
    den = cross(u, e);
  // 走势与端帽夹角不到 30° 时交点极不稳定（平撇 竖着的端帽、近乎竖直的笔身：走向差几度交点就滑出几十），取端帽中点
  if (
    Math.abs(den) <
    Math.sin(rad(30)) * Math.hypot(e[0], e[1]) * Math.hypot(u[0], u[1])
  )
    return null;
  const ac = sub(cap.C, a),
    t = cross(ac, e) / den,
    s = cross(ac, u) / den;
  if (t < 0) return null;
  // 交点落在边链两头 15% 之外（笔身中线几乎对着端帽的一端，如 横撇 竖直的撇对着斜端帽的尖角）就取边链上离它最近的可用点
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

export function applyCaps(ctx, straightEnds) {
  const { rings, inside, D, notes, ring0, rayHit, lineExit, legDirs } = ctx;
  let pts = ctx.points;
  const capsInfo = [];
  const ring = ring0,
    n = ring.length;
  // 平直边链：直线命令落到的连续顶点段（方向一致就接起来）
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
    // 端帽须与末端的运笔方向明显斜交（夹角 ≥ 25°）：与运笔方向平行的平直边是笔画的侧边，不是端帽——嚭 第 5 笔收笔处曾把竖段右侧
    // 119 单位的直边（只有宽度的 1.8 倍，单靠长度分不开）当端帽，中线斜着跑到右缘中点截止。
    const endUnit = unit(d);
    const usable = chainsAll.filter(
      (c) =>
        Math.abs(cross(unit(sub(ring[c.a1], ring[c.a0])), endUnit)) >=
        Math.sin(rad(25)),
    );
    if (!usable.length) return null;
    // 三层候选：①射线穿过的 ②顶点离命中点 ≤ 15px 的 ③中点离末端 ≤ 40px 的；取离末端最近的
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
  // 沿中线从端点往回走 backUnits 到的那一点（端点起 reverse 序）。
  const pointBack = (side, backUnits) => {
    const seq = side === "start" ? pts.slice() : [...pts].reverse();
    let acc = 0;
    for (let i = 1; i < seq.length; i++) {
      const d = Math.hypot(
        seq[i][0] - seq[i - 1][0],
        seq[i][1] - seq[i - 1][1],
      );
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
  };
  // 本腿末端往里 30–120 单位的走向（指向笔画外）：起端取第一条腿、收端取最后一条腿，腿太短就取整条腿的弦。
  // 端帽的方向判据用它：撇的起笔斜面与本腿走向大角度斜交，竖段右侧的直边则与走向平行（是侧边）；上翘的钩尖所在的腿走向朝上，与水平的顶尖面垂直。
  // 不能用整条中线末端往回 40 个点（多腿的笔会跨进前一条腿），也不能只用末端 30 单位的局部走向（练 第 1 笔撇的骨架先沿头顶横走一段）。
  const legDirection = (side, legIndex = null) => {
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
  };
  // 指向笔画外的末端走向：本腿的走向；没有腿信息时退到端点往回 30 单位的局部走向。
  const endDir = (side) => {
    const inward = legDirection(side);
    return inward
      ? [-inward[0], -inward[1]]
      : unit(sub(side === "start" ? pts[0] : pts.at(-1), pointBack(side, 30)));
  };
  // 本腿末端往里 30–120 单位的走向（指向笔画内部）；腿太短就取整条腿的弦。

  for (const side of ["start", "end"]) {
    if (straightEnds[side]) {
      notes.push(
        `${side === "start" ? "起" : "收"}端是延长线的出墨迹处，不过端帽`,
      );
      continue;
    }
    let cap = capFor(
      side === "start" ? pts[0] : pts.at(-1),
      endDir(side),
      side,
    );
    // 起笔斜面里的细刺（纵 第 2 笔撇折）：主路径从斜面细刺的末端出发 (377,616)，沿斜面横走 57 单位才拐进笔身，端帽的射线朝错的方向找不到，
    // 中线起笔处多出一小段横走。首腿短（不到 LEG_MIN）、是曲线腿、有效测站不到六成时，从第二条腿的起点沿它的走向往外找端帽；
    // 找到（就是那条起笔斜面）就把首腿的点去掉，从端帽起笔。
    // 首腿横在笔身头上、与笔身的走向差 30° 以上时也是这种细刺，哪怕它的末端找得到一小段平边（缩 第 2 笔撇折：撇的头被切给了上一笔，
    // 区域从切口斜边起，骨架沿着切口斜边横走到右端的 19 单位平边，有效测站恰好六成，中线就先横走 60 再拐进笔身——手画是从笔身中线与切口斜边的交点起笔；
    // 赢 第 13 笔撇的骨架从头顶右侧沿着头顶边横走 25 才拐下来，同理）。
    // 以横、竖、提起笔的折笔不在此列：短的首腿就是笔名说的那一笔（赢 第 3 笔竖折的竖只有 58，D16）。
    const spur0 = ctx.legs[0],
      inward0 = ctx.legs.length > 1 ? legDirection("start", 1) : null;
    // 首腿的走向按它的中心点序列（从主路径起端到并入笔身）取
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
    if (!cap) {
      // 没有钩的钩腿（钩腿里带着笔身、钩的路径不足 15）在收端找不到钩尖：钩腿的点去掉，笔身沿它的直线走到出墨迹处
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
        continue;
      }
      const lst = side === "start" ? pts : [...pts].reverse();
      // 腿方向：本腿（起端取第一条腿、收端取最后一条腿）末端往里 30–120 单位的走向（指向笔画内部）。不能拿整条中线上末端往回 40–200 个点的弦：
      // 多腿的笔会跨进前一条腿（练 第 5 笔撇折的折收笔上翘，按撇的走向就把它当成偏枝截掉了）。
      // 「偏离腿方向的末梢」按末梢之前（往回 30–60 单位）的走向判：衬线毛刺是与笔画方向成一个折角的细刺；钩尖、收笔上翘是顺着曲线走的，不算。
      const legDir = unit(sub(pointBack(side, 60), pointBack(side, 30)));
      // 参照宽度取腿中段 60% 的中位半宽（短腿不足 20 个点时不能取固定下标，否则中位数为 undefined、圆头分支永不触发）
      const widths = lst.slice(0, 200).map((p) => D(p)),
        refW = median(
          widths.slice(
            Math.floor(widths.length * 0.2),
            Math.ceil(widths.length * 0.8),
          ),
        ),
        endW = D(lst[0]);
      // 提的收端本该收成尖；骨架末端却鼓成圆头（廖 第 9 笔：末梢鼓成一个 50 宽的圆头），那是末端的鼓包、不是笔身，不跟着尾巴中心线在鼓包里绕——
      // 沿笔身末端的走向走到出墨迹处（用户 2026-12-12 保存 廖 第 9 笔：到了鼓包就朝边界走）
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
        continue;
      }
      // 竖折、竖弯末腿的收笔带着脚（匜 5、匣 7：右端朝上翘的加宽，像捺脚），骨架爬进脚里、末端成了圆头——脚不算墨迹（同捺脚、提的鼓包）：
      // 去掉翘离这条腿直线的末梢，沿腿的直线走到出墨迹处（用户 2026-12-12 保存 匜 第 5 笔：沿横一路平走到右尖）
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
        const nL = [-L.d[1], L.d[0]]; // startLine 只给 mu、d
        while (keep > 1 && Math.abs(dot(sub(pts[keep - 1], L.mu), nL)) > 6)
          keep--;
        const lastKept = pts[keep - 1];
        pts = [...pts.slice(0, keep), lineExit(lastKept, L.d, sgn)];
        notes.push(
          `收端：${ctx.name}末腿的脚不算墨迹，去掉翘进脚里的 ${pts.length - keep} 个点，沿腿的直线走到出墨迹处 ${pts.at(-1).map(Math.round)}`,
        );
        continue;
      }
      if (endW >= 0.5 * refW) {
        // 圆头一类的末端（骨架止在圆头中心）：沿腿末端的局部走向往墨迹里行进，每 6px 量一次垂直截面取中点，
        // 下一步的方向取当前中点相对上一个中点的方向（尾巴会弯，这样能跟着尾巴的中心线走），最后一点落在出墨迹处内收 1px。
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
              // 截面垂直于当前走向 dir；下一步方向取当前中点相对上一个中点的方向，但不得偏离腿末端初始走向 30° 以上；弦连续两步变宽即到尾巴尖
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
              // 撇点的点收笔处带脚（下缘先平了、末端鼓成圆头），尾巴不是笔画的弯：走向不转，沿腿末端的走向走到出墨迹处（屡 10、她 1、女 1）
              if (side === "end" && /撇点/.test(ctx.name ?? "")) {
                /* 不转 */
              } else if (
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
                side === "start"
                  ? [...added.reverse(), ...pts]
                  : [...pts, ...added];
              notes.push(
                `${side === "start" ? "起" : "收"}端是圆头：沿尾巴中心线补 ${added.length} 个点，末端 ${last.map(Math.round)}`,
              );
            }
          }
        }
        continue;
      }
      // 没有端帽的末梢：偏离腿方向 ≥ 45° 的截掉
      let cut = 0,
        arc = 0;
      for (let i = 6; i < lst.length && arc < 100; i += 6) {
        const d = unit(sub(lst[i], lst[0]));
        arc = polylineLength(lst.slice(0, i + 1));
        if (dot(d, legDir) >= Math.cos(rad(45))) break;
        cut = i;
      }
      if (cut) {
        pts =
          side === "start" ? pts.slice(cut) : pts.slice(0, pts.length - cut);
        notes.push(
          `${side === "start" ? "起" : "收"}端没有端帽，截掉偏离腿方向的末梢 ${Math.round(arc)}px`,
        );
      } else
        notes.push(`${side === "start" ? "起" : "收"}端没有端帽，保留骨架末端`);
      continue;
    }
    // 有端帽：去掉落在端帽边上的路径点，端点 = 端帽中点内移 2px。
    // 起笔一侧（撇、撇折的头顶边）不取中点，取「笔身中线沿走势反向延长与头顶边的交点」内移 2：起笔斜面是斜的，中线交点偏在一侧——
    // 练 1／练 2／乡 2／纵 2 的手画起点都在这个交点上（取中点各偏 8／6／13／9）；交点落在边链两头 15% 之外或中线与边链夹角不到 20° 时仍取中点。
    let cut = 0;
    if (side === "start") {
      const before = pts;
      while (cut < pts.length && segDist(pts[cut], cap.C, cap.V) < cap.len / 2)
        cut++;
      pts = pts.slice(cut);
      // 起笔墨迹的腿：切掉端帽上的点后剩下的第一个点所在的腿（起笔斜面里的细刺即使有六七十单位长、端帽直接找得到而不被去掉，也不算笔身）
      const startLeg =
        ctx.legs.find((l) => (l.center ?? []).some((p) => p === pts[0])) ??
        ctx.legs.find((l) => l.len >= LEG_MIN) ??
        ctx.legs[0];
      const M =
        axisOnCap(before, cut, startLeg?.center ?? [], cap, ctx.inside) ??
        cap.M;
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
  }
  return { points: pts, caps: capsInfo };
}
