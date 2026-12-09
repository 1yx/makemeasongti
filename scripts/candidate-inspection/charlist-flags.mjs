// 字表逐笔标记：打印每个字落盘候选的 automatic_review（可疑笔、逐笔规则、加粗中线未覆盖、阻断项）与对应分数。
//   node scripts/candidate-inspection/charlist-flags.mjs 那鳞
//   node scripts/candidate-inspection/charlist-flags.mjs @/tmp/gsc/recheck.txt
import {charlist, read, autoFile} from './lib.mjs';

const {chars, missing} = charlist(process.argv.slice(2));
for (const char of missing) console.log(char, '目录外');
for (const char of chars) {
  const c = read(autoFile(char));
  if (!c) { console.log(char, '没有候选'); continue; }
  const a = c.automatic_review || {};
  const checks = (a.stroke_checks || []).map(s => `${s.stroke}${s.rule}${s.detail ? '(' + String(s.detail).slice(0, 40) + ')' : ''}`).join(';');
  console.log(char, 'status', c.status, '| suspect', JSON.stringify(a.suspect_strokes || []), '| uncovered', a.uncovered, '| 区域鼓包', (a.stroke_checks||[]).filter(c=>c.rule==='区域鼓包').length,
    '| blocking', JSON.stringify(a.blocking || []), '| checks', checks, '| scores', (c.scores || []).map(s => (s == null ? '-' : Math.round(s))).join(','));
}
