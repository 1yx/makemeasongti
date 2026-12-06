// 守卫①关／开对照（OpenSpec keep-native-cuts-and-stroke-direction 2.3）：对字表按默认路径（服务端同款：不带草稿、带自动模板，深度＋语义）
// 在内存里各生成一次，比较逐笔违例分（名形旗标数、先验不符笔数）与守卫记录。只读 data/。
//   node scripts/candidate-inspection/replay-native-cuts.mjs 字串|@字表 [--plain] [--json 文件] [--jobs N]
// --plain 只走首次默认路径（不带深度／语义标记）。修好＝评分下降且被采用；弄坏＝评分上升；其余不变。
import fs from 'node:fs';
import path from 'node:path';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {generate} from '../../app/lib/production-core.mjs';
import {ctx, candidates, read, charlist, autoFile} from './lib.mjs';
import {shapeViolations, priorViolations} from '../../app/lib/bridges/native-cut-repair.mjs';

export async function replayChar(char, {plain = false} = {}) {
  const entry = candidates.entry(char), input = await candidates.inputFor(char), reference = candidates.referenceFor(char);
  const stored = read(autoFile(char));
  const templates = [candidates.previousComponentFor(char, stored?.component_template), ...candidates.automaticComponentsFor(char)].filter(Boolean);
  const flags = plain ? {} : {deep_recovery: true, semantic_recovery: true};
  const run = off => { const previous = process.env.NATIVE_CUT_REPAIR; if (off) process.env.NATIVE_CUT_REPAIR = 'off'; else delete process.env.NATIVE_CUT_REPAIR; try { return generate({...input, ...flags}, entry, ctx.catalog.models, null, null, reference, templates); } finally { if (previous === undefined) delete process.env.NATIVE_CUT_REPAIR; else process.env.NATIVE_CUT_REPAIR = previous; } };
  const score = out => ({shape: shapeViolations(entry.sequence, out.glyph), prior: priorViolations({char, glyph: out.glyph, sequence: entry.sequence, models: ctx.catalog.models, outline: input.path, guide: out.guide})});
  const before = run(true), after = run(false);
  const same = JSON.stringify(before.glyph?.medians) === JSON.stringify(after.glyph?.medians) && JSON.stringify(before.bridges) === JSON.stringify(after.bridges);
  const s1 = score(before), s2 = same ? s1 : score(after);
  const total = s => s.shape + (s.prior ?? 0);
  const outcome = same ? '不变' : !after.native_cut_repair ? '变了但未采用' : total(s2) < total(s1) ? '修好' : total(s2) > total(s1) ? '弄坏' : '采用但评分持平';
  return {char, accepted: !!candidates.accepted(stored), outcome, same, before: {count: before.raw?.length, reasons: before.reasons, method: before.method, ...s1}, after: {count: after.raw?.length, reasons: after.reasons, method: after.method, ...s2}, repair: after.native_cut_repair ? after.native_cut_repair.sites.map(s => ({removed: s.removed, restored: s.restored.length, compensation: s.compensation.length, strokes: s.strokes})) : null, direction: after.direction_repair?.strokes ?? null};
}

if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const jsonAt = argv.indexOf('--json'), jobsAt = argv.indexOf('--jobs');
  const skip = new Set([jsonAt, jobsAt].filter(i => i >= 0).map(i => i + 1));
  const plain = argv.includes('--plain');
  const chars = charlist(argv.filter((a, i) => !a.startsWith('--') && !skip.has(i))).chars;
  const jobs = Math.max(1, Math.min(Number(jobsAt >= 0 ? argv[jobsAt + 1] : 1) || 1, 8));
  if (!chars.length) throw Error('用法：node scripts/candidate-inspection/replay-native-cuts.mjs 字串|@字表 [--plain] [--json 文件] [--jobs N]');
  let results;
  if (jobs === 1) { results = []; for (const c of chars) results.push(await replayChar(c, {plain})); }
  else {
    const queue = [...chars], collected = new Map();
    await Promise.all(Array.from({length: jobs}, () => new Promise((resolve, reject) => {
      const w = new Worker(new URL(import.meta.url), {workerData: {plain}});
      w.on('message', r => { collected.set(r.char, r); const next = queue.shift(); if (next) w.postMessage(next); else { w.terminate(); resolve(); } });
      w.on('error', reject);
      w.postMessage(queue.shift());
    })));
    results = chars.map(c => collected.get(c)).filter(Boolean);
  }
  const tally = {}; for (const r of results) tally[r.outcome] = (tally[r.outcome] || 0) + 1;
  console.log(`\n=== 汇总 ===\n字数 ${results.length}：${Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join('，')}`);
  for (const key of ['修好', '弄坏', '采用但评分持平', '变了但未采用']) console.log(`${key}：${results.filter(r => r.outcome === key).map(r => r.char).join('')}`);
  console.log(`守卫②翻转：${results.filter(r => r.direction?.length).map(r => r.char + '(' + r.direction.join(',') + ')').join(' ')}`);
  if (jsonAt >= 0) { const file = path.resolve(argv[jsonAt + 1]); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(results, null, 1)); console.log(`→ ${file}`); }
} else if (!isMainThread) {
  parentPort.on('message', async char => { try { parentPort.postMessage(await replayChar(char, workerData)); } catch (error) { parentPort.postMessage({char, outcome: '出错', error: error.message}); } });
}
