// 按笔名列抽审清单（OpenSpec folded-stroke-median-sampling，任务 1.3；只读）：读走势索引 <数据目录>/stroke-trends/index.json 与 <数据目录>/hand-medians/，
// 把一个笔名下的走势类（按签名自动聚的类，不看合并组）列出，每类的样例按字的码点序，标出状态（保存／看过／看过但走势变了／没看）与画板链接；
// 没有任何记录的类排前面（最少的在前），从那里开始逐类看过。抽审的样例只取人工确认过的字的笔（验收记录的决定是 reviewed_pass 或 automatic_pass）：
// 类里只列人工确认过的字的笔（算笔数、当样例）；一条都没有、又没有保存或看过记录的类整个不列，只在汇总里计数（等字确认）。索引按旧规则生成时提示先重建。
//   node scripts/production/sampling-list.mjs 横撇                每类前 3 个样例
//   node scripts/production/sampling-list.mjs 横撇 --all           每类的全部笔
//   node scripts/production/sampling-list.mjs 横撇 --samples 1 --base http://localhost:5174 --json 清单.json
// 选项：--data <数据目录>（缺省 <仓库根>/data）；--samples <n>（缺省 3）；--all；--base <地址>（画板链接的前缀，缺省只给 #/ 后的部分）；--json <文件>
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {INDEX_SCHEMA, BUILD_COMMAND, trendRulesHash, readJson, byCodePoint} from '../../app/lib/stroke-trends-index.mjs';
import {readHandRecords, readPassingChars, withCoverage, sampleOrder, UNSEEN} from '../../app/lib/stroke-trends-coverage.mjs';

const DEFAULT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OPTIONS = ['--root', '--data', '--samples', '--base', '--json'];
const args = process.argv.slice(2);
const opt = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 && args[i + 1] !== undefined && !args[i + 1].startsWith('--') ? args[i + 1] : fallback; };
const positional = args.filter((a, i) => !a.startsWith('--') && !OPTIONS.includes(args[i - 1]));
const name = positional[0];
const root = path.resolve(opt('--root', DEFAULT_ROOT)), dataDir = path.resolve(opt('--data', path.join(root, 'data')));
const base = opt('--base', '');
const sampleCount = args.includes('--all') ? Infinity : Math.max(1, Number(opt('--samples', '3')) || 3);
const jsonFile = opt('--json', null);

if (!name || positional.length > 1) { console.error('用法：node scripts/production/sampling-list.mjs <笔名> [--all] [--samples n] [--data 目录] [--base 地址] [--json 文件]'); process.exit(2); }

const index = readJson(path.join(dataDir, 'stroke-trends', 'index.json'));
if (!index) { console.error(`还没有走势索引（${dataDir}/stroke-trends/index.json）。先运行：${BUILD_COMMAND}`); process.exit(1); }
if (index.schema !== INDEX_SCHEMA) { console.error(`索引格式是 ${index.schema}，当前要 ${INDEX_SCHEMA}`); process.exit(1); }
const warnings = [];
const rules = trendRulesHash(root);
if (index.rules !== rules) warnings.push(`索引按旧规则 ${index.rules} 生成，当前规则 ${rules}；清单里的类与签名是旧规则的，重建后再用：${BUILD_COMMAND}`);
const data = index.names?.[name];
if (!data) { console.error(`没有「${name}」这个笔名。索引里的笔名：${Object.keys(index.names ?? {}).sort(byCodePoint).join(' ')}`); process.exit(1); }

const order = (a, b) => byCodePoint(a.char, b.char) || a.stroke - b.stroke;
const classes = Object.entries(data.sigs ?? {}).map(([sig, list]) => ({key: sig, sig, entries: list.map(([char, stroke]) => ({char, stroke, sig})).sort(order)}));
const passing = readPassingChars(dataDir);
const cov = withCoverage(classes, readHandRecords(dataDir), {passing});
// 没记录的类在前，有记录的在后，各自按笔数从小到大；同样少时按签名的字符串顺序（每次打开相同）
const bySize = (a, b) => a.entries.length - b.entries.length || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
const hidden = cov.classes.filter(c => !c.entries.some(e => e.open) && !c.saved.length && !c.looked.length && !c.stale.length);
const hiddenKeys = new Set(hidden.map(c => c.key));
const listed = [...cov.classes.filter(c => !hiddenKeys.has(c.key) && !c.covered).sort(bySize), ...cov.classes.filter(c => !hiddenKeys.has(c.key) && c.covered).sort(bySize)];
const sampleable = cov.classes.reduce((s, c) => s + c.entries.filter(e => e.open).length, 0);
const failed = (data.failed ?? []).map(([char, stroke, reason]) => ({char, stroke, reason})).sort(order);
const lab = e => `${base}#/median-lab?char=${encodeURIComponent(e.char)}&stroke=${e.stroke}`;
// 一个类里先列字通过了的笔（按码点序），字没有人工确认的排在后面
const shown = c => c.entries.filter(e => e.open).sort(sampleOrder);

