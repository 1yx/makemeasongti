// 按横截面和邻笔接触区测量笔端，保留平接与装饰性收笔的区别。
import {
  arm,
  capContact,
  roundedVerticalTail,
  verticalHead,
  verticalHeadSeam,
  outgoingBar,
} from "./stroke-landmarks.mjs";

import { riseLimit } from "./stroke-forms.mjs";
export const yn = (b) => (b ? "有" : "无");
export const slantLimit = 2;

export function inside([x, y], rings) {
  let hit = false;
  for (const ring of rings) {
    let a = ring.at(-1);
    for (const b of ring) {
      if (
        a[1] > y !== b[1] > y &&
        x < a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1])
      )
        hit = !hit;
      a = b;
    }
  }
  return hit;
}
export function flushStem(rings, neighbors) {
  if (rings.length !== 1) return false;
  const ring = rings[0],
    xs = ring.map((p) => p[0]),
    ys = ring.map((p) => p[1]),
    x = Math.min(...xs),
    y = Math.min(...ys),
    w = Math.max(...xs) - x,
    h = Math.max(...ys) - y;
  if (w <= 0 || h <= w) return false;
  let area = 0,
    prev = ring.at(-1);
  for (const point of ring) {
    area += prev[0] * point[1] - point[0] * prev[1];
    prev = point;
  }
  if (Math.abs(Math.abs(area) / 2 - w * h) > 0.01) return false;
  return [
    [y, -1],
    [y + h, 1],
  ].every(([edge, outward]) => {
    const probes = [0.03, 0.25, 0.5, 0.75, 0.97].map((t) => x + w * t);
    const touches = (n, u, d) => inside([u, edge + outward * d], n.rings);
    return (
      neighbors.some(
        (n) => n.name === "横" && probes.every((u) => touches(n, u, 0.1)),
      ) && !neighbors.some((n) => probes.some((u) => touches(n, u, -0.1)))
    );
  });
}
export function clippedFoldHead(rings, neighbors, top) {
  return rings.some((ring) =>
    ring.some(([x, y], i) => {
      const [u, v] = ring[(i + 1) % ring.length];
      if (Math.abs(Math.max(y, v) - top) > 0.5) return false;
      const span = Math.abs(u - x);
      if (span < 5 || span > 45 || Math.abs(v - y) > 0.45 * span) return false;
      const [a, b] = u > x ? ring[(i + 2) % ring.length] : ring.at(i - 1);
      const dx = a - Math.max(x, u);
      const dy = b - (u > x ? v : y);
      if (dx < 35 || dy > -0.2 * dx || dy < -0.7 * dx) return false;
      return neighbors.some((n) =>
        [0.15, 0.5, 0.85].every((t) => {
          const px = x + (u - x) * t,
            py = y + (v - y) * t;
          return (
            inside([px, py + 0.25], n.rings) &&
            !inside([px, py - 0.25], n.rings)
          );
        }),
      );
    }),
  );
}
export function end(line, rings, neighbors) {
  const [x, y] = line[0],
    next = line.find(([u, v]) => Math.hypot(u - x, v - y) > 45) ?? line.at(-1);
  const len = Math.hypot(next[0] - x, next[1] - y) || 1,
    dx = (next[0] - x) / len,
    dy = (next[1] - y) / len;
  const point = (s, t) => [x + dx * s - dy * t, y + dy * s + dx * t];
  const possible = neighbors.filter(
    ({ size: [l, b, w, h] }) =>
      x >= l - 75 && x <= l + w + 75 && y >= b - 75 && y <= b + h + 75,
  );
  const local = rings.map((r) =>
    r.map(([u, v]) => [
      (u - x) * dx + (v - y) * dy,
      (v - y) * dx - (u - x) * dy,
    ]),
  );
  function width(s) {
    const hits = [];
    for (const ring of local) {
      let a = ring.at(-1);
      for (const b of ring) {
        if (a[0] > s !== b[0] > s)
          hits.push(a[1] + ((s - a[0]) * (b[1] - a[1])) / (b[0] - a[0]));
        a = b;
      }
    }
    hits.sort((a, b) => a - b);
    for (let i = 0; i < hits.length - 1; i += 2)
      if (hits[i] < 8 && hits[i + 1] > -8) return hits[i + 1] - hits[i];
    return 0;
  }
  const body = [52, 65, 78, 91, 104].map(width).sort((a, b) => a - b)[2];
  const peak = Math.max(
    ...[-32, -24, -16, -8, 0, 8, 16, 24, 32, 40].map(width),
  );
  let overlap = 0,
    oblique = 0;
  const hits = (p) => possible.some((n) => inside(p, n.rings));
  if (possible.length) {
    for (const t of [-16, -8, 0, 8, 16]) {
      for (let s = -36; s <= 20; s += 4) {
        const p = point(s, t);
        if (!inside(p, rings)) continue;
        const beyond = hits(point(s + 3, t));
        if (beyond && inside(point(s + 3, t), rings)) {
          overlap++;
        } else if (s > 6) {
          const back = hits(point(s - 5, t));
          if (back) {
            oblique++;
          }
        }
        break;
      }
    }
  }
  const seam =
    possible.length &&
    local.some((ring) =>
      ring.some(([u, v], i) => {
        const [a, b] = ring[(i + 1) % ring.length],
          s = (u + a) / 2,
          t = (v + b) / 2;
        if (
          Math.abs(t) > 24 ||
          Math.abs(s) > 22 ||
          Math.abs(v - b) < 25 ||
          Math.abs(u - a) < 2.5
        )
          return false;
        const probes = [-0.22, 0, 0.22].map((f) =>
          point(s + (u - a) * f - 4, t + (v - b) * f),
        );
        if (!probes.every((p) => !inside(p, rings) && hits(p))) return false;
        return true;
      }),
    );
  const horizontalWidths = Array.from({ length: 28 }, (_, i) =>
    width(4 + i * 6),
  ).filter((w) => w > 8);
  const shaft = horizontalWidths.slice(-5).sort((a, b) => a - b)[2];
  return {
    flared:
      horizontalWidths.length >= 10 &&
      Math.max(...horizontalWidths) > Math.max(47, shaft * 1.55),
    ratio: body >= 12 ? peak / body : 1,
    extra: peak - body,
    covered: overlap >= 2 || oblique >= 2 || !!seam,
  };
}

