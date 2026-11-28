// 字表状态：逐字回读 /api/character，打印 字／status／review／accepted／rev／reasons。输入是字串或 @文件（见 lib.mjs charlist）。
//   node scripts/candidate-inspection/charlist-status.mjs 那鳞
//   node scripts/candidate-inspection/charlist-status.mjs @/tmp/gsc-tier1-recheck-charlist.txt
import {charlist, API} from './lib.mjs';

const {chars, missing} = charlist(process.argv.slice(2));
for (const char of missing) console.log(`${char}\t目录外\t-`);
for (const char of chars) {
  try {
    const r = await fetch(`${API}/api/character?char=${encodeURIComponent(char)}`);
    const j = await r.json(), c = j.candidate || {};
    console.log([char, j.status, j.review, j.accepted ? 'acc' : '-', c.revision ? c.revision.slice(0, 8) : '-', (c.reasons || []).join('|') || '-', j.reason || ''].join('\t'));
  } catch (e) { console.log(`${char}\tERR\t${String(e.message).slice(0, 60)}`); }
}
