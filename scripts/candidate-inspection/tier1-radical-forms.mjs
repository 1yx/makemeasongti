// 一级字的部首分组（按写法）：在 kRSUnicode 分组（data/tmp/tier1-radicals.json，按康熙部首号）的基础上，把每个字的部首
// 落到目录（data/catalog.json，hanzi-chai）里与该部首号对应的部件写法上——氵 与 水、扌 与 手、灬 与 火、亻 与 人……
// 一个部首号下的不同写法各成一组，并记下写法所在的位置（⿰0 左、⿱1 底、self 本字、nested 藏在下一层）。
//   node scripts/candidate-inspection/tier1-radical-forms.mjs [--top 20] [--out data/tmp]
// 输出（data/tmp 不入库）：tier1-radical-forms.json（全部分组）、tier1-top20-radical-forms.charList.txt（前 N 组，一行一组）、
// tier1-top20-radical-forms.outstanding.charList.txt（前 N 组里未验收的字，三行：人工退回／过期／待定）。只读 data/。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {catalog, parseArgs, read} from './lib.mjs';
import {RadicalForms, tablesFromSlice, labelOf} from './radical-forms.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const {options} = parseArgs(process.argv.slice(2), {valueOptions: ['--top', '--out', '--groups']});
const top = Number(options.top ?? 20), outDir = path.resolve(root, options.out ?? 'data/tmp');
const groupsFile = path.resolve(root, options.groups ?? 'data/tmp/tier1-radicals.json');
if (!fs.existsSync(groupsFile)) throw Error(`缺 ${groupsFile}：先按 Unihan kRSUnicode 生成分组（node scripts/candidate-inspection/tier1-radicals.mjs）`);
// 分组文件里每组的 marks 是 kRSUnicode 的撇号（部首的简化形式：' 中国简化……）→ 该形式的字；汇报时对上，看 Unihan 的「形式」与目录的「写法＋位置」是否一致
const markOf = new Map();
for (const g of read(path.relative(root, groupsFile))) for (const [mark, chars] of Object.entries(g.marks ?? {})) for (const ch of chars ?? []) markOf.set(ch, `${g.r}${mark}`);
const markSummary = g => { if (!markOf.size) return ''; const c = {}; for (const ch of g.chars) { const k = markOf.get(ch) ?? '无值'; c[k] = (c[k] || 0) + 1; } return `  kRSUnicode ${Object.entries(c).map(([k, n]) => `${k}:${n}`).join(' ')}`; };

// 读入按部首号的分组（一级字的部首号）；部首的统一样字、字的余笔数取自入库的 kRSUnicode 切片。定位规则在 radical-forms.mjs。
const kangxi = read(path.relative(root, groupsFile));
const {unifiedOf, restOf, marked} = tablesFromSlice(catalog);
const radicalOf = new Map();
for (const g of kangxi) for (const ch of g.chars) radicalOf.set(ch, g.r);
const forms = new RadicalForms(catalog, {radicalOf, unifiedOf, restOf, marked});

// 按部首号整组定位：只有一种写法的部首号，严格规则认不出的字再按变体规则认（王 对 玉、雨字头、阝），标签取这一种写法；
// 不止一种写法的部首号只按严格规则，认不出的字退回部首的统一样字（并进同名的组）。
const byR = new Map();
for (const [ch, r] of radicalOf) { if (!byR.has(r)) byR.set(r, []); byR.get(r).push(ch); }
const byForm = new Map();
for (const [r, chars] of byR) {
  const {single, label, results} = forms.classify(chars, r);
  for (const ch of chars) {
    const x = results.get(ch);
    const form = single ? label : x.id === null ? labelOf(unifiedOf.get(r) ?? '?') : x.label;
    const key = `${r}:${form}`;
    if (!byForm.has(key)) byForm.set(key, {r, unified: unifiedOf.get(r) ?? '?', form, n: 0, chars: [], positions: {}});
    const g = byForm.get(key);
    g.n++; g.chars.push(ch); g.positions[x.pos] = (g.positions[x.pos] || 0) + 1;
  }
}
const all = [...byForm.values()].sort((a, b) => b.n - a.n || a.r - b.r);
const head = all.slice(0, top);

// 未验收：人工退回／过期／待定，各一行（与 tier1-top20-radicals.outstanding.charList.txt 同口径）。
const status = read('data/auto-status.json').rows || {};
const reviewOf = ch => { try { return JSON.parse(fs.readFileSync(path.join(root, 'data/reviews', ch.codePointAt(0).toString(16) + '.json'), 'utf8')); } catch { return null; } };
const lines = [[], [], []];
for (const g of head) for (const ch of g.chars) {
  const s = status[ch] || {}; if (s.a) continue;
  const review = reviewOf(ch);
  if (review?.decision === 'needs_review') lines[0].push(ch);
  else if (s.s === 'stale') lines[1].push(ch);
  else lines[2].push(ch);
}

fs.mkdirSync(outDir, {recursive: true});
fs.writeFileSync(path.join(outDir, 'tier1-radical-forms.json'), JSON.stringify(all, null, 1));
fs.writeFileSync(path.join(outDir, `tier1-top${top}-radical-forms.charList.txt`), head.map(g => g.chars.join('')).join('\n') + '\n');
fs.writeFileSync(path.join(outDir, `tier1-top${top}-radical-forms.outstanding.charList.txt`), lines.map(l => l.join('')).join('\n') + '\n');

// 汇报：每个部首号下各写法的字数，以及前 N 名的新排位。
const byRadical = new Map();
for (const g of all) { if (!byRadical.has(g.r)) byRadical.set(g.r, []); byRadical.get(g.r).push(g); }
console.log(`一级 ${radicalOf.size} 字，${byRadical.size} 个部首号拆成 ${all.length} 种写法；前 ${top} 名：`);
head.forEach((g, i) => console.log(`  ${String(i + 1).padStart(2)}. ${g.form}（部首号 ${g.r}，${g.unified}）${g.n} 字  ${Object.entries(g.positions).map(([p, n]) => `${p}:${n}`).join(' ')}${markSummary(g)}`));
console.log('\n一个部首号下不止一种写法的：');
for (const [r, gs] of [...byRadical.entries()].sort((a, b) => b[1][0].n - a[1][0].n)) {
  if (gs.length < 2) continue;
  console.log(`  ${unifiedOf.get(r)}（${r}）：${gs.map(g => `${g.form}${g.n}（${Object.entries(g.positions).map(([p, n]) => `${p}:${n}`).join('/')}）${markSummary(g).trim()}`).join('  ')}`);
}
const dropped = kangxi.slice(0, top).map(g => g.r).filter(r => !head.some(g => g.r === r));
console.log(`\n原先前 ${top} 名里掉出的部首号：${dropped.map(r => `${unifiedOf.get(r)}(${r})`).join(' ') || '无'}`);
