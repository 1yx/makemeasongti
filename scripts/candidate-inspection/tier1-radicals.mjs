// 一级字的部首分组（按康熙部首号）：读 Unihan 的 kRSUnicode，把一级 3,500 字（data/catalog.json 里 tier 为 1 的字，按字表顺序）按 kRSUnicode
// 第一个值的部首号分组，部首号按字数降序，写成 data/tmp/tier1-radicals.json——tier1-radical-forms.mjs 在它上面再按部件写法分。
// kRSUnicode 的值是「部首号［撇号］.余笔数」：撇号标部首的简化形式（' 中国简化，如 纟 对 糸；'' 非中国简化；''' 第二种非中国简化），
// 一个字可归多个部首时以空格列出多个值。分组只按第一个值的部首号（与从前一致），撇号按字记进每组的 marks，不并进部首号也不丢。
//   node scripts/candidate-inspection/tier1-radicals.mjs                       读切片，写分组
//   node scripts/candidate-inspection/tier1-radicals.mjs --check                与现成的分组比对（不看 marks），不同则退出码 1
//   node scripts/candidate-inspection/tier1-radicals.mjs --unihan Unihan_IRGSources.txt   不读切片，读整份 Unihan 文件
//   node scripts/candidate-inspection/tier1-radicals.mjs --slice Unihan_IRGSources.txt [--zip Unihan.zip] [--source 地址]
//                                                                              重做切片：目录里每个有 kRSUnicode 的字，原行照抄
// 切片是 Unihan 18.0.0 的子集，随仓库入库（scripts/candidate-inspection/inputs/），来源、哈希与许可见 PROVENANCE.md。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const SLICE = 'scripts/candidate-inspection/inputs/unihan-18.0.0-kRSUnicode.txt';
export const OUTPUT = 'data/tmp/tier1-radicals.json';
export const SOURCE = 'https://www.unicode.org/Public/18.0.0/ucd/Unihan.zip';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (name, d) => args.includes(name) ? args[args.indexOf(name) + 1] : d;
if (args.includes('--help')) { console.error('用法见文件头注释'); process.exit(2); }
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// 读 Unihan 格式的文件：返回 {header: 文件头的注释行, values: Map(码点 → kRSUnicode 的值), lines: Map(码点 → 原行)}。
function readUnihan(file) {
  const rows = fs.readFileSync(file, 'utf8').split('\n');
  const header = [], values = new Map(), lines = new Map();
  let inHeader = true;
  for (const line of rows) {
    if (inHeader && line.startsWith('#')) { header.push(line); continue; }
    inHeader = false;
    const m = /^U\+([0-9A-F]+)\tkRSUnicode\t(.+)$/.exec(line);
    if (m) { values.set(parseInt(m[1], 16), m[2]); lines.set(parseInt(m[1], 16), line); }
  }
  return {header, values, lines};
}

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json'), 'utf8')).characters;
const codePoints = [...new Set(Object.keys(catalog).map(c => c.codePointAt(0)))].sort((a, b) => a - b);

