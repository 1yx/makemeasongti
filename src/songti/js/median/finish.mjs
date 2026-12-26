// 清理笔段接头，恢复起笔圆瓣，再把简化后的路径收回墨迹。
import { medianTransition } from "../median-transitions.mjs";
import { polylineLength, resampleN, simplify } from "./polyline.mjs";
import { add, dot, sub, unit } from "./vectors.mjs";

// 两个相距很近的点之间若有很长的绕行，先消去它，再添加刻意保留的起笔路径。
function trimLoops(points, notes) {
  const EXCURSION_CLOSE = 12;
  for (let found = true; found && points.length > 2;) {
    found = false;
    for (let i = 0; i < points.length - 2 && !found; i++)
      for (let j = i + 2; j < points.length; j++) {
        if (
          Math.hypot(
            points[i][0] - points[j][0],
            points[i][1] - points[j][1],
          ) >= EXCURSION_CLOSE
        )
          continue;
        if (polylineLength(points.slice(i, j + 1)) <= 20) break;
        notes.push(`去掉 ${i + 1}→${j + 1} 点间绕回原处的游程`);
        points = [...points.slice(0, i + 1), ...points.slice(j)];
        found = true;
        break;
      }
  }
  return points;
}

// 圆瓣内的去程和回程分居中轴两侧。单独记下额外路程，以便和引导线比较。
function restoreLobes(ctx, points) {
  const { notes } = ctx;
  let detourTotal = 0;
  for (const lobe of ctx.lobes) {
    const J = lobe.pts.at(-1),
      S = [...lobe.pts].reverse();
    let at = 0;
    for (let i = 1; i < points.length; i++)
      if (
        Math.hypot(points[i][0] - J[0], points[i][1] - J[1]) <
        Math.hypot(points[at][0] - J[0], points[at][1] - J[1])
      )
        at = i;
    if (Math.hypot(points[at][0] - J[0], points[at][1] - J[1]) > 25) continue;
    const normals = S.map((p, i) => {
      const a = S[Math.max(0, i - 10)],
        b = S[Math.min(S.length - 1, i + 10)],
        t = unit(sub(b, a));
      return [-t[1], t[0]];
    });
    const incoming = at > 0 ? unit(sub(points[at], points[at - 1])) : [1, 0];
    const sign = dot(normals[0], [-incoming[0], -incoming[1]]) >= 0 ? 1 : -1;
    const offset = lobe.pts.map((_, i) =>
      Math.min(8, Math.max(4, 0.17 * lobe.half[i])),
    );
    const out = S.map((p, i) => add(p, normals[i], sign * offset[i]));
    const dirEnd = unit(sub(S.at(-1), S.at(-2))),
      turn = add(S.at(-1), dirEnd, offset.at(-1));
    const back = S.map((p, i) =>
      add(p, normals[i], -sign * offset[i]),
    ).reverse();
    points = [
      ...points.slice(0, at + 1),
      ...out,
      turn,
      ...back,
      ...points.slice(at + 1),
    ];
    detourTotal += polylineLength([...out, turn, ...back]);
    notes.push(
      `提的起笔瓣：在 ${J.map(Math.round)} 处下去再上来（两臂各离瓣的中线 ${offset[Math.floor(offset.length / 2)].toFixed(1)}，下去靠${sign > 0 ? "后" : "前"}一侧）`,
    );
  }
  return { points, detourTotal };
}

function smooth(points, { inside, D, notes }) {
  let line = resampleN(
    points,
    Math.max(6, Math.round(polylineLength(points) / 3)),
  );
  line = line.map((p, i) => {
    if (i === 0 || i === line.length - 1) return p;
    let x = 0,
      y = 0,
      c = 0;
    for (
      let j = Math.max(0, i - 1);
      j <= Math.min(line.length - 1, i + 1);
      j++
    ) {
      x += line[j][0];
      y += line[j][1];
      c++;
    }
    return [x / c, y / c];
  });
  const centered0 = line.map((p) => {
    if (inside(p)) return p;
    let bestP = null;
    for (let dx = -6; dx <= 6; dx++)
      for (let dy = -6; dy <= 6; dy++) {
        const q = [p[0] + dx, p[1] + dy];
        if (inside(q) && (!bestP || D(q) > D(bestP))) bestP = q;
      }
    if (bestP) notes.push(`点 ${p.map(Math.round)} 出区，收点`);
    return bestP ?? p;
  });
  let centered = centered0;
  const doublesBack = (a, b, c) => dot(sub(b, a), sub(c, b)) < 0;
  while (
    centered.length > 2 &&
    doublesBack(centered[0], centered[1], centered[2])
  ) {
    notes.push(`起端折返点 ${centered[1].map(Math.round)} 去掉`);
    centered = [centered[0], ...centered.slice(2)];
  }
  while (
    centered.length > 2 &&
    doublesBack(centered.at(-1), centered.at(-2), centered.at(-3))
  ) {
    notes.push(`收端折返点 ${centered.at(-2).map(Math.round)} 去掉`);
    centered = [...centered.slice(0, -2), centered.at(-1)];
  }
  return centered;
}

