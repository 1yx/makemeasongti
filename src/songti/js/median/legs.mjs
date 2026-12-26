// 笔身测量。以拐点分段，沿主路径取横截面，分别拟合直线、曲线和接头。

import { foldTailOf, outerSide } from "./body.mjs";
import {
  AXIS_SNAP,
  AXIS_SNAP_TIGHT,
  BLOCK_MAX,
  BODY_WIDTH_MIN,
  FOOT_COLLAPSE,
  FOOT_INSET,
  GRAZE_MIN,
  LEG_MIN,
  LINE_END_DEV,
  MAX_WIDTH,
  STATION_STEP,
  STRAIGHT_FORCED,
  STRAIGHT_RESIDUAL,
  STRAIGHT_TURN_MAX,
  TURN_MIN,
  TURN_WINDOW,
  WIDTH_JUMP,
} from "./parameters.mjs";
import { polylineLength, resampleN } from "./polyline.mjs";
import { add, cross, deg, dot, median, rad, sub, unit } from "./vectors.mjs";

// 直线腿的方向按测站中点定（中点 = 外缘命中点向内半个截面宽）：对有效测站的中点做主成分分析，离横／竖轴不到 1.5° 才贴正——
// 横折钩的竖段常斜 2°（手画「与外沿平行」，编 9、练 4），不能像原先 8° 以内都贴正；楔形的提、撇两边不平行，中点线的走向才是中线。
// 中点的残差 ≤ 3 才用；中线过中点的质心。
const snapTight = (d, ref) => {
  if (Math.abs(d[1]) <= Math.sin(rad(AXIS_SNAP_TIGHT)))
    d = [Math.sign(d[0]) || 1, 0];
  else if (Math.abs(d[0]) <= Math.sin(rad(AXIS_SNAP_TIGHT)))
    d = [0, Math.sign(d[1]) || 1];
  return dot(d, ref) < 0 ? [-d[0], -d[1]] : d;
};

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
    // 中点不共线（续段与主体差一个角度、并笔块边的干扰）：位置沿用按外缘定的，方向也不能留贴正的，回到骨架走向（只做 1.5° 的贴正）
    if (L.d0) leg.line.d = snapTight(L.d0, L.d);
    return;
  }
  d = snapTight(d, L.d);
  // 位置不取最小二乘线的质心，而是过「两端中点连线」的中点（直笔两点一线：纽 第 5 笔竖带微弓，用户画的是两端相连的弦；
  // 弓形带的最小二乘线与弦平行、偏向弓顶 2a/3，两端会差出 5）：两端各 12% 的测站中点取均值当端点。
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

