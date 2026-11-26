// GSC ⿰ 字的部件统计：左／右槽不同部件数、有无标准 Unicode 编码、各左部首字数与当前有效验收数。
//   node scripts/candidate-inspection/radical-stats.mjs
import fs from 'node:fs';
import path from 'node:path';
import {root, catalog, read} from './lib.mjs';

const tiers = [1, 2, 3].flatMap(tier => fs.readFileSync(path.join(root, `vendor/gsc/gsc_tier_${tier}.txt`), 'utf8').split('\n').map(l => l.trim().split(/\s+/).at(-1)).filter(Boolean).map(ch => ({ch, tier})));
const gsc = new Set(tiers.map(t => t.ch));
const classify = s => {
  const cps = [...s];
  if (cps.length !== 1) return 'name';
  const cp = cps[0].codePointAt(0);
  if (cp >= 0xE000 && cp <= 0xF8FF || cp >= 0xF0000) return 'pua';
  if (cp >= 0x2E80 && cp <= 0x2EFF || cp >= 0x2F00 && cp <= 0x2FDF) return 'radical';
  if (cp >= 0x4E00 && cp <= 0x9FFF || cp >= 0x3400 && cp <= 0x4DBF || cp >= 0x20000 && cp <= 0x323AF || cp >= 0x3000 && cp <= 0x303F || cp >= 0x31C0 && cp <= 0x31EF) return 'cjk';
  return 'other';
};
const byOperator = {};
for (const {ch} of tiers) { const g = catalog.models[ch]?.glyph; if (!g) continue; const k = g.operator ?? g.type; (byOperator[k] ??= 0); byOperator[k]++; }
console.log('GSC 8105 字的结构分布：', Object.entries(byOperator).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(' | '));
const left = new Map(), right = new Map(), both = new Map();
const add = (m, k, ch) => { if (!m.has(k)) m.set(k, new Set()); m.get(k).add(ch); };
for (const {ch} of tiers) {
  const g = catalog.models[ch]?.glyph;
  if (g?.operator !== '⿰') continue;
  add(left, g.operandList[0], ch); add(right, g.operandList[1], ch); add(both, g.operandList[0], ch); add(both, g.operandList[1], ch);
}
const summarize = (name, m) => {
  const byClass = {};
  for (const [k] of m) (byClass[classify(k)] ??= []).push(k);
  console.log(`\n== ${name}：不同部件 ${m.size} 个；按编码分类：` + Object.entries(byClass).map(([c, v]) => `${c} ${v.length}`).join('， '));
};
summarize('左槽（operandList[0]）', left); summarize('右槽（operandList[1]）', right); summarize('左右合并（去重）', both);
const index = read('data/auto-status.json');
const rows = index.rows ?? index;
const stat = chars => { let acc = 0, human = 0; for (const ch of chars) { const r = rows[ch] || {}; if (r.a) { acc++; if (r.v === 'reviewed_pass') human++; } } return {acc, human}; };
const top = [...left.entries()].sort((a, b) => b[1].size - a[1].size).slice(0, 40);
console.log('\n| # | 部首 | 码位 | 类型 | 字数 | 累计 | 有效验收 | 其中人工 |');
let cum = 0;
top.forEach(([k, set], i) => {
  cum += set.size;
  const cp = k.codePointAt(0);
  const type = classify(k) === 'pua' ? `私用区（${catalog.models[k]?.name ?? ''}）` : gsc.has(k) ? 'GSC 字' : '偏旁变形（非字表）';
  const {acc, human} = stat(set);
  console.log(`| ${i + 1} | ${k} | U+${cp.toString(16).toUpperCase()} | ${type} | ${set.size} | ${cum} | ${acc} | ${human} |`);
});
const total = [...left.values()].reduce((s, v) => s + v.size, 0);
console.log(`\n前 ${top.length} 个左部首共 ${cum} 字，占 ⿰ ${total} 字的 ${(cum / total * 100).toFixed(1)}%`);
