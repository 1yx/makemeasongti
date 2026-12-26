// 把骨架主路径分成有方向的笔段。from、to、h 以密采样后的点为单位，长度采用字形坐标。
import { foldTailOf } from "./body.mjs";
import { LEG_MIN, STATION_STEP, TURN_MIN, TURN_WINDOW } from "./parameters.mjs";
import { polylineLength, resampleN } from "./polyline.mjs";
import { dot, median, rad, sub, unit } from "./vectors.mjs";

// 在固定弦长上测转角。先取转角最大的候选，同一窗口只保留一个折点。
function splitAtTurns(mainPath, notes) {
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
  return { dense, dir, step, h, turn, legs };
}

// 首尾短段可能是衬线，也可能是一笔的实际收尖。用宽度和前后方向共同区分。
function mergeSpurs(legs, name, distance) {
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
        const wShort = median(legs[j].points.map((p) => distance(p))),
          wNb = median(nb[0].points.map((p) => distance(p)));
        const namedHead =
          j === 0 &&
          legs[j].len >= 50 &&
          ((/横/.test(name ?? "") &&
            Math.abs(own[1]) <= 0.35 * Math.abs(own[0])) ||
            (/^竖/.test(name ?? "") &&
              Math.abs(own[0]) <= 0.35 * Math.abs(own[1])));
        const wholeStraight =
          /^(横|竖)$/.test(name ?? "") &&
          legs.length === 2 &&
          nb[0].len >= LEG_MIN;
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
}

// 竖段向钩部缓慢转弯时，峰值转角不足以切开二者。先分出前方笔身，
// 再让末段参与钩尖测量，避免把整条竖段截掉。
function separateHook(legs, name, notes) {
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
}

export function segmentPath(ctx, mainPath) {
  const { name, notes } = ctx;
  const sample = splitAtTurns(mainPath, notes);
  const { legs, step } = sample;
  mergeSpurs(legs, name, ctx.D);
  if (!legs.length) return null;
  separateHook(legs, name, notes);
  const straightStart =
    legs.length === 1
      ? /^(横|竖|提)$/.test(name ?? "")
      : /^(横|竖|提)/.test(name ?? "");
  const forced = new Set(straightStart ? [0] : []);
  const hookLeg =
    /钩$/.test(name ?? "") && legs.at(-1).len <= 250 ? legs.length - 1 : -1;
  const stride = Math.max(2, Math.round(STATION_STEP / step));
  legs.forEach((leg) => {
    leg.chord = unit(sub(leg.points.at(-1), leg.points[0]));
  });
  return { ...sample, forced, hookLeg, stride };
}
