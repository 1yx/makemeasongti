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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const {options} = parseArgs(process.argv.slice(2), {valueOptions: ['--top', '--out', '--groups']});
const top = Number(options.top ?? 20), outDir = path.resolve(root, options.out ?? 'data/tmp');
const groupsFile = path.resolve(root, options.groups ?? 'data/tmp/tier1-radicals.json');
if (!fs.existsSync(groupsFile)) throw Error(`缺 ${groupsFile}：先按 Unihan kRSUnicode 生成分组（node scripts/candidate-inspection/tier1-radicals.mjs）`);
// 分组文件里每组的 marks 是 kRSUnicode 的撇号（部首的简化形式：' 中国简化……）→ 该形式的字；汇报时对上，看 Unihan 的「形式」与目录的「写法＋位置」是否一致
const markOf = new Map();
for (const g of read(path.relative(root, groupsFile))) for (const [mark, chars] of Object.entries(g.marks ?? {})) for (const ch of chars ?? []) markOf.set(ch, `${g.r}${mark}`);
const markSummary = g => { if (!markOf.size) return ''; const c = {}; for (const ch of g.chars) { const k = markOf.get(ch) ?? '无值'; c[k] = (c[k] || 0) + 1; } return `  kRSUnicode ${Object.entries(c).map(([k, n]) => `${k}:${n}`).join(' ')}`; };

// 位置变体的部首号（康熙）；不是字表里的字，只能手写。U+E09E 是竹头、U+E0C6 是左足旁（目录里的私用区部件）。
const VARIANTS = {'氵': 85, '扌': 64, '忄': 61, '钅': 167, '纟': 120, '讠': 149, '灬': 86, '亻': 9, '艹': 140, '辶': 162, '\uE09E': 118, '\uE0C6': 157,
  '犭': 94, '饣': 184, '衤': 145, '礻': 113, '罒': 122, '冫': 15, '刂': 18, '攵': 66, '宀': 40, '亠': 8, '匚': 22, '匸': 23, '冂': 13, '囗': 31,
  '凵': 17, '厂': 27, '夂': 34, '夊': 35, '疒': 104, '卩': 26, '厶': 28, '廴': 54, '廾': 55, '彡': 58, '彐': 57, '隹': 172, '殳': 79, '見': 147, '糹': 120, '訁': 149, '釒': 167, '烏': 195, '魚': 195, '馬': 187, '車': 159, '門': 169, '頁': 181, '風': 182, '飛': 183, '食': 184, '香': 185, '首': 185};

// 读入按部首号的分组：每个字的部首号 r、部首的统一样字 unified。
const kangxi = read(path.relative(root, groupsFile));
const radicalOf = new Map(), unifiedOf = new Map();
for (const g of kangxi) {
  unifiedOf.set(g.r, g.unified ?? g.block);
  for (const ch of g.chars) radicalOf.set(ch, g.r);
}
const unifiedChars = new Set([...unifiedOf.values()]);

// 某部件 id 是不是部首号 r 的写法：位置变体查表；字表里的字按它自己的部首号；阝 按位置分阜（163，左）／邑（170，右）；
// 肉部（130）的字在目录里写成 月，按写法归 月。
function isRadicalForm(id, r, operator, index) {
  if (id === '阝') return r === (operator === '⿰' && index === 1 ? 170 : 163);
  if (VARIANTS[id] !== undefined) return VARIANTS[id] === r;
  if (r === 130 && (id === '月' || id === '\uE0D2')) return true;
  const unified = unifiedOf.get(r);
  return id === unified || (SIMPLE[unified] === id && radicalOf.get(id) === r);
}

// 在字的部件树里找部首 r 的写法：本字是部首字 → self；否则在所有层里找「本身就是部首写法」的部件，取最浅的一层，
// 同层按左／上优先。部件字（叩 里的 口、林 里的 木）不算写法，往下再找。找不到时退回部首的统一样字。
function locate(ch, r) {
  if (unifiedChars.has(ch) && radicalOf.get(ch) === r) return {form: ch, pos: 'self', depth: 0};
  const found = [];
  const walk = (glyph, depth) => {
    const ops = glyph?.operandList || [];
    for (const [i, o] of ops.entries()) {
      if (isRadicalForm(o, r, glyph.operator, i)) found.push({form: o, pos: `${glyph.operator}${i}`, depth, order: i});
      walk(catalog.models[o]?.glyph, depth + 1);
    }
  };
  walk(catalog.models[ch]?.glyph, 1);
  if (!found.length) return {form: labelOf(unifiedOf.get(r) ?? '?'), pos: 'fallback', depth: -1};
  found.sort((a, b) => a.depth - b.depth || a.order - b.order);
  const best = found[0];
  return {form: labelOf(best.form), pos: best.depth === 1 ? best.pos : 'nested', depth: best.depth};
}

// 显示用的写法：目录里私用区的竹头、左足旁换成通行的部首变体字；康熙统一样字换成简体通行写法。
const SIMPLE = {車: '车', 貝: '贝', 門: '门', 馬: '马', 魚: '鱼', 鳥: '鸟', 見: '见', 風: '风', 飛: '飞', 長: '长', 頁: '页', 韋: '韦', 麥: '麦', 黃: '黄', 齒: '齿', 龍: '龙', 龜: '龟', 烏: '乌', 齊: '齐', 鹵: '卤', 糹: '纟', 訁: '讠', 釒: '钅', 門: '门'};
const LABELS = {'\uE09E': '⺮', '\uE0C6': '⻊', '\uE0C8': '车', '\uE09A': '钅', '\uE43E': '钅', '\uE43D': '人', '\uE0E3': '人',
  '車': '车', '貝': '贝', '門': '门', '馬': '马', '魚': '鱼', '鳥': '鸟', '見': '见', '風': '风', '飛': '飞', '長': '长', '頁': '页', '韋': '韦',
  '麥': '麦', '黃': '黄', '齒': '齿', '龍': '龙', '龜': '龟', '烏': '乌', '齊': '齐', '鹵': '卤', '糹': '纟', '訁': '讠', '釒': '钅'};
const labelOf = id => LABELS[id] ?? id;
VARIANTS['\uE0D2'] = 130; LABELS['\uE0D2'] = '月';
VARIANTS['\uE0C8'] = 159; VARIANTS['\uE09A'] = 167; VARIANTS['\uE43E'] = 167; VARIANTS['\uE43D'] = 9; VARIANTS['\uE0E3'] = 9;

const byForm = new Map();
for (const [ch, r] of radicalOf) {
  const {form, pos} = locate(ch, r);
  const key = `${r}:${form}`;
  if (!byForm.has(key)) byForm.set(key, {r, unified: unifiedOf.get(r) ?? '?', form, n: 0, chars: [], positions: {}});
  const g = byForm.get(key);
  g.n++; g.chars.push(ch); g.positions[pos] = (g.positions[pos] || 0) + 1;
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