// 捺脚不算墨迹（纵 第 7 笔，用户 2026-12-09 在画板保存）：捺的收笔处宽度鼓成脚，骨架在脚里拐弯——或拐进脚尖那条窄瓣（纵、从：宽度 97→62→49→…→11
// 一路变窄，被当成笔尖跟到脚尖），或横着走到脚的右端（人、八）——两种都不是中线该去的地方。脚之前的中线沿自身的走势延长到出墨迹处为止：
// 过末三个测站中点（间隔 6 站）的圆，沿圆走（圆不可用就沿末段切线），出墨迹处往回 FOOT_INSET。
// 判脚：末腿是曲线腿、笔名带「捺」、单段测站，最宽的有效测站在腿的后 45% 里，且之后宽度塌到最宽的 FOOT_COLLAPSE 以下。
function trimFootAlongCurve(leg, inside, notes) {
  // 只看末尾连着的一段测站（被并笔块隔开的，前面的段不算）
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
  // 取点停在峰前两站：峰前那一站的中点已被骨架在脚口的拐弯带偏；三点各隔 7 站（约 42 单位）——隔得再近圆半径小、出点偏右上（纵 7 偏 6），
  // 隔得远则把更早的弯也带进来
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

// 切腿、逐腿量中线、腿间连接。返回 {start, end}（两端是否延长线出墨迹处，端帽阶段用）与量好的中线。
export function measureLegs(ctx, mainPath) {
  const { rings, scale, inside, D, name, notes, ring0 } = ctx;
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

  // 主路径按 2px 步长重采样；拐角 = 转角（前后各 40px 的弦夹角）的局部极大，按转角从大到小贪心选取，彼此至少隔 40px
  const dense = resampleN(
    mainPath,
    Math.max(8, Math.round(polylineLength(mainPath) / 2)),
  );
  const dir = (a, b) => unit(sub(b, a)),
    step = polylineLength(dense) / (dense.length - 1),
    h = Math.max(2, Math.round(TURN_WINDOW / step));
  const turn = new Array(dense.length).fill(0);
  for (let i = h; i + h < dense.length; i++)
    turn[i] = Math.acos(
      Math.max(
        -1,
        Math.min(
          1,
          dot(dir(dense[i - h], dense[i]), dir(dense[i], dense[i + h])),
        ),
      ),
    );
  const corners = [];
  for (const i of turn
    .map((t, i) => [t, i])
    .filter(([t], i) => t >= rad(TURN_MIN) && i >= h && i + h < dense.length)
    .sort((a, b) => b[0] - a[0])
    .map(([, i]) => i)) {
    if (corners.every((c) => Math.abs(c - i) >= h)) corners.push(i);
  }
  corners.sort((a, b) => a - b);
  const bounds = [0, ...corners, dense.length - 1],
    legs = [];
  for (let j = 0; j + 1 < bounds.length; j++)
    legs.push({
      from: bounds[j],
      to: bounds[j + 1],
      points: dense.slice(bounds[j], bounds[j + 1] + 1),
      len: polylineLength(dense.slice(bounds[j], bounds[j + 1] + 1)),
    });
  notes.push(
    `拐角 ${corners.map((i) => dense[i].map(Math.round).join(",")).join(" ")}；腿长 ${legs.map((l) => Math.round(l.len)).join("/")}`,
  );

  // 短腿并入邻腿：中间的短腿直接并；首尾的短腿与邻腿末端的走向比，拐出去 ≥ 35° 且比邻腿细得多（半宽不到 60%）才是衬线一类的毛刺
  const chordDir = (pts2) => unit(sub(pts2.at(-1), pts2[0]));
  for (let j = 0; j < legs.length;) {
    if (legs[j].len < LEG_MIN && legs.length > 1) {
      const nb =
        legs[j - 1]?.len >= 60
          ? [legs[j - 1], "end"]
          : legs[j + 1]?.len >= 60
            ? [legs[j + 1], "start"]
            : null;
      if (nb) {
        const terminal = j === 0 || j === legs.length - 1;
        const own = chordDir(legs[j].points),
          nbPts =
            nb[1] === "end"
              ? nb[0].points.slice(-20)
              : nb[0].points.slice(0, 20),
          nbDir =
            nb[1] === "end"
              ? chordDir(nbPts)
              : [-chordDir(nbPts)[0], -chordDir(nbPts)[1]];
        const wShort = median(legs[j].points.map((p) => D(p))),
          wNb = median(nb[0].points.map((p) => D(p)));
        // 横（竖）起头的折笔，首腿就是横（竖）：它比折角块细得多，不能按毛刺去掉（腕 第 9 笔横撇的横只有 99 长、半宽 15，邻腿折角块 40）
        const namedHead =
          j === 0 &&
          legs[j].len >= 50 &&
          ((/横/.test(name ?? "") &&
            Math.abs(own[1]) <= 0.35 * Math.abs(own[0])) ||
            (/^竖/.test(name ?? "") &&
              Math.abs(own[0]) <= 0.35 * Math.abs(own[1])));
        // 整笔一条直线的笔名（横、竖）只有两条腿时，短的那条不管多粗都是毛刺（提不行：入笔尾巴与主体只差 40°，是笔的一部分）：横右端的收笔鳞有六十高，爬进鳞的骨架枝比笔身只细一点（滥 第 13 笔横：13 对 15，
        // 按宽度不算毛刺），中线就拐进鳞里；用户画的是沿横走到收笔的尖。去掉它，笔身沿直线延长到出墨迹处
        const wholeStraight =
          /^(横|竖)$/.test(name ?? "") &&
          legs.length === 2 &&
          nb[0].len >= LEG_MIN;
        // 折笔末腿短，但走向正是笔名后一个成分说的（横撇的撇朝左下）：不是毛刺，再短也是一腿（亸 第 6 笔的撇 89 长，细处不到横的六成）
        const namedTail =
          terminal &&
          j === legs.length - 1 &&
          legs.length >= 2 &&
          !!foldTailOf(name)?.(own);
        const spur =
          !namedHead &&
          !namedTail &&
          !(/钩$/.test(name ?? "") && j === legs.length - 1) &&
          dot(own, nbDir) < Math.cos(rad(35)) &&
          (wholeStraight || wShort < 0.6 * wNb);
        if (!terminal || spur) {
          if (terminal && spur) {
            nb[0].extend = nb[0].extend ?? {};
            nb[0].extend[nb[1]] = true;
          }
          legs.splice(j, 1);
          continue;
        }
      }
    }
    j++;
  }
  if (!legs.length) return null;

  // 钩腿里带着笔身（穆 第 11 笔竖钩、尜 1、雀 1，横折钩 廖 4、瘳 6）：竖与钩之间转角缓，没切出拐角，整条腿不到 250 就都按钩腿处理，
  // 下面「钩腿只取到最低点」把前面的笔身截掉，中线只剩钩、过不了长度门禁（用户 2026-12-12 保存 穆 第 11 笔：从竖顶到脚的一条竖）。
  // 只管前面没有笔身腿的情形（只有这一条腿，或前一条是并进来的短腿）——横钩、竖钩、竖弯钩的钩腿前面本来就是笔身，不碰。
  // 找钩的起点：笔身方向取「起端到弧长一半」（不取首尾弦：钩尖偏在一边，弦会被钩带歪），从末端往回走，局部走向（前后各 12 单位的弦）
  // 最后一次与笔身方向相差不到 35° 的地方之后都是钩（穆 11 的钩是平的、几乎不下翘，按投影的最远点找不到它）；这之前是笔身——
  // 够长（≥ 60）就切成两条腿：竖（横）起头的笔名让笔身按直线量、起端延长到出墨迹处，钩腿只剩钩。
  // 名字里有折、笔身却是横（簿 12、赙 7、踽 13 的横折钩只剩一段横和折的开头）：折与钩不在这个笔的轮廓里，是切分的问题，
  // 不替它编一条只有横的中线，照旧过不了门禁。钩的路径不足 15 时记下「没有钩」（穆 11、尜 1、雀 1：钩只是左下角一个尖，骨架里没有钩）：
  // 端帽阶段找不到钩尖的话，钩腿的点去掉，笔身沿直线走到收端的出墨迹处（用户画的 穆 11 就是一条竖到脚）；找得到（廖 4 的钩尖平边离得近）照旧接上钩尖。
  const k0 = (leg) =>
    Math.max(
      1,
      Math.round((12 * (leg.points.length - 1)) / Math.max(1, leg.len)),
    );
  const lastLeg = legs.at(-1);
  if (
    /钩$/.test(name ?? "") &&
    lastLeg.len <= 250 &&
    (legs.length === 1 || legs.at(-2).len < LEG_MIN) &&
    lastLeg.points.length >= 12
  ) {
    const P = lastLeg.points,
      u = unit(sub(resampleN(P, 9)[4], P[0])),
      k = k0(lastLeg);
    const dirAt = (i) =>
      unit(sub(P[Math.min(P.length - 1, i + k)], P[Math.max(0, i - k)]));
    let stemEnd = -1;
    for (let i = P.length - 1 - k; i >= k; i--)
      if (Math.acos(Math.max(-1, Math.min(1, dot(dirAt(i), u)))) < rad(35)) {
        stemEnd = i;
        break;
      }
    const stemLen = stemEnd > 0 ? polylineLength(P.slice(0, stemEnd + 1)) : 0,
      hookLen = stemEnd > 0 ? polylineLength(P.slice(stemEnd)) : 0;
    const foldedHorizontally =
      /折/.test(name ?? "") && Math.abs(u[1]) <= 0.35 * Math.abs(u[0]);
    if (stemEnd > 0 && stemLen >= 60 && hookLen >= 6 && !foldedHorizontally) {
      const tiny = hookLen < 15;
      legs[legs.length - 1] = {
        ...lastLeg,
        from: lastLeg.from + stemEnd,
        points: P.slice(stemEnd),
        len: hookLen,
        extend: lastLeg.extend ?? {},
        tinyHook: tiny,
      };
      legs.splice(legs.length - 1, 0, {
        ...lastLeg,
        to: lastLeg.from + stemEnd,
        points: P.slice(0, stemEnd + 1),
        len: stemLen,
        extend: {},
      });
      notes.push(
        `钩腿里带着笔身：在 ${P[stemEnd].map(Math.round)} 切开，笔身 ${Math.round(stemLen)}、钩 ${Math.round(hookLen)}`,
      );
    }
  }

  // 腿的类型：横／竖／提／平撇／竖撇整笔一条直线腿；以横／竖／提起笔的，起笔腿按直线量；名字以钩结尾的最后一条短腿（≤250px）是钩腿
  const pureStraight =
    /^(横|竖|提|平撇|竖撇)$/.test(name ?? "") && !/撇/.test(name ?? "");
  const forced = new Set(
    legs.length === 1
      ? pureStraight
        ? [0]
        : []
      : /^(横|竖|提)/.test(name ?? "")
        ? [0]
        : [],
  );
  const hookLeg =
    /钩$/.test(name ?? "") && legs.at(-1).len <= 250 ? legs.length - 1 : -1;
  // 直线拟合：中段 60% 做主轴，残差看整条腿的 90 分位（两端衬线的鼓包不影响，钩子那种大弯会）
  const fitLine = (points) => {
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
  };
  // 外缘侧：横类→下，竖类→左，斜向下（撇、捺）的按较接近的轴——撇→左，捺→下；提→下
  const stride = Math.max(2, Math.round(STATION_STEP / step));
  let straightEndsLeg = false; // 末腿的中线已顺势延长到出墨迹处（捺脚），端帽阶段不再处理收端
  // 每条腿沿路径的弦方向（直线腿的走向要与它同向）
  legs.forEach((leg, li) => {
    leg.chord = unit(sub(leg.points.at(-1), leg.points[0]));
  });
  legs.forEach((leg, li) => {
    leg.hook = li === hookLeg;
    // 横（竖、提）起头的折笔首腿短（横撇、横钩的横可不到 100）也按直线量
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
    // 笔名先定走势：横、竖起头的第一条腿是直线，直不直不由骨架的转角说了算——骨架会爬进收笔的鳞、别的笔伸进来的三角，转角一超就判成曲线，
    // 中线随骨架鼓（缎 第 6、7 笔横）。先按弦的方向（离轴不到 8° 贴正）给一条暂定直线好量测站，量完按笔身站的中点重定（见下）。
    // 竖折的末腿就是折下来的那一横：也按直线量（匜 5、匣 7：右端的脚把末段的截面中点抬高 27，腿被当成曲线、中线翘进脚里；用户画的是一路平走到右尖）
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
    const orientLine = () => {
      if (!leg.line) return;
      leg.line.d0 = [...leg.line.d]; // 贴正前的走向：末端弯不弯、最终方向都按它量，不能按贴正后的
      if (Math.abs(leg.line.d[1]) <= Math.sin(rad(AXIS_SNAP)))
        leg.line.d = [Math.sign(leg.line.d[0]) || 1, 0];
      else if (Math.abs(leg.line.d[0]) <= Math.sin(rad(AXIS_SNAP)))
        leg.line.d = [0, Math.sign(leg.line.d[1]) || 1];
    };
    orientLine();
    // 钩腿的截面方向：整条腿的走向，离横／竖轴不到 20° 就贴正（截面就是竖直／水平的）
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
      // 钩腿：截面方向取整条腿的走向（常量）——钩是横向的，截面就是竖直的，厚角块也按竖直截面取中
      const d = leg.line
        ? travel >= 0
          ? leg.line.d
          : [-leg.line.d[0], -leg.line.d[1]]
        : li === hookLeg
          ? hookDir
          : dir(
              dense[Math.max(leg.from, i - h)],
              dense[Math.min(leg.to, i + h)],
            );
      let n = [-d[1], d[0]];
      if (dot(n, outerSide(d)) < 0) n = [-n[0], -n[1]];
      const fo = rayHit(dense[i], n),
        fi = rayHit(dense[i], [-n[0], -n[1]]);
      const w = fo && fi ? fo.s + fi.s : null;
      // 被击的边要平行于腿（夹角 ≤ 60°），圆角开始处就停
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
    // 加宽（块）：腿的中段里宽度超过本腿笔身宽的 1.25 倍 + 4、且沿路径两头都回到笔身宽（宽度的 0.6–1.25 倍 + 4 之间）的一段站。笔身宽取
    // 有效测站宽度的 20 分位。实例是横收笔的鳞（衬线）：上缘从末端前约四个笔宽处升起、峰在末端前约两个半笔宽（缎 第 6 笔横：30→80）、
    // 再沿斜的右侧面在末端前不到一个笔宽处回到笔身宽——腿的中点落在鳞里，从那里往两头走只会越走越窄、停不下来，鳞里的中点
    // （外缘 + 局部半宽）跟着鳞的上缘鼓出 20，整条横被当成曲线。衬线不算墨迹，中线应当是穿过它的直线。竖落在横上的接合块同理。
    // 块里的站不当笔身：直线腿按非块的站定线、穿过块；曲线腿的块里不取中点。朝着一端一路变宽的（捺脚、提的起笔头、撇折的折脚）不是块：
    // 那是笔画自己的加粗，由端帽、捺脚、起笔、撇折接头的规则处理——它们后面跟着的是收尖的尖（宽度不到笔身的 0.6 倍），不是笔身；
    // 与邻腿相接的一头一个笔宽之内也不算块。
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
        !!(
          wBand &&
          s.ok &&
          s.w >= 0.6 * wBand &&
          s.w <= wBand * WIDTH_JUMP + 4
        ),
    );
    const nearJunction = (k) =>
      (li > 0 ? (k - leg.from) * step : Infinity) <= (wBand ?? 0) ||
      (li < legs.length - 1 ? (leg.to - k) * step : Infinity) <= (wBand ?? 0);
    // 块两头的笔身：前侧是笔身宽的站、其中贴着笔身宽（≤ 1.1 倍 + 2）的至少两站（块与笔身之间的肩部 33／40 不算），后侧是笔身宽的站（至少两站）。
    // 升起与回落都要快：从块的开头到最宽处、从最宽处到块的末尾都不超过 1.2 个笔宽的路程（缎 6：30 涨到 80 再回到 47，各 10 单位）；
    // 撇折的撇（紧 6）从起笔头的 49 涨到 76 再用 80 单位慢慢收窄到折脚，捺从中段一路慢慢加粗到脚，都不是块。
    const count = (from, dir, pred) => {
      let n = 0;
      for (let k = from; k >= 0 && k < stations.length && pred(k); k += dir)
        n++;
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
      // 前侧：往回走过块与笔身之间的肩部（宽度在笔身宽与块门槛之间），只数贴着笔身宽的站
      let before = 0;
      for (let t = k - 1; t >= 0 && inBand[t]; t--)
        if (stations[t].w <= wBand * 1.1 + 2) before++;
      const after = count(j, 1, (t) => inBand[t]);
      const rise = (peak - k) * step <= 1.2 * (wBand ?? 0),
        endW = stations[j - 1].w,
        peakW = stations[peak].w;
      // 鳞收到末端：横的右端与邻笔的下端（撇的短桩）并在一起，鳞的斜面到末端也没回到笔身宽（缎 第 7 笔横：30→81→42）——升得快、峰后回落、
      // 末端仍是笔身宽。朝末端一路变粗的捺脚涨得慢、峰在末端，提到尖的收笔末梢塌到笔身宽以下，垂露竖的鼓在末站才最宽，都不是这个形状。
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
    // 只在横、竖和折笔的直段上找块：点、捺、提、撇本身就是一头粗一头细的水滴，宽度沿程单调变，块的两头找不到平的笔身（纳 第 7 笔点的头被当成过块）
    const blockEligible = li !== hookLeg && !/点|捺|提|撇/.test(name ?? "");
    for (const [k, s] of stations.entries())
      s.block = blockEligible && wide[k] && runOk[k] && !nearJunction(k);
    const midIdx = Math.floor(stations.length / 2);
    // 从腿中段向两端走；中点那站无效（射线擦边）或在并笔块里时改从离中点最近的笔身站出发，否则整条腿一个测站都量不到（编 第 9 笔的钩腿曾因此有效测站 0/17）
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
      // 从腿中段向两端走：宽度突变就是并笔区，停；个别无效站（圆弧处射线擦边）跳过，最多连跳 3 个
      const step0 = (k) => {
        const c = stations[k];
        for (let n = 1; n <= 3; n++) {
          const q = stations[k - n];
          if (!q) return null;
          if (!q.ok) continue;
          if (q.block) return null;
          const grows = li !== hookLeg && q.w > c.w * WIDTH_JUMP + 4;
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
    // 中段之外：被并笔块隔开的续段。测站从腿中段往外走，一碰宽度突变（并笔块、衬线）就停；块另一边若还是同一笔（宽度相当的测站），
    // 原先再也量不到——汁 第 3 笔提的尾巴与主体只差 40°（不到拐角门槛）没被切成两条腿，尾巴就丢了。这里接着往外找：
    // 跳过块里的站并记下块的最大宽度，块之后宽度明显回落（≤ 块最大宽 ×0.8 − 4）且有效的站就是续段（衬线、并笔块是末端鼓出，之后不会再回落）；
    // 跳过太长（> BLOCK_MAX）视为不是同一笔。
    const middle = [];
    for (let k = lo; k <= hi; k++)
      if (stations[k].ok && !stations[k].block) middle.push(k);
    const runs = middle.length ? [middle] : [];
    if (middle.length) {
      // 只朝腿的自由端找（第一腿朝起笔、末腿朝收笔）：中间腿的两端都是与邻腿的交接块，越过去就续进邻腿了（练 的撇折折腿续进撇的范围）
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
        // 向起端方向（下标递减）收集的段要翻回沿路径的顺序
        if (run && run.length >= 2)
          runs.push(dirSign < 0 ? run.reverse() : run);
      }
    }
    runs.sort((a, b) => a[0] - b[0]);
    const accepted = runs.flat(),
      valid = accepted.map((k) => stations[k]);
    leg.validW = valid.map((s) => s.w);
    const midOf = (s) => add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2);
    leg.center = [];
    leg.firstIdx = valid.length ? valid[0].i : leg.from;
    leg.lastIdx = valid.length ? valid.at(-1).i : leg.to;
    leg.runs = runs.length;
    // 见证用：全部有效（射线两侧都命中且不擦边）的测站，带两侧边点与法向；续段之外的站（模块当作并笔块停下的地方）也带着，鼓包可能就在那里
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
    const body = valid.filter((s) => !s.block);
    // 笔名先定的直线在这里重定：按笔身站（贴着笔身宽的站）的中点拟合——鳞、并笔块、别的笔伸进来的三角都因为变宽而不进拟合；
    // 这样的站不足 6 个或残差太大（真不是直线）才退回按骨架的判定
    // 笔身宽（定线用）：有效测站里出现最多的截面宽（1 单位一档）。腿的起收两头常被斜切边截短、或挂着块，分位数与中位数都会被带偏——
    // 腐 第 5 笔竖：起笔的一头是撇的下缘斜切过来的，头五站的截面只有 34–55（笔身 62），再加上骨架爬进撇尾时量的窄站，20 分位只有 50；
    // 笔身各站的宽度相同，是众数。笔身站 = 宽度在笔身宽 0.9 倍到 1.1 倍 + 2 之间的站：宽的是块，窄的是被斜切边截短的（中点朝长边一侧偏出 4–14）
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
    // 笔身站还要占有效站的大半、铺在腿的大半段上才拿来定方向：渐粗的腿（提）、两头尖中间宽的楔形横（裒 7）众数只落在粗的一段，
    // 卡出来是局部的几站，按它们量走向不稳，不如按全腿
    const spread = (list) => (list.length >= 2 ? list.at(-1).i - list[0].i : 0);
    const bodyStations =
      twoSided.length >= 6 &&
      twoSided.length >= 0.5 * body.length &&
      spread(twoSided) >= 0.6 * Math.max(1, spread(body))
        ? twoSided
        : null;
    // 这样的站不足 6 个退回只卡宽的（原口径），残差太大（真不是直线）才退回按骨架的判定
    if (leg.line?.byName) {
      const bandFit = bodyStations ?? oneSided;
      const fm =
        bandFit.length >= 6
          ? fitLine(
              bandFit.map((s) => add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2)),
            )
          : null;
      if (fm && fm.residual <= STRAIGHT_FORCED) {
        leg.line = { ...fm, byName: true };
        orientLine();
      } else leg.line = skelLine;
    }
    // 只在腿里确有块站时再判：没有块的腿按骨架判成曲线有其原因（末端的圆头尾巴、别的笔伸进来的尾巴——缸 第 2 笔横右端的圆头），
    // 按笔身中点硬判成直线会斜着穿出墨迹；块没判出来的（撇与竖夹出的钝角三角，宽度涨得慢）也维持原判
    // 撇折的折腿没有判出块站、宽度却一站站只涨一成多地鼓上去再回落（辍 第 2 笔：右端搭上来的别笔在横身上方鼓成一道斜坡，中线翘上去 22，用户画的是直线）：
    // 同样按块外笔身站的中点再判一次直线——要笔身站拟出的线干净、量出的中点在中途离开它超过 0.4 倍笔身宽、末端又回到线上、起笔那站是笔身宽（渐细的提从粗处起笔，不在此列）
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
      // 骨架在加宽里绕了一下（鳞里的 Λ 形），按骨架拟合残差大、判成了曲线：按块外笔身站的中点再判一次直线（缎 第 6 笔横的鳞）
      // 渐宽的鼓包没有块站可剔，拟合只用笔身站
      const fm =
        gradualHump && bodyStations
          ? fitLine(
              bodyStations.map((s) => add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2)),
            )
          : fitLine(body.map((s) => add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2)));
      if (
        fm.residual <= (forced.has(li) ? STRAIGHT_FORCED : STRAIGHT_RESIDUAL)
      ) {
        leg.line = { ...fm };
        orientLine();
      }
    }
    // 定线只用贴着笔身宽的站：紧挨着块的两站宽度只涨了两三成、没到块的门槛，却已被块的肩部抬高（缎 6：横右段紧挨块的两站 36／41，中点偏 2–4）
    // 只在腿里确有块站时才收紧（没有块的腿——挑、撇这类一路收尖的——尖端几站的中点本来就有几个单位的抖，收紧后反而占了两成、过不了残差）
    const tight =
      (stations.some((s) => s.block) || leg.line?.byName) && leg.line
        ? oneSided
        : body;
    const fitStations =
      leg.line && body.length >= 6 ? (tight.length >= 6 ? tight : body) : valid;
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
      // 末端弯了就不是直线（系 第 3 笔撇折的折向右缓缓上翘，按水平线出墨迹会丢掉末梢）：两端各 20% 的有效测站上，
      // 外缘、内缘的命中点沿法向相对全腿中位位置同向移动、较小的一侧也超过 LINE_END_DEV，就改按曲线腿量。
      // 只看两侧边同向移动：衬线、起笔斜切面是单侧鼓出或切角（另一侧不动），骨架末梢还会沿边斜翘进角，这些都不算弯。
      // 「法向」取贴正前走向的法向：截面是按贴正后的方向打的，斜 4° 的竖带（纽 第 5 笔）沿截面方向量两端会「同向移动」二十多，其实没弯。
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
    // 位置、末端弯不弯（endDev）仍按上面这套站看（收尖的尾巴要留着查弯）；重定方向与共线判定用笔身站——被斜切边截短的端站中点不可靠，
    // 进了共线判定会把残差顶过线、退回骨架的斜向（腐 第 5 笔竖：90 分位残差 5.0 > 3，中线跟着从撇尾斜着下来的骨架斜了 5.6°，用户画的是竖直的 366）
    if (leg.line && valid.length)
      refineLineByMidpoints(leg, bodyStations ?? fitStations, notes);
    if (leg.line) {
      const L = leg.line;
      leg.center = valid.length
        ? valid.map((s) => add(L.mu, L.d, dot(sub(s.p, L.mu), L.d)))
        : leg.points.map((p) => add(L.mu, L.d, dot(sub(p, L.mu), L.d)));
      leg.straightLine = L;
    } else {
      // 曲线腿：中心点 = 外缘命中点向内半个截面宽。各段的中点按序拼接，段间用并笔块里的骨架点连接。
      // 测站中点 3 站滑动平均（两端不动）：并笔块圆角刚结束处的几站内缘擦着圆角，中点会抖 ±4（琟 第 5 笔撇过肩块）；对弯曲半径 ≥30 的中心线影响可忽略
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
      // 每个中心点对应测站的截面宽（并笔块里的连接点为 null），判捺脚用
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
        straightEndsLeg = true;
      // 钩腿只取到最低点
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
  });

  // 撇折接头（练 1/2、乡 2、紧 6 的画法反推一致）：接头在脚的中段。E = 撇收笔端边（折尖处那条短的平直边，不是脚的长端面）的中点，
  // N = 凹口（折的上缘尽头、撇下缘的起点；撇的测站正停在这里，横向偏半个笔宽），M = E、N 的中点；
  // A = M 到撇中线（沿末端走向延长）的垂足，S = M 到折中线（沿折的首尾弦）的垂足；撇段接到 A，接头 A→S，折段从 S 起。
  //   撇 = 最后一条腿之前最长的曲线腿；折 = 最后一条腿。折尖处骨架常多出一条几十单位的小腿（环打断后的残留，紧 第 6 笔 52 单位），
  //   夹在撇、折之间：它并进接头，不单独出点。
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
    // 凹口 N 不必在环上找：撇的测站正停在内缘消失处，凹口沿撇方向的位置就是撇末站的位置，横向偏半个笔宽（朝折的一侧）。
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
    // A 在撇末站之外、E 之内（沿撇方向），接头不过长；S 允许比折首站靠里一点（折的测站可能已伸进脚里）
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
  const segs = legs.map((leg) => leg.center.slice());
  // 两条直线腿相接：拐角不是两中线的尖交点，而是沿折角衬线边方向切掉一角（编 5、编 9、乃 1 的画法）：切角线平行于拐角外侧的平直边，
  // 离交点 0.2 × 两条腿的中位笔宽（朝拐角内侧），横段止于切角线、竖段从切角线起。
  // 弯腿起笔一段是直的（横撇的撇在上段近乎直线，腕 第 9 笔）：它与前面的直线腿相接也按折角衬线边切角——取它前 110 单位中心点的最小二乘直线
  // （残差 ≤ 4、跨度 ≥ 80）当第二条线，切角后保留它落在切角线之后的中心点。钩腿不这样接（钩与竖的接头是弧）。
  const startLine = (leg) => {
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
    // 短腿（挂在横的右段下面的撇只有八九十长，亸 第 6 笔）够不到 80：它的前 60% 是直线就按直线接，拐角同样切角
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
  };
  // 轮廓顶点处的转角（相邻两条边的方向差，0–180°）；环闭合处首尾重复的顶点没有边，跳过
  const cornerTurn = (ring, i) => {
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
  };
  for (let j = 1; j < legs.length; j++) {
    if (
      !(legs[j - 1].line && segs[j - 1].length && segs[j].length) ||
      j === hookLeg
    )
      continue;
    const L2 = legs[j].line ?? startLine(legs[j]);
    if (!L2) continue;
    if (!legs[j].line) legs[j].startLine = L2; // 弯腿起笔一段的直线：收端落在脚里时沿它走出去（竖折）
    const u =
      dot(legs[j - 1].line.d, legs[j - 1].chord) >= 0
        ? legs[j - 1].line.d
        : [-legs[j - 1].line.d[0], -legs[j - 1].line.d[1]];
    const v = dot(L2.d, legs[j].chord) >= 0 ? L2.d : [-L2.d[0], -L2.d[1]];
    const den = cross(u, v);
    // 两条腿的走向要转够 35° 才是折角：竖弯钩的竖与弯是顺势的，不能切角
    if (Math.abs(den) < Math.sin(rad(35))) continue;
    const w = (median(legs[j - 1].validW) + median(legs[j].validW)) / 2;
    const t = cross(sub(L2.mu, legs[j - 1].line.mu), v) / den,
      P = add(legs[j - 1].line.mu, u, t);
    // 交点须在两条腿相接的那一头附近（各自最后一个／第一个中心点的 2.5 倍笔宽 + 20 之内），否则不是同一个折角
    const near =
      Math.hypot(
        P[0] - legs[j - 1].center.at(-1)[0],
        P[1] - legs[j - 1].center.at(-1)[1],
      ) <=
        2.5 * w + 20 &&
      Math.hypot(P[0] - legs[j].center[0][0], P[1] - legs[j].center[0][1]) <=
        2.5 * w + 20;
    if (!near) continue;
    const awayPrev = den > 0 ? [u[1], -u[0]] : [-u[1], u[0]],
      awayNext = den > 0 ? [v[1], -v[0]] : [-v[1], v[0]];
    const c = 0.2 * w;
    // 折角衬线边：拐角外侧离交点最近的平直边链（不与两条腿平行）；找不到就用两腿方向的角平分线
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
        (ch) =>
          Math.abs(cross(u, ch.d)) > 0.2 && Math.abs(cross(v, ch.d)) > 0.2,
      )
      .sort((x, y) => y.len - x.len);
    // 拐角外侧是尖角（两条平直的外侧边直接相交，既没有圆角、也没有折角衬线边：邢 5、帮 5 的撇接弯）：中线经过拐角，不切角——
    // 用户 2026-12-13 保存邢 5，拐角点就在骨架拐角 (786,469)。外侧是圆角的（竖弯钩的竖接横段：匜 4、腕 12）照旧沿角平分线切角。
    if (!chains.length) {
      const eOut = unit(add(awayPrev, awayNext, 1));
      // 尖顶离交点多远：两条外侧边的交点在半笔宽 ÷ sin(转角一半) 处，转角越小尖顶越远；至少笔宽 + 20，至多 3 倍笔宽
      const reach = Math.min(
        3 * w,
        Math.max(
          w + 20,
          w /
            2 /
            Math.max(
              0.1,
              Math.sin(0.5 * Math.asin(Math.min(1, Math.abs(den)))),
            ) +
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
        continue;
      }
    }
    let eUsed = chains.length ? chains[0].d : e;
    const a = c / Math.abs(cross(u, eUsed));
    let b = (-a * cross(u, eUsed)) / cross(v, eUsed);
    if (b < 0) {
      eUsed = e;
      b = (a * Math.abs(cross(u, e))) / Math.abs(cross(v, e));
    }
    if (Math.abs(b) > w + 30) continue;
    const A1 = add(P, u, -a),
      A2 = add(P, v, b);
    segs[j - 1] = segs[j - 1].filter((p) => dot(sub(p, A1), u) <= 0.5);
    segs[j - 1].push(A1);
    segs[j] = segs[j].filter((p) => dot(sub(p, A2), v) >= -0.5);
    // 急拐角（竖弯钩的竖接横段）里拐角块的内圆角把弯腿头一两站的内缘抬高、中线跟着鼓 2–3（腕 第 12 笔：头站宽 65 对笔身 57，
    // 用户把那一点从 −21 改到横段上）。拐角之后 0.3–1 倍笔宽内的中心点若是一条直线（各自最小二乘的偏离都 ≤ 0.6），把前 0.3 倍笔宽内的
    // 中心点投到这条直线；之后还在缓缓弯的（化 4 的弯是大半径的弧，手画也跟着弧走）是真实走向，不动。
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
  // 弯接钩（用户 2026-12-13 保存 七 2 竖弯钩）：横段的末端是直的、钩从最低点往上挑，接头是两条中线的拐角——按折角衬线边切角，
  // 外侧是尖角就经过拐角，否则沿角平分线切角；不走并笔区的骨架弧（骨架弧贴弯的内侧，比用户画的切角高 7）。
  // 竖钩的竖接钩（东 3、编 9）不在此列：那是一条直线腿接横向的钩，接头是弧，照旧走骨架弧。
  {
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
      // 横段末尾几站的截面切进了钩的墨、宽度一站站涨上去（67 → 70 → 73 → 77 → 82 → 90），中点被带高：从末端往回去掉宽度超过笔身宽 1.08 倍 + 2 的站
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
        // 只管「横段朝右走到头、钩从右端往上挑」这一种（竖弯钩、横折弯钩的弯接钩）：横折钩的竖接钩、犭 的弯钩、阝 的横撇弯钩（横段朝左、钩朝左上）接头是弧，照旧走骨架弧
        const rightEndUp = u[0] > Math.cos(rad(35)) && v[1] > Math.cos(rad(35));
        if (!(Math.abs(den) >= Math.sin(rad(35)))) restore();
        if (!(rightEndUp && Math.abs(den) >= Math.sin(rad(35)))) restore();
        else if (cutNote) notes.push(cutNote);
      }
    }
  }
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

  // 拼接线：直线腿的外侧端延长到中心线出墨迹处；非直线相接处用两腿首末测站之间的骨架点连接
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
      // 并笔区里的骨架点自身会左右摆动 ±2–4 单位（琟 第 5 笔撇过肩块时 x 来回 4）：5 点滑动平均抹平，两端不动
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
    if (leg.line && seg.length) {
      const L = leg.straightLine,
        sgn = dot(sub(dense[leg.to], dense[leg.from]), L.d) >= 0 ? 1 : -1;
      // 横的起笔落在竖上（瀣 第 5 笔：横的左端压在一根竖上，竖从横的上下两侧都伸出去，出墨迹之前那一截两侧都是别笔的墨）：
      // 笔身从块的内侧边起笔，不穿到出墨迹处（用户 2026-12-12 保存：从竖的右侧 (529,753) 起笔）。
      // 只管横的起端：竖落在横上的收笔、横的收端落在别的笔上，没有标准，照旧延长到出墨迹处；L 角、T 口只有一侧是别笔的墨，也照旧
      const half = leg.validW?.length ? median(leg.validW) / 2 : 10;
      const crossingBlock = (p, body, sign) => {
        const q0 = dot(sub(p, L.mu), L.d),
          e = lineExit(L.mu, L.d, sign),
          qe = dot(sub(e, L.mu), L.d),
          run = Math.abs(qe - q0);
        if (run <= 8) return false;
        // 块里两侧伸出的距离要达到笔身起笔处半个厚度的 3 倍（瀣 5：100／82 对 15）：上扬的横起笔头两侧只伸出笔身厚度的 1.1 倍（颈 5、到 6），不是块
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
      // 块里的站宽度是笔身的好几倍（瀣 5：182 对 30）：起（收）笔点取块之后第一个笔身宽的中心点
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
    if (out.length && seg.length) out.push([...out.at(-1)], seg[0]);
    out.push(...seg);
    if (legs[j + 1]?.tinyHook) ctx.stemEndAt = out.length; // 后面是没有钩的钩腿：记下笔身到哪里
  });
  ctx.points = out.filter(
    (p, i) =>
      !i || Math.hypot(p[0] - out[i - 1][0], p[1] - out[i - 1][1]) > 0.3,
  );
  ctx.legDirs = legDirs;
  ctx.dense = dense;
  ctx.legProfiles = legs.map((leg) => ({
    len: leg.len,
    straight: !!leg.line,
    hook: !!leg.hook,
    stations: leg.profileStations ?? [],
  }));
  ctx.name = name;
  // 调试信息（画板参考层与排查用）：每条腿的测站范围、拟合直线与量出的中心点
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
  return straightEnds;
}
