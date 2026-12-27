// Same stroke palette as Chinese Typing Practice. Hue is sampled from a weighted distribution.
/** HSL 颜色（h 为度数；s/l 为百分数 0–100） */
export type Hsl = { h: number; s: number; l: number }

/** 色相上限（k 与密度域均为 0°–320°） */
const HUE_MAX = 320;

/** 密度节点间隔（度） */
const NODE_STEP = 20;

/** 17 节点密度（橙黄 ×2.5、紫 ×1.8 双峰；橙 ×0、绿 ×0.4 双谷） */
const NODE_WEIGHTS = [
  1.2, 0, 2.5, 1.9, 1.3, 0.7, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4, 1.6, 1.8, 1.5, 1.2, 1.0,
];

/** 角度制余弦（色相差按度数计算） */
function cosd(deg: number): number {
  return Math.cos((deg * Math.PI) / 180);
}

/** 节点密度：相邻节点线性插值，范围外取端点值 */
function densityAt(hue: number): number {
  const idx = Math.max(0, Math.min(NODE_WEIGHTS.length - 1, Math.floor(hue / NODE_STEP)));
  const a = NODE_WEIGHTS[idx] ?? 0.5;
  const b = NODE_WEIGHTS[Math.min(NODE_WEIGHTS.length - 1, idx + 1)] ?? a;
  const t = Math.max(0, Math.min(1, (hue - idx * NODE_STEP) / NODE_STEP));
  return a + t * (b - a);
}

/** 密度累积表（0.5° 步长，中点法数值积分） */
const CDF: readonly number[] = (() => {
  const step = 0.5;
  const table: number[] = [0];
  for (let h = step; h <= HUE_MAX + 1e-6; h += step) {
    table.push((table[table.length - 1] ?? 0) + Math.max(0, densityAt(h - step / 2)) * step);
  }
  return table;
})();

/** u∈[0,1] → 色相（密度 CDF 反解，二分查找；u 越界钳制） */
export function hueAt(u: number): number {
  const t = CDF;
  const total = t[t.length - 1] ?? 1;
  const target = Math.max(0, Math.min(1, u)) * total;
  let lo = 0;
  let hi = t.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((t[mid] ?? 0) <= target) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const span = (t[hi] ?? 1) - (t[lo] ?? 0) || 1;
  return (lo + (target - (t[lo] ?? 0)) / span) * 0.5;
}

/** 饱和度曲线 S(H) = 69.3 + 25.8·cos(H−103°) + 13.5·cos(2(H−32°))（%，clamp [0,100]） */
export function saturationAt(hue: number): number {
  const v = 69.3 + 25.8 * cosd(hue - 103) + 13.5 * cosd(2 * (hue - 32));
  return Math.max(0, Math.min(100, v));
}

/** 亮度曲线 L(H) = 37.6 + 12.8·cos(H−302°)（%，clamp [0,100]） */
export function lightnessAt(hue: number): number {
  const v = 37.6 + 12.8 * cosd(hue - 302);
  return Math.max(0, Math.min(100, v));
}

/** k 区间分档：1–6 笔 0°/270°、7–8 笔 −20°/290°、9–12 笔 −20°/320°、13+ 笔 0°/320° */
function kRangeFor(total: number): { kMin: number; kMax: number } {
  if (total <= 6) {return { kMin: 0, kMax: 270 };}
  if (total <= 8) {return { kMin: -20, kMax: 290 };}
  if (total <= 12) {return { kMin: -20, kMax: 320 };}
  return { kMin: 0, kMax: 320 };
}

/** 第 i 笔（0 起，共 total 笔）的 HSL；单笔字取 k = kMin */
export function strokeHsl(i: number, total: number): Hsl {
  const { kMin, kMax } = kRangeFor(total);
  const p = total <= 1 ? 0 : i / (total - 1);
  const hue = hueAt((kMin + p * (kMax - kMin)) / HUE_MAX);
  return { h: hue, s: saturationAt(hue), l: lightnessAt(hue) };
}

/** HSL → hex（s/l 为百分数 0–100） */
export function hslToHex({ h, s, l }: Hsl): string {
  const sn = s / 100;
  const ln = l / 100;
  const a = sn * Math.min(ln, 1 - ln);
  const f = (n: number): number => {
    const k = (n + h / 30) % 12;
    return ln - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
  };
  const to = (v: number): string => Math.round(v * 255).toString(16).padStart(2, '0');
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`;
}

/** 第 i 笔（0 起，共 total 笔）的 hex 色 */
export function strokeColorHex(i: number, total: number): string {
  return hslToHex(strokeHsl(i, total));
}