// 栅格给出近似位置，偶奇规则复核细小的边界。沿相邻线段向内找最近的可用点。
function boundary({ rings, inside }) {
  const exact = (p) => {
    let c = false;
    for (const ring of rings)
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i],
          b = ring[(i + 1) % ring.length];
        if ((a[1] <= p[1] && p[1] < b[1]) || (b[1] <= p[1] && p[1] < a[1])) {
          if (a[0] + ((p[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1]) > p[0])
            c = !c;
        }
      }
    return c;
  };
  const inInk = (p) => inside(p) && exact(p);
  const pullIn = (p, q) => {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    for (let s = 0.5; s <= 4; s += 0.25) {
      const v = add(p, sub(q, p), s / len);
      if (inInk(v)) return v;
    }
    return p;
  };
  return { inInk, pullIn, exact };
}

function fitToInk(
  { name, box, notes },
  centered,
  body,
  eps,
  { inInk, pullIn },
) {
  const out = simplify(centered, eps).map((p, i, arr) => {
    const r = [Math.round(p[0]), Math.round(p[1])];
    if (inInk(r)) return r;
    const v = pullIn(inInk(p) ? r : p, arr[i === 0 ? 1 : i - 1]);
    return inInk(v) ? v : p;
  });
  let final = out;
  const ext0 = box[2] - box[0];
  if (
    name === "横" &&
    body &&
    out.length >= 2 &&
    ext0 >= box[3] - box[1] &&
    body.reach >= 0.85 * ext0
  ) {
    const stray = Math.max(
      ...out.map((p) => Math.abs(p[1] - body.reachLine[0][1])),
    );
    if (stray > 0.8 * body.thick) {
      notes.push(
        `量出的中线离开笔身中线（横离中线最远 ${Math.round(stray)}、笔身厚 ${Math.round(body.thick)}）：按笔身中线走 ${body.reachLine.map((p) => p.map(Math.round).join(",")).join("→")}`,
      );
      final = body.reachLine
        .map((p) => [Math.round(p[0]), Math.round(p[1])])
        .map((p, i) =>
          inInk(p) ? p : pullIn(p, final[Math.min(i, final.length - 1)]),
        );
    }
  }
  return final;
}

function transition({ rings, ring0, name }, final, { inInk, pullIn, exact }) {
  const adjusted = rings.length === 1 && medianTransition(final, ring0, name);
  if (adjusted) {
    const next = simplify(adjusted, 0.45).map((p, i, line) => {
      const near = line[i ? i - 1 : 1];
      return inInk(p) ? p : pullIn(p, near);
    });
    const valid = next.every((p, i) => {
      if (!inInk(p)) return false;
      if (!i) return true;
      const a = next[i - 1],
        n = Math.ceil(Math.hypot(...sub(p, a)) / 3);
      for (let k = 1; k < n; k++)
        if (!exact(add(a, sub(p, a), k / n))) return false;
      return true;
    });
    if (valid && Math.abs(polylineLength(next) - polylineLength(final)) < 40)
      final = next;
  }
  return final;
}

export function finishTrace(ctx, path, body, eps) {
  const { points, detourTotal } = restoreLobes(ctx, trimLoops(path, ctx.notes));
  const centered = smooth(points, ctx);
  const ink = boundary(ctx);
  const fitted = fitToInk(ctx, centered, body, eps, ink);
  return { final: transition(ctx, fitted, ink), detourTotal };
}
