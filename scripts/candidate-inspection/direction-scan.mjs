// 方向语义扫描（OpenSpec keep-native-cuts-and-stroke-direction 4.2）：对落盘候选的最终中线跑 directionContradictions，统计命中的字与笔。
//   node scripts/candidate-inspection/direction-scan.mjs [字串|@字表] [--accepted] [--backlog] [--json 文件] [--verbose]
// 缺省字表为全部已验收字；--backlog 为未验收的积压候选。只读 data/。
import fs from 'node:fs';
import path from 'node:path';
import {ctx, candidates, charlist} from './lib.mjs';
import {directionContradictions} from '../../app/lib/bridges/stroke-shape.mjs';

const argv = process.argv.slice(2);
const jsonAt = argv.indexOf('--json');
const tokens = argv.filter((a, i) => !a.startsWith('--') && i !== jsonAt + 1);
let chars = tokens.length ? charlist(tokens).chars : [];
if (argv.includes('--accepted') || (!chars.length && !argv.includes('--backlog'))) chars = fs.readdirSync(path.join(ctx.dir, 'reviewed')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).filter(c => ctx.catalog.characters[c]).sort();
const rows = [], tally = {chars: 0, withCandidate: 0};
const scan = char => {
  const stored = candidates.stored(char);
  if (!stored?.glyph?.medians?.length || !stored.sequence) return;
  tally.withCandidate++;
  const hits = directionContradictions(stored.sequence, stored.glyph.medians).filter(h => h.stroke <= stored.glyph.medians.length);
  if (hits.length) { rows.push({char, accepted: !!candidates.accepted(stored), method: stored.method, hits: hits.map(h => ({stroke: h.stroke, feature: h.feature, detail: h.detail}))}); tally.chars++; }
};
for (const char of chars) scan(char);
if (argv.includes('--backlog')) {
  for (const file of fs.readdirSync(path.join(ctx.dir, 'auto'))) {
    if (!file.endsWith('.json')) continue;
    const char = String.fromCodePoint(parseInt(file.slice(0, -5), 16));
    if (!ctx.catalog.characters[char] || chars.includes(char)) continue;
    const stored = candidates.stored(char);
    if (stored && !candidates.accepted(stored)) scan(char);
  }
}
const accepted = rows.filter(r => r.accepted), backlog = rows.filter(r => !r.accepted);
const byDetail = {};
for (const r of rows) for (const h of r.hits) byDetail[h.detail] = (byDetail[h.detail] || 0) + 1;
console.log(`扫描 ${tally.withCandidate} 字：命中 ${rows.length}（已验收 ${accepted.length}，积压 ${backlog.length}）`);
console.log('按说明：' + Object.entries(byDetail).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join('  '));
if (argv.includes('--verbose')) for (const r of rows) console.log(`  ${r.char} ${r.accepted ? 'acc' : 'backlog'} ${r.method} ${r.hits.map(h => h.stroke + h.detail).join('、')}`);
else { console.log('已验收命中：' + accepted.map(r => r.char).join('')); console.log('积压命中（前 200）：' + backlog.slice(0, 200).map(r => r.char).join('')); }
if (jsonAt >= 0) { const file = path.resolve(argv[jsonAt + 1]); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify({tally, rows}, null, 1)); console.log(`→ ${file}`); }
