import {pathKey, matchRegions} from '../lib/bridges/region-identity.mjs';
export {pathKey, matchRegions};
// order 按槽位存（order[槽位]＝区号），reversed 按区域存（reversed[区号]），与 bridgeState／generate 一致。
// 把上一状态的笔序／方向带到新切分：未变区域保留槽位与方向，新区域先用默认对应给它们的槽位，没有默认（笔数不符）或槽位已被占时按剩余槽位顺序补。
// 返回新的 order／reversed 与 remap 记录（kept／auto 为新区号，dropped 为旧区号，map 供中线覆盖跟着区域走）。
export function carryCorrespondence(previous, next, {order, reversed, defaults = null}) {
  const {map, dropped, fresh} = matchRegions(previous, next);
  const n = next.length;
  const nextOrder = new Array(n).fill(-1), nextReversed = new Array(n).fill(false);
  const kept = [];
  map.forEach((j, i) => { if (j < 0) return; nextReversed[j] = !!reversed[i]; kept.push([j, order.indexOf(i)]); });
  // 区域变少（合并）时保留下来的旧槽位可能超出新范围：按旧槽位的先后改排成 0…k-1，未变笔之间相对次序不变。
  const compact = kept.some(([, s]) => s >= n);
  const rank = new Map(compact ? [...new Set(kept.map(([, s]) => s))].sort((a, b) => a - b).map((s, k) => [s, k]) : []);
  const taken = new Set();
  for (const [j, s] of kept) { const slot = compact ? rank.get(s) : s; nextOrder[slot] = j; taken.add(slot); }
  const free = Array.from({length: n}, (_, s) => s).filter(s => !taken.has(s));
  for (const j of fresh) {
    const d = defaults ? defaults.order.indexOf(j) : -1;
    if (d >= 0 && free.includes(d)) { nextOrder[d] = j; nextReversed[j] = !!defaults.reversed[j]; free.splice(free.indexOf(d), 1); taken.add(d); }
  }
  for (const j of fresh) {
    if (nextOrder.includes(j)) continue;
    nextOrder[free.shift()] = j;
    if (defaults) nextReversed[j] = !!defaults.reversed[j];
  }
  return {order: nextOrder, reversed: nextReversed, remap: {map, kept: map.filter(j => j >= 0), auto: fresh, dropped}};
}
