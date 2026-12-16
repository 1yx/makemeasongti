// Atlas-only morphology. The generation engine keeps its structural classes.
import { pathToRings } from "../geometry/outline-median.mjs";

export const vertical = [
  ["有头部衬线 · 有尾部衬线", "短头部衬线", "口1 扣4 吗1 只1 和6"],
  ["有头部衬线 · 有尾部衬线", "短头部衬线 · 头部被覆盖", "石3 岩6 硬3 码3 矾3"],
  ["有头部衬线 · 有尾部衬线", "长头部衬线", "中4 申5 冲6 伸7 卜1"],
  ["有头部衬线 · 有尾部衬线", "长头部衬线 · 头部被覆盖", "你2 他2 们2 休2 位2"],
  ["有头部衬线 · 无尾部衬线", "长头部衬线", "虫4 上1 山1"],
  ["无头部衬线 · 有尾部衬线", "", "斤4"],
  ["无头部衬线 · 无尾部衬线", "", "丐2"],
  ["无头部衬线 · 无尾部衬线", "头部被覆盖", "壬3"],
].map(([family, detail, examples]) => ({
  family,
  detail,
  refs: examples.split(" "),
  label: [family, detail].filter(Boolean).join(" · "),
}));

// Use the central shaft to set scale. Measure the upper and lower contours
// independently so a long straight shaft cannot dilute a small end difference.
export function profile(path) {
  const rings = pathToRings(path);
  const pts = rings.flat();
  const ys = pts.map((p) => p[1]),
    top = Math.max(...ys),
    bottom = Math.min(...ys);
  function span(axis, v) {
    const xs = [];
    for (const ring of rings) {
      let a = ring.at(-1);
      for (const b of ring) {
        if (a[axis] > v !== b[axis] > v) {
          const t = (v - a[axis]) / (b[axis] - a[axis]);
          xs.push(a[1 - axis] + t * (b[1 - axis] - a[1 - axis]));
        }
        a = b;
      }
    }
    return [Math.min(...xs), Math.max(...xs)];
  }
  const shaft = [0.3, 0.4, 0.5, 0.6, 0.7].map((t) =>
    span(1, bottom + (top - bottom) * t),
  );
  const median = (i) => shaft.map((s) => s[i]).sort((a, b) => a - b)[2];
  const l = median(0),
    w = median(1) - l;
  if (!(w > 0)) return null;
  const head = [],
    tail = [];
  for (let i = 0; i < 16; i++) {
    const [lo, hi] = span(0, l + (w * (i + 0.5)) / 16);
    head.push(Math.min(2, (top - hi) / w));
    tail.push(Math.min(1, (lo - bottom) / w));
  }
  const right = Math.max(
    ...pts.filter((p) => p[1] >= top - 1.6 * w).map((p) => p[0]),
  );
  return {
    head,
    tail,
    overhang: Math.min(1, Math.max(0, (right - l) / w - 1)),
  };
}
export function distance(a, b) {
  const diff = (x, y) =>
    x.reduce((sum, v, i) => sum + Math.abs(v - y[i]), 0) / x.length;
  return (
    diff(a.head, b.head) +
    1.6 * diff(a.tail, b.tail) +
    Math.abs(a.overhang - b.overhang)
  );
}
export function verticalIndex(glyphs, paths) {
  const cache = new Map();
  function measure(id) {
    if (!cache.has(id)) cache.set(id, profile(paths[id]));
    return cache.get(id);
  }
  const refs = vertical.flatMap((group, index) =>
    group.refs.map((key) => {
      const g = glyphs[key[0]],
        i = Number(key.slice(1)) - 1;
      if (g?.seq[i]?.[0] !== "竖") throw Error("竖画样例笔号不符 " + key);
      const id = g.paths[i],
        shape = measure(id);
      if (!shape) throw Error("无法测量竖画 " + key);
      return { key, id, index, shape };
    }),
  );
  return (k, i, id) => {
    const shape = measure(id);
    const ref = refs.find((r) => r.key === k + (i + 1) && r.id === id);
    const nearest =
      ref ??
      (shape &&
        refs.reduce((a, b) =>
          distance(shape, a.shape) <= distance(shape, b.shape) ? a : b,
        ));
    if (!nearest) return ["轮廓待辨", "未能测出连续竖身。"];
    const group = vertical[nearest.index];
    return [
      group.label,
      "对照 " +
        group.refs.map((x) => x[0] + "·" + x.slice(1)).join("、") +
        " 的头尾轮廓。",
    ];
  };
}
