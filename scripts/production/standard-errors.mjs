// 人工标准的误差分解（OpenSpec folded-stroke-median-sampling 2.2：在已确认切对的轮廓上跨字留出，比较起点、拐点、收笔和整线误差）：
// 对夹具（app/test/fixtures/hand-medians.json）里每一笔，按现行规则量中线，分别量起笔点、收笔点、中段（去掉两端各 15% 弧长）与整线的偏差，
// 按笔名汇总并列出每项最差的几笔。只读。
//   node scripts/production/standard-errors.mjs [--json 报告.json]
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {outlineMedianForStroke, resampleN} from '../../app/lib/bridges/outline-median.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const ctx = createContext(root, path.join(root, 'data'));
const fixtures = JSON.parse(fs.readFileSync(path.join(root, 'app/test/fixtures/hand-medians.json'), 'utf8')).strokes;
const toLine = (p, line) => Math.min(...line.slice(1).map((b, i) => { const a = line[i], ab = [b[0] - a[0], b[1] - a[1]], l2 = ab[0] ** 2 + ab[1] ** 2 || 1; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / l2)); return Math.hypot(p[0] - a[0] - t * ab[0], p[1] - a[1] - t * ab[1]); }));
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
// 夹具里一笔的轮廓：legacy-strokes.json 存了旧轮廓的用旧的（撤回重建后切分变了的那几笔），其次已验收产物，再其次候选
const legacy = JSON.parse(fs.readFileSync(path.join(root, 'app/test/fixtures/legacy-strokes.json'), 'utf8'));
const strokePathOf = (char, k) => { const hit = legacy[`${char}-${k}`]; if (hit) return hit.stroke; const reviewed = path.join(ctx.dir, 'reviewed', `${char}.json`); if (fs.existsSync(reviewed)) return JSON.parse(fs.readFileSync(reviewed, 'utf8')).strokes[k - 1]; return JSON.parse(fs.readFileSync(ctx.files(char, 'auto'), 'utf8')).glyph.strokes[k - 1]; };
const rows = [];
for (const {char, k, feature, points: hand} of fixtures) {
  const d = strokePathOf(char, k), gated = outlineMedianForStroke(d, feature, hand);
  if (!gated.line) { rows.push({char, k, feature, failed: gated.reason}); continue; }
  const line = gated.line, n = 24, pts = resampleN(line, n), whole = Math.max(...pts.map(p => toLine(p, hand)), ...hand.map(p => toLine(p, line)));
  const middle = pts.slice(Math.floor(n * 0.15), Math.ceil(n * 0.85));
  rows.push({char, k, feature, start: dist(line[0], hand[0]), end: dist(line.at(-1), hand.at(-1)), middle: Math.max(...middle.map(p => toLine(p, hand)), ...resampleN(hand, n).slice(Math.floor(n * 0.15), Math.ceil(n * 0.85)).map(p => toLine(p, line))), whole});
}
const names = [...new Set(rows.map(r => r.feature))].sort();
const out = {at: new Date().toISOString(), strokes: rows.length, names: {}, worst: {}};
for (const name of names) {
  const rs = rows.filter(r => r.feature === name && !r.failed), q = (key) => { const v = rs.map(r => r[key]).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length * 0.8)] : null; };
  out.names[name] = {strokes: rs.length, start80: q('start'), middle80: q('middle'), end80: q('end'), whole80: q('whole'), failed: rows.filter(r => r.feature === name && r.failed).length};
}
for (const key of ['start', 'middle', 'end', 'whole']) out.worst[key] = rows.filter(r => !r.failed).sort((a, b) => b[key] - a[key]).slice(0, 8).map(r => `${r.char}${r.k}${r.feature} ${r[key].toFixed(1)}`);
console.log(`夹具 ${rows.length} 笔，${names.length} 个笔名；数字是 80 分位（单位 1024 栅格）`);
for (const name of names) { const s = out.names[name]; console.log(`${name}（${s.strokes} 笔${s.failed ? `，算不出 ${s.failed}` : ''}）：起笔 ${s.start80?.toFixed(1)}　中段 ${s.middle80?.toFixed(1)}　收笔 ${s.end80?.toFixed(1)}　整线 ${s.whole80?.toFixed(1)}`); }
for (const [key, label] of [['start', '起笔'], ['middle', '中段（拐点）'], ['end', '收笔'], ['whole', '整线']]) console.log(`${label}最差：${out.worst[key].join('　')}`);
if (process.argv.includes('--json')) { const f = process.argv[process.argv.indexOf('--json') + 1]; fs.writeFileSync(path.resolve(root, f), JSON.stringify({...out, rows}, null, 1)); console.log('报告', f); }
