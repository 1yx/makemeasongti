// 约定回放（生成侧）：对违反约定的积压候选按服务端默认路径在内存里重新生成（模板照常传入），比较修前修后的约定命中。
// 只读 data/（inputFor 只在原生轮廓缓存缺失时才写）。字表可以是字串或 @文件。
//   node scripts/convention-validation/replay-backlog.mjs 字串|@字表 [--shard i/n] [--out 文件]；不带字表时回放 data/tmp/convention-hits.json 里的全部字
import fs from 'node:fs';
import path from 'node:path';
import {generate} from '../../app/lib/production-core.mjs';
import {ctx, candidates, read, autoFile, charlist} from '../candidate-inspection/lib.mjs';
import {conventionChecks} from '../../app/lib/conventions.mjs';
import {cornerRepairPairs} from '../../app/lib/bridges/corner-convention-repair.mjs';

const argv = process.argv.slice(2);
const option = (name, fallback) => { const i = argv.indexOf(name); return i < 0 ? fallback : argv[i + 1]; };
const tokens = argv.filter((a, i) => !a.startsWith('--') && !['--shard', '--out'].includes(argv[i - 1]));
const chars = tokens.length ? charlist(tokens).chars : [];
const [shard, count] = (option('--shard', '0/1')).split('/').map(Number);
const hits = read('data/tmp/convention-hits.json') || [];
const list = chars.length ? chars : hits.map(([char]) => char);
const outFile = path.resolve(option('--out', `data/tmp/convention-replay-${shard}.jsonl`));
fs.writeFileSync(outFile, '');
const check = (char, out) => out?.glyph ? conventionChecks({char, glyph: out.glyph, sequence: candidates.entry(char).sequence, catalog: ctx.catalog}).hits : [{rule: 'no-glyph', confidence: 'high'}];
let done = 0;
list.forEach((char, i) => {
  if (i % count !== shard) return;
  const entry = candidates.entry(char), stored = read(autoFile(char));
  Promise.all([candidates.inputFor(char)]).then(async ([input]) => {
    const reference = candidates.referenceFor(char);
    const templates = [candidates.previousComponentFor(char, stored?.component_template) ?? candidates.leftRenFor(char), ...candidates.automaticComponentsFor(char)].filter(Boolean);
    const before = stored?.glyph ? check(char, stored) : [];
    const out = generate(input, entry, ctx.catalog.models, null, null, reference, templates);
    const after = check(char, out);
    // 修后仍违反角部约定的，记下该角有没有现成的端点对可补（没有就得构造端点）。
    const pairsLeft = after.filter(h => h.confidence === 'high').length ? cornerRepairPairs(input, entry, ctx.catalog.models, out, after.filter(h => h.confidence === 'high')).length : 0;
    const highAfter = after.filter(h => h.confidence === 'high' && !/右下角/.test(h.rule));
    fs.appendFileSync(outFile, JSON.stringify({char, tier: entry.tier, before: before.map(h => h.rule), after: after.map(h => h.rule), fallback: out.convention_fallback ?? null, repair: out.convention_repair ?? null, pairsLeft, highAfter: highAfter.length,
      method: out.method, template: out.component_template ? `${out.component_template.char}→${out.component_template.component}@${out.component_template.slot}` : null,
      count: `${out.raw?.length}/${entry.count}`, reasons: out.reasons}) + '\n');
    if (++done % 20 === 0) console.error(`shard ${shard}: ${done}`);
  }).catch(error => fs.appendFileSync(outFile, JSON.stringify({char, error: error.message.slice(0, 80)}) + '\n'));
});
