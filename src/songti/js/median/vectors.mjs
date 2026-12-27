// 二维向量、角度和环的有向面积。字形坐标 x 向右，y 向上。

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];

export const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s];

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1];

export const cross = (a, b) => a[0] * b[1] - a[1] * b[0];

export const unit = (a) => {
  const l = Math.hypot(a[0], a[1]) || 1;
  return [a[0] / l, a[1] / l];
};

export const median = (arr) =>
  arr.slice().sort((x, y) => x - y)[Math.floor(arr.length / 2)];

export const signedArea = (ring) =>
  ring.reduce((s, p, i) => {
    const q = ring[(i + 1) % ring.length];
    return s + p[0] * q[1] - q[0] * p[1];
  }, 0) / 2;

export const deg = (r) => (r * 180) / Math.PI;

export const rad = (d) => (d * Math.PI) / 180;

export const N8 = [
  [0, 1],
  [1, 1],
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, -1],
  [-1, 0],
  [-1, 1],
];