if (jsonFile) fs.writeFileSync(jsonFile, JSON.stringify({name, rules: index.rules, currentRules: rules, warnings, total: data.total ?? 0, failed, next: cov.next, classCount: cov.classCount,
  sampleable, hidden: {classes: hidden.length, strokes: hidden.reduce((s, c) => s + c.entries.length, 0)},
  coveredCount: cov.coveredCount, savedCount: cov.savedCount, lookedCount: cov.lookedCount, allCovered: cov.allCovered, pendingCount: cov.pendingCount, blockedCount: cov.blockedCount,
  classes: listed.map(c => ({sig: c.sig, count: c.entries.filter(e => e.open).length, covered: c.covered, pending: c.pending, saved: c.saved, looked: c.looked, stale: c.stale, blocked: c.blocked,
    samples: shown(c).slice(0, sampleCount).map(e => ({char: e.char, stroke: e.stroke, status: e.status}))}))}));

for (const w of warnings) console.error(`注意：${w}`);
console.log(`${name}：人工确认过的字里 ${sampleable} 笔，${listed.length} 类；有记录 ${listed.filter(c => c.covered).length} 类（保存 ${cov.savedCount}、看过 ${cov.lookedCount}），没记录 ${listed.filter(c => !c.covered).length} 类${listed.some(c => c.pending) ? `，其中 ${listed.filter(c => c.pending).length} 类等字确认` : ''}；另有 ${hidden.length} 类、${hidden.reduce((s, c) => s + c.entries.length, 0)} 笔的字没有人工确认，不列${failed.length ? `；算不出新中线 ${failed.length} 笔` : ''}`);
console.log(cov.next ? `下一个没看过的样例：${cov.next.char}${cov.next.stroke}  ${lab(cov.next)}` : cov.pendingCount ? `能抽的类都有记录了，还有 ${cov.pendingCount} 类等字确认` : '这个笔名的每个类都有记录了');
listed.forEach((c, i) => {
  const record = [c.saved.length ? `保存 ${c.saved.join(' ')}` : '', c.looked.length ? `看过 ${c.looked.join(' ')}` : '', c.stale.length ? `走势变了 ${c.stale.join(' ')}` : ''].filter(Boolean).join('、');
  console.log(`\n${String(i + 1).padStart(3)}. 「${c.sig}」 ${c.entries.filter(e => e.open).length} 笔${c.blocked.length ? `（另有 ${c.blocked.length} 笔的字没有人工确认，不列）` : ''}   ${c.entries.every(e => !e.open) ? `等字确认：${record}` : c.covered ? `记录：${record}` : '没记录'}`);
  const samples = shown(c).slice(0, sampleCount);
  const firstUnseen = samples.findIndex(e => e.status === UNSEEN);
  samples.forEach((e, j) => console.log(`       ${e.char}${e.stroke} ${e.status}${j === firstUnseen ? `  ${lab(e)}` : ''}`));
  if (c.entries.length > samples.length) console.log(`       …还有 ${c.entries.length - samples.length} 笔（--all 列出全部）`);
});
if (failed.length) {
  console.log(`\n算不出新中线（${failed.length} 笔，最先看）`);
  for (const f of failed.slice(0, sampleCount)) console.log(`     ${f.char}${f.stroke} ${f.reason}  ${base}#/median-lab?char=${encodeURIComponent(f.char)}&stroke=${f.stroke}`);
  if (failed.length > sampleCount) console.log(`     …还有 ${failed.length - sampleCount} 笔`);
}
