// 字形空间内的距离、包围盒与仿射缩放。
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const bounds = (points) => [
  Math.min(...points.map((p) => p[0])),
  Math.min(...points.map((p) => p[1])),
  Math.max(...points.map((p) => p[0])),
  Math.max(...points.map((p) => p[1])),
];
export const fit = (points, from, to) =>
  points.map((p) =>
    [0, 1].map((d) =>
      from[d + 2] === from[d]
        ? (to[d] + to[d + 2]) / 2
        : to[d] +
          ((p[d] - from[d]) / (from[d + 2] - from[d])) * (to[d + 2] - to[d]),
    ),
  );
