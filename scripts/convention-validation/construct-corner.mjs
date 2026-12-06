// 角部构造端点实验（只读 data/，结果写 data/tmp）：对约定回放里「角部没有现成端点对」的字，在口的内角端点上方、外框顶边上构造一个端点
// （页面「新增端点」同一函数 applyExtraEndpoints），把内角端点与它连成桥，按草稿路径重切并照常对应，看约定是否满足、笔数是否正确。
//   node scripts/convention-validation/construct-corner.mjs [@字表] [--shard i/n] [--out 文件]
import fs from 'node:fs';
import path from 'node:path';
import {generate} from '../../app/lib/production-core.mjs';
import {ctx, candidates, read, autoFile, charlist} from '../candidate-inspection/lib.mjs';
import {conventionChecks, conventionGroups} from '../../app/lib/conventions.mjs';
import {applyExtraEndpoints, endpointsFor} from '../../app/lib/bridge-core.mjs';
import {pathToSegments} from '../technical-validation/raster-node.mjs';

const argv = process.argv.slice(2);
const option = (name, fallback) => { const i = argv.indexOf(name); return i < 0 ? fallback : argv[i + 1]; };
const tokens = argv.filter((a, i) => !a.startsWith('--') && !['--shard', '--out'].includes(argv[i - 1]));
const [shard, count] = (option('--shard', '0/1')).split('/').map(Number);
const hits = read('data/tmp/convention-hits.json') || [];
const chars = (tokens.length ? charlist(tokens).chars : hits.map(([char]) => char)).filter((_, i) => i % count === shard);
const outFile = path.resolve(option('--out', `data/tmp/construct-corner-${shard}.jsonl`));
fs.writeFileSync(outFile, '');
const boxOf = paths => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of paths) for (const [x0, y0, x1, y1] of pathToSegments(p)) { b[0] = Math.min(b[0], x0, x1); b[1] = Math.min(b[1], y0, y1); b[2] = Math.max(b[2], x0, x1); b[3] = Math.max(b[3], y0, y1); } return b; };
const high = hits2 => hits2.filter(h => h.confidence === 'high');

for (const char of chars) {
  const entry = candidates.entry(char), stored = read(autoFile(char));
  const input = await candidates.inputFor(char), reference = candidates.referenceFor(char);
  const templates = [candidates.previousComponentFor(char, stored?.component_template) ?? candidates.leftRenFor(char), ...candidates.automaticComponentsFor(char)].filter(Boolean);
  const base = generate(input, entry, ctx.catalog.models, null, null, reference, templates);
  const before = high(conventionChecks({char, glyph: base.glyph, sequence: entry.sequence, catalog: ctx.catalog}).hits).filter(h => /竖不到顶/.test(h.rule));
  const row = {char, tier: entry.tier, before: before.map(h => h.rule)};
  if (!before.length || base.raw?.length !== entry.count) { fs.appendFileSync(outFile, JSON.stringify({...row, skipped: !before.length ? 'no-top-violation' : 'count'}) + '\n'); continue; }
  // 每个命中：找该部件洞的左上角端点，在它正上方的外框顶边构造端点，连桥。
  const groups = conventionGroups(char, entry.sequence, ctx.catalog);
  const {endpoints} = endpointsFor({...input, cap_precision: 'native', cut_style: 'straight'});
  const native = endpointsFor({...input, cap_precision: 'native', cut_style: 'straight'}).bridges;
  let bridges = [...base.bridges], extra = [], notes = [];
  for (const hit of before) {
    const group = groups.find(g => g.name === hit.component && g.strokes.includes(hit.stroke - 1));
    if (!group) { notes.push(hit.rule + ':无部件组'); continue; }
    const box = boxOf(group.strokes.map(i => base.glyph.strokes[i])), width = box[2] - box[0];
    // 内角端点：部件左上区域内最低的凹角端点（洞的左上角在衬线豁口之下）
    const near = endpoints.filter(e => e.corner && e.point[0] >= box[0] - 12 && e.point[0] <= box[0] + width * 0.3 && e.point[1] <= box[3] + 12 && e.point[1] >= box[3] - 95).sort((a, b) => a.point[1] - b.point[1]);
    if (!near.length) { notes.push(hit.rule + ':左上无凹角端点'); continue; }
    const inner = near[0].point, target = [inner[0], box[3]];
    // 顶边上是否已有端点（有就直接用，不构造）
    const existing = endpoints.find(e => Math.abs(e.point[0] - target[0]) < 8 && Math.abs(e.point[1] - target[1]) < 8);
    const bridge = existing ? [inner, existing.point] : [inner, target];
    if (!existing) extra.push(target);
    bridges.push(bridge);
    notes.push(`${hit.rule}:内角 ${inner.map(Math.round).join(',')}→${existing ? '现有端点' : '构造'} ${target.map(Math.round).join(',')}`);
  }
  let trial = null;
  try {
    const input2 = extra.length ? applyExtraEndpoints(input, extra) : input;
    trial = generate(input2, entry, ctx.catalog.models, {hash: input.hash, bridges, preserve_bridges: []}, null, reference, null);
  } catch (error) { notes.push('重切失败 ' + error.message.slice(0, 50)); }
  const after = trial?.glyph ? high(conventionChecks({char, glyph: trial.glyph, sequence: entry.sequence, catalog: ctx.catalog}).hits) : [];
  const ok = trial && trial.status !== 'failed' && trial.raw?.length === entry.count && !after.length && !trial.reasons.some(r => ['stroke_count_mismatch', 'extraction_error', 'median_failed', 'crossing_misassigned'].includes(r));
  fs.appendFileSync(outFile, JSON.stringify({...row, after: after.map(h => h.rule), count: `${trial?.raw?.length}/${entry.count}`, reasons: trial?.reasons ?? null, ok: !!ok, constructed: extra.length, notes}) + '\n');
}
console.log(`shard ${shard}/${count}: ${chars.length} 字 → ${path.relative(ctx.root, outFile)}`);