// 共用切线的两侧必须各有笔墨，避免把轮廓自身的倒角当成邻笔接合。
export function insetCap(rings, size, neighbors) {
  const top = size[1] + size[3];
  return rings.some((r) =>
    r.some(([x, y], i) => {
      if (top - y > 0.1) return false;
      return [-1, 1].some((d) => {
        const next = (j) => r[(i + j * d + r.length * 3) % r.length];
        const [u, v] = next(1),
          [a, b] = next(2),
          [c, h] = next(3);
        const w = a - x;
        if (!(
          w > 0 &&
          u - x > 0.6 * w &&
          a - u > 0.04 * w &&
          y - v > 0.18 * w &&
          y - v < 0.65 * w &&
          v - b > 0.18 * w &&
          v - b < w &&
          b - h > 0.2 * w &&
          Math.abs(c - a) < 0.05 * w
        ))
          return false;
        return neighbors.some((n) =>
          [0.1, 0.5, 0.9].every((t) => {
            const p = u + (a - u) * t,
              q = v + (b - v) * t;
            return (
              inside([p + 0.3, q], n.rings) &&
              !inside([p - 0.3, q], n.rings) &&
              !inside([x + (u - x) * t, y + (v - y) * t + 0.3], n.rings)
            );
          }),
        );
      });
    }),
  );
}
export function stemTraits(
  rings,
  size,
  angle,
  headNeighbors,
  head,
  tail,
  banks,
) {
  const [, y, , h] = size,
    axis = arm(rings, size, 1, true, 0.35, 0.65);
  const mid = axis[Math.floor(axis.length / 2)];
  if (!mid) return [null, "无", yn(head.covered)];
  const slope = Math.tan((angle * Math.PI) / 180);
  const central = rings.map((r) =>
    r.map(([x, v]) => [x - mid[0] - (v - mid[1]) * slope, v]),
  );
  const widthAt = (t) => {
    const hits = [];
    for (const r of central) {
      let a = r.at(-1);
      for (const b of r) {
        if (a[1] > t !== b[1] > t)
          hits.push(a[0] + ((t - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
        a = b;
      }
    }
    return Math.max(...hits) - Math.min(...hits);
  };
  const w = widthAt(mid[1]);
  const first = banks.sort((a, b) => b.hi - a.hi)[0];
  const headSerif = verticalHead(
    rings,
    size,
    first
      ? {
          x: first.upper[1],
          level: first.hi,
          slope: 0,
        }
      : {
          x: mid[0] + w / 2,
          level: mid[1],
          slope,
        },
  );
  const checkFoot = Math.abs(angle) < slantLimit && tail.covered;
  const rounded =
    widthAt(y + 2) < w * 0.83 &&
    widthAt(y + Math.min(27, h * 0.22)) > w * 0.9 &&
    widthAt(y + 8) < w * 0.96 &&
    (!checkFoot || roundedVerticalTail(central, size));
  const inset =
    headSerif?.serif === "无" &&
    headNeighbors.some(
      (n) =>
        n.name === "撇" &&
        rings.some((ring) =>
          ring.some((a, i) => {
            let b = ring[(i + 1) % ring.length];
            if (b[1] > a[1]) [a, b] = [b, a];
            const offset = ([u, v]) =>
              u - headSerif.right - (v - headSerif.top) * headSerif.slope;
            const drop = a[1] - b[1],
              depth = headSerif.top - a[1];
            return (
              depth > 8 &&
              depth < 50 &&
              drop > 15 &&
              drop < 90 &&
              offset(a) < -2 &&
              offset(a) > -w * 0.4 &&
              Math.abs(offset(b)) < 1 &&
              [0.25, 0.5, 0.75].every((t) =>
                [-1, 1].every((d) =>
                  inside(
                    [a[0] + (b[0] - a[0]) * t + d, a[1] - drop * t],
                    n.rings,
                  ),
                ),
              )
            );
          }),
        ),
    );
  if (inset) headSerif.serif = "直";
  const covered =
    inset ||
    head.covered ||
    verticalHeadSeam(rings, headSerif, headNeighbors, inside) ||
    capContact(
      rings,
      headNeighbors,
      mid[0] + (y + h - mid[1]) * slope,
      w,
      inside,
    );
  return [headSerif, yn(rounded), yn(covered)];
}
export function tailHasSerif(name, form, rings, size, tail) {
  if (name === "横折" || (name === "横折钩" && form === "类似横折"))
    return roundedVerticalTail(rings, size);
  let kind = name;
  if (["竖折", "撇折", "横折折"].includes(name)) {
    const bar = outgoingBar(name, rings, size);
    if (!bar) return false;
    kind = bar.rise >= riseLimit ? "提" : "横";
    if (kind === "横") tail = end(bar.line, rings, []);
  }
  if (kind === "横") return form !== "类似提" && tail.flared;
  if (kind === "提") return false;
  return !/[钩撇提点]$/.test(name) && tail.ratio > 1.3 && tail.extra > 10;
}
