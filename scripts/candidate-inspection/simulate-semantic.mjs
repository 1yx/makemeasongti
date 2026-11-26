// 对未验收字在内存里模拟「默认启用语义恢复」：比较落盘阻断原因与 deep+semantic 生成结果，统计解除／仍阻断／候选变化。
//   node scripts/candidate-inspection/simulate-semantic.mjs chars.txt
import {generate} from '../../app/lib/production-core.mjs';
import {ctx, candidates, read, readChars, API} from './lib.mjs';

const file = process.argv.slice(2).find(a => !a.startsWith('--'));
if (!file) throw Error('用法：node scripts/candidate-inspection/simulate-semantic.mjs chars.txt');
const chars = readChars(file);
const targets = [];
for (const char of chars) {
  const data = await fetch(`${API}/api/character?char=${encodeURIComponent(char)}`).then(r => r.json());
  if (!data.accepted && data.status !== 'candidate_outdated') targets.push({char, blockers: (data.candidate?.reasons ?? []).filter(r => !['uncertain_stroke_correspondence', 'stroke_playback_review', 'candidate_outdated'].includes(r))});
}
const result = {fixed: [], still: [], changed: []};
const t0 = Date.now();
for (const {char, blockers} of targets) {
  const entry = candidates.entry(char);
  const input = await candidates.inputFor(char);
  const reference = candidates.referenceFor(char);
  const stored = read(`data/auto/${char.codePointAt(0).toString(16)}.json`);
  const templates = [candidates.previousComponentFor(char, stored?.component_template), ...candidates.automaticComponentsFor(char)].filter(Boolean);
  const out = generate({...input, deep_recovery: true, semantic_recovery: true}, entry, ctx.catalog.models, null, null, reference, templates);
  const still = out.reasons.filter(r => !['uncertain_stroke_correspondence', 'stroke_playback_review'].includes(r));
  if (still.length) result.still.push(`${char}:${still.join('/')}`);
  else if (blockers.length) result.fixed.push(`${char}(${blockers.join('/')})`);
  if (JSON.stringify(out.bridges) !== JSON.stringify(stored?.bridges)) result.changed.push(char);
}
console.log(`未验收 ${targets.length} 字，若默认启用 semantic_recovery（内存模拟，${((Date.now() - t0) / 1000).toFixed(0)}s）：`);
console.log('解除阻断：', result.fixed.length, result.fixed.join(' '));
console.log('仍阻断：', result.still.length, result.still.join(' '));
console.log('候选有变化：', result.changed.length, result.changed.join(''));