if (args.includes('--slice')) {
  // 重做切片：保留 Unihan 文件头的版权与条款声明，加上来源与哈希；数据行只收目录里的字，按码点升序，原行照抄
  const source = path.resolve(root, opt('--slice'));
  const {header, lines} = readUnihan(source);
  const version = (header.find(l => /Unicode Version/i.test(l)) ?? '').replace(/^#\s*/, '');
  const picked = codePoints.filter(cp => lines.has(cp)).map(cp => lines.get(cp));
  const zip = opt('--zip', null);
  const out = [
    ...header,
    '#',
    '# ---- 以下为本仓库加的说明（makemeasongti）----',
    `# 切片：目录（data/catalog.json）里每个有 kRSUnicode 的字，共 ${picked.length} 条，原行照抄、按码点升序；${version || '版本未见'}`,
    `# 来源：${opt('--source', SOURCE)} 里的 Unihan_IRGSources.txt`,
    `# Unihan_IRGSources.txt SHA-256：${sha256(source)}`,
    ...(zip ? [`# Unihan.zip SHA-256：${sha256(path.resolve(root, zip))}`] : []),
    '# 许可：Unicode License（https://www.unicode.org/terms_of_use.html）；保留上面的版权与条款声明。来源与许可见 PROVENANCE.md',
    `# 生成：node scripts/candidate-inspection/tier1-radicals.mjs --slice <Unihan_IRGSources.txt> --zip <Unihan.zip>`,
    ...picked,
    '',
  ].join('\n');
  const target = path.resolve(root, SLICE);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.writeFileSync(target, out);
  console.log(`切片已写入 ${SLICE}：${picked.length} 条，${version || '版本未见'}，SHA-256 ${sha256(target)}`);
  console.log(`目录里没有 kRSUnicode 的字：${codePoints.filter(cp => !lines.has(cp)).map(cp => String.fromCodePoint(cp)).join('') || '无'}`);
  process.exit(0);
}

const input = opt('--unihan', SLICE);
const {values} = readUnihan(path.resolve(root, input));
// 一级字的顺序：字表（vendor/gsc/gsc_tier_1.txt，「级内序号 字」）→ 笔顺表 TSV（vendor/tsv）→ 码点
const tier1 = codePoints.filter(cp => catalog[String.fromCodePoint(cp)]?.tier === 1);
const gscList = path.join(root, 'vendor/gsc/gsc_tier_1.txt');
let order;
if (fs.existsSync(gscList)) {
  order = fs.readFileSync(gscList, 'utf8').split('\n').map(l => l.trim().split(/\s+/).pop()).filter(Boolean).map(c => c.codePointAt(0));
} else {
  const tsvFile = path.join(root, 'vendor/tsv/汉字笔顺表_通用规范汉字8105.tsv');
  order = [];
  if (fs.existsSync(tsvFile)) {
    const cols = fs.readFileSync(tsvFile, 'utf8').replace(/^\ufeff/, '').split('\n').filter(l => l.trim()).map(l => l.split('\t'));
    const header = cols.shift(), iChar = header.indexOf('汉字'), iTier = header.findIndex(k => k.startsWith('级别'));
    for (const row of cols) if (row[iTier] === '1') order.push(row[iChar].codePointAt(0));
  }
  if (!order.length) order = tier1;
}
const missing = tier1.filter(cp => !order.includes(cp));
order = [...order.filter(cp => tier1.includes(cp)), ...missing];
const noValue = tier1.filter(cp => !values.has(cp)).map(String.fromCodePoint);

// 分组：部首号 → {r, unified, block, n, chars, marks}；marks 是「撇号 → 该形式的字（连写）」
const groups = new Map();
const first = /^(\d+)('{0,3})\./;
for (const cp of order) {
  const value = values.get(cp);
  if (!value) continue;
  const m = first.exec(value.split(' ')[0]);
  if (!m) throw Error(`kRSUnicode 值不认识：U+${cp.toString(16).toUpperCase()} ${value}`);
  const r = Number(m[1]), mark = m[2], ch = String.fromCodePoint(cp);
  if (!groups.has(r)) groups.set(r, {r, unified: String.fromCodePoint(0x2F00 + r - 1).normalize('NFKC'), block: String.fromCodePoint(0x2F00 + r - 1), n: 0, chars: [], marks: {}});
  const g = groups.get(r);
  g.n++; g.chars.push(ch); g.marks[mark] = (g.marks[mark] ?? '') + ch;
}
const all = [...groups.values()].sort((a, b) => b.n - a.n || a.r - b.r);
// 一个部首号下不止一种撇号形式的（或整组都带撇号）——这些是 kRSUnicode 自己就能分到「部首的简化形式」这一层的
const marked = all.filter(g => Object.keys(g.marks).length > 1 || !('' in g.marks));

const out = path.resolve(root, opt('--out', OUTPUT));
const text = JSON.stringify(all, null, 1) + '\n';
if (args.includes('--check')) {
  if (!fs.existsSync(out)) { console.error(`缺 ${out}`); process.exit(1); }
  const existing = JSON.parse(fs.readFileSync(out, 'utf8')).map(({marks, ...g}) => g);
  const strip = list => JSON.stringify(list);
  const same = strip(existing) === strip(all.map(({marks, ...g}) => g));
  console.log(same ? `一致：${all.length} 个部首号、${all.reduce((t, g) => t + g.n, 0)} 字（${input}）` : '不一致：分组与现成的 tier1-radicals.json 不同（Unihan 版本、目录或字表变了？）');
  process.exit(same ? 0 : 1);
}
fs.mkdirSync(path.dirname(out), {recursive: true});
fs.writeFileSync(out, text);
console.log(`${path.relative(root, out)}：一级 ${all.reduce((t, g) => t + g.n, 0)} 字、${all.length} 个部首号（${input}）；没有 kRSUnicode 的一级字 ${noValue.length ? noValue.join('') : '无'}；字表顺序取自 ${fs.existsSync(gscList) ? 'vendor/gsc/gsc_tier_1.txt' : '其他来源'}`);
console.log(`部首号下不止一种撇号形式的：${marked.map(g => `${g.unified}(${g.r})：${Object.entries(g.marks).map(([k, v]) => `${g.r}${k} ${[...v].length}`).join('、')}`).join('；') || '无'}`);
