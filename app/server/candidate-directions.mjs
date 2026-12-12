// 候选的区域方向标记 reversed[区域] 按修桥区的约定是相对「按当前切分桥重新提取出来的追踪中线」要不要反转，不是相对候选里存的中线：
// 修桥区（bridgeState）每次都重新提取，再套这个标记定展示与播放的方向。换中线（刷新已验收产物、恢复原生切口）时若按新中线重算它，
// 追踪中线与书写方向相反的笔（多数笔）都会倒着画——2026-12-09 刷新过的 272 字里 228 字如此。
// 这里给出按约定同步标记的方法与核对：同步后的候选在修桥区展示的方向须与产物中线（书写方向）一致。
import {defaultReversed} from '../lib/bridges/shared.mjs';

const chord = m => m && m.length >= 2 ? [m.at(-1)[0] - m[0][0], m.at(-1)[1] - m[0][1]] : null;
export const sameDirection = (a, b) => { const p = chord(a), q = chord(b); return !!p && !!q && p[0] * q[0] + p[1] * q[1] > 0; };

// 追踪相对的标记：追踪中线要不要反转才是书写方向（与 generate 里 defaultReversed 的用法一致；笔名没有方向规则的折笔等看参考中线）。
export const tracerRelative = (feature, tracedMedian, guide) => chord(tracedMedian) ? defaultReversed(feature, tracedMedian, guide) : false;

// 修桥区展示／播放用的中线：state.medians[区域] 是重新提取的追踪中线，按 state.reversed[区域] 决定是否反转。
export const shownMedian = (state, region) => { const m = state.medians?.[region]; return chord(m) ? (state.reversed?.[region] ? [...m].reverse() : m) : null; };

// 修桥区展示方向与产物中线不一致的笔（槽位号，1 起）。
// 明确画反的笔：修桥区展示方向与产物中线的夹角余弦低于 -0.3。短笔（点一类的四五个点）的追踪中线与按轮廓量的中线走向可以差到近乎垂直，
// 同向、反向都算不上——那是形状的差别不是方向反了，不拿它当阻断原因（郓 第 5 笔）
export function opposedStrokes(candidate, state, limit = -0.3) {
  const out = [];
  (state.order ?? candidate.order ?? []).forEach((region, slot) => {
    const shown = shownMedian(state, region), want = candidate.glyph?.medians?.[slot], p = chord(shown), q = chord(want);
    if (!p || !q) return;
    if ((p[0] * q[0] + p[1] * q[1]) / (Math.hypot(...p) * Math.hypot(...q)) < limit) out.push(slot + 1);
  });
  return out;
}

export function directionMismatches(candidate, state) {
  const out = [];
  (state.order ?? candidate.order ?? []).forEach((region, slot) => {
    const shown = shownMedian(state, region), want = candidate.glyph?.medians?.[slot];
    if (chord(shown) && chord(want) && !sameDirection(shown, want)) out.push(slot + 1);
  });
  return out;
}

// 同步候选：标记按 state 里重新提取的追踪中线重取（追踪相对），候选的区域中线按这个标记把产物中线反着存回去——
// 这样「reversed ? 反转 : 原样」得到书写方向，与修桥区重新提取后套标记的结果一致。reference 是参考中线（按槽位），没有就退到产物中线。
// 返回 {changed: 改动的区域数, mismatches: 同步后仍与产物中线方向不一致的笔}。
export function syncRegionDirections(candidate, state, reference) {
  const n = (state.order ?? candidate.order).length;
  const before = Array.isArray(candidate.reversed) ? candidate.reversed : null;
  const reversed = Array(n).fill(false), medians = Array.isArray(candidate.medians) ? [...candidate.medians] : Array(n).fill(null);
  let changed = 0;
  (state.order ?? candidate.order).forEach((region, slot) => {
    reversed[region] = tracerRelative(candidate.sequence?.[slot]?.[0], state.medians?.[region], reference?.[slot] ?? candidate.glyph?.medians?.[slot]);
    const line = candidate.glyph?.medians?.[slot];
    medians[region] = chord(line) ? (reversed[region] ? [...line].reverse() : [...line]) : medians[region] ?? null;
    if (!before || before[region] !== reversed[region]) changed++;
  });
  candidate.reversed = reversed;
  candidate.medians = medians;
  // 核对按同步后的标记（修桥区会套候选的标记）
  return {changed, mismatches: directionMismatches(candidate, {...state, reversed})};
}
