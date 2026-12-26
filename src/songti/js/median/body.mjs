// 沿轮廓边和主轴采样。垂直、水平笔身可提供稳定的方向。

import { TURN_WINDOW } from "./parameters.mjs";
import { polylineLength, resampleN } from "./polyline.mjs";
import { dot, sub, unit } from "./vectors.mjs";

// 墨迹内判定（多边形偶奇）与距离变换的双线性插值。
export function sampler(rings, grid, dist) {
  const inside = (point) => {
    let c = 0;
    for (const ring of rings)
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i],
          b = ring[(i + 1) % ring.length];
        if (
          (a[1] <= point[1] && point[1] < b[1]) ||
          (b[1] <= point[1] && point[1] < a[1])
        ) {
          const x = a[0] + ((point[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
          if (x > point[0]) c++;
        }
      }
    return c % 2 === 1;
  };
  const D = (point) => {
    const fx = (point[0] - grid.x0) * grid.scale - 0.5,
      fy = (point[1] - grid.y0) * grid.scale - 0.5;
    const c0 = Math.floor(fx),
      r0 = Math.floor(fy);
    if (c0 < 0 || r0 < 0 || c0 + 1 >= grid.w || r0 + 1 >= grid.h) return 0;
    const tx = fx - c0,
      ty = fy - r0,
      at = (c, r) => dist[r * grid.w + c];
    return (
      (at(c0, r0) * (1 - tx) + at(c0 + 1, r0) * tx) * (1 - ty) +
      (at(c0, r0 + 1) * (1 - tx) + at(c0 + 1, r0 + 1) * tx) * ty
    );
  };
  return { inside, D };
}

// 外缘（无衬线侧）的方向表：横 → 下；竖、撇 → 左；往右下的点、捺 → 右；往右上的提 → 下。量测站的法向朝向与画板的外缘叠加共用这一份
// （用户 2026-12-14：每个笔画都该按轨迹方向、去掉起收笔的切面后判哪一边是外缘——方向表先对齐，按几何判另议）
export const outerSide = (d) =>
  Math.abs(d[1]) <= Math.abs(d[0]) * 0.6
    ? [0, -1]
    : Math.abs(d[0]) <= Math.abs(d[1]) * 0.6
      ? [-1, 0]
      : d[1] > 0
        ? [0, -1]
        : d[0] > 0
          ? [1, 0]
          : [-1, 0];

// ---------- 主流程 ----------
// 重算一笔的中线。strokePath 是该笔的轮廓路径，feature 是笔名（定向与腿的类型），options.direction.start 可代替笔名定向。
// 返回 {points, notes, caps, legs, skeleton, grid, dist}；算不出时 points 为 null，notes 说明原因。
// skeleton = {w, h, x0, y0, scale, data}：细化后的骨架位图（像素中心 = (x0 + (c+0.5)/scale, y0 + (r+0.5)/scale)），供调试与画板参考层。
// 笔身中线：横（竖）的笔身是墨迹最下（左）一侧起连续的那一段，最薄处的厚度当笔身厚，厚度不超过它的 1.6 倍 + 4 的列（行）是笔身，
// 下缘（左缘）离笔身下缘（左缘）的中位不超过 6 的才留在同一条笔身上（并进来的别笔墨、起笔头、收笔鳞都厚、都不平）；中线取各列（行）截面中点的中位
export function axisBodyLine(inside, box, axis) {
  const [bx0, by0, bx1, by1] = box;
  const cols = [];
  if (axis === "x") {
    for (let x = Math.ceil(bx0); x <= bx1; x += 2) {
      let bottom = null;
      for (let y = Math.floor(by0); y <= by1; y += 0.5)
        if (inside([x, y])) {
          bottom = y;
          break;
        }
      if (bottom == null) continue;
      let top = bottom;
      while (top + 0.5 <= by1 && inside([x, top + 0.5])) top += 0.5;
      cols.push({ at: x, low: bottom, h: top - bottom });
    }
  } else {
    for (let y = Math.ceil(by0); y <= by1; y += 2) {
      let left = null;
      for (let x = Math.floor(bx0); x <= bx1; x += 0.5)
        if (inside([x, y])) {
          left = x;
          break;
        }
      if (left == null) continue;
      let right = left;
      while (right + 0.5 <= bx1 && inside([right + 0.5, y])) right += 0.5;
      cols.push({ at: y, low: left, h: right - left });
    }
  }
  if (cols.length < 6) return null;
  const hs = cols.map((c) => c.h).sort((a, b) => a - b),
    h0 = hs[Math.floor(hs.length * 0.2)];
  const body = cols.filter((c) => c.h <= 1.6 * h0 + 4);
  if (body.length < 6 || body.length < 0.25 * cols.length) return null;
  const lows = body.map((c) => c.low).sort((a, b) => a - b),
    low = lows[lows.length >> 1];
  const flat = body.filter((c) => Math.abs(c.low - low) <= 6);
  if (flat.length < 6) return null;
  const mids = flat.map((c) => c.low + c.h / 2).sort((a, b) => a - b),
    mid = mids[mids.length >> 1];
  const from = Math.min(...flat.map((c) => c.at)),
    to = Math.max(...flat.map((c) => c.at));
  // 下缘（左缘）同样平的列不论厚薄都算这条笔身够得着的范围（块、鳞压在上面的那一段笔身还在）
  const reachCols = cols.filter((c) => Math.abs(c.low - low) <= 6),
    reachFrom = Math.min(...reachCols.map((c) => c.at)),
    reachTo = Math.max(...reachCols.map((c) => c.at));
  return axis === "x"
    ? {
        from,
        to,
        span: to - from,
        thick: h0,
        reach: reachTo - reachFrom,
        line: [
          [from, mid],
          [to, mid],
        ],
        reachLine: [
          [reachFrom, mid],
          [reachTo, mid],
        ],
      }
    : {
        from,
        to,
        span: to - from,
        thick: h0,
        reach: reachTo - reachFrom,
        line: [
          [mid, from],
          [mid, to],
        ],
        reachLine: [
          [mid, reachFrom],
          [mid, reachTo],
        ],
      };
}

// 折笔后一个成分的走向判据（方向向量是字形坐标，y 向上）：撇→左下；横起头的折→向下；竖起头的折、竖弯→向右；提→右上；点→右下。
// 不是这种折笔（横、竖、钩笔等）返回 null
export function foldTailOf(name) {
  if (typeof name !== "string") return null;
  const m = /^(横|竖|撇|点)(撇|折|提|点|弯)/.exec(name);
  if (!m) return null;
  const [, head, tail] = m;
  if (tail === "撇") return (d) => d[0] < 0 && d[1] < 0;
  if (tail === "折")
    return head === "横"
      ? (d) => d[1] < 0 && Math.abs(d[1]) >= 0.5 * Math.abs(d[0])
      : (d) => d[0] > 0 && Math.abs(d[1]) <= 0.7 * Math.abs(d[0]);
  if (tail === "提") return (d) => d[0] > 0 && d[1] >= -0.3 * Math.abs(d[0]);
  if (tail === "点")
    return (d) =>
      d[0] > 0 && d[1] < 0 && Math.abs(d[1]) >= 0.3 * Math.abs(d[0]);
  return (d) => d[0] > 0; // 竖弯
}

// 路径上最大的转角（前后各 TURN_WINDOW 的弦夹角）与它在中线上的位置
export function pathTurn(pts2) {
  const dense = resampleN(
    pts2,
    Math.max(8, Math.round(polylineLength(pts2) / 2)),
  );
  const step = polylineLength(dense) / (dense.length - 1),
    h = Math.max(2, Math.round(TURN_WINDOW / step));
  let turn = 0,
    at = -1;
  for (let i = h; i + h < dense.length; i++) {
    const a = unit(sub(dense[i], dense[i - h])),
      b = unit(sub(dense[i + h], dense[i]));
    const t = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
    if (t > turn) {
      turn = t;
      at = i;
    }
  }
  return { turn, at, dense };
}
