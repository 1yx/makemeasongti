// 字节级比对：JS 提取 vs 已缓存的 Python 提取（data/font-inputs/）
// 用法：node scripts/production/verify-python-parity.mjs [--sample 200]
import fs from 'node:fs';
import path from 'node:path';
import {loadFonts, extractGlyph} from '../../app/lib/font-extract.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const fonts = loadFonts(path.join(root, 'vendor/wenjin/ttf'));
const dir = path.join(root, 'data/font-inputs');
const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();

const sampleIdx = process.argv.indexOf('--sample');
const step = sampleIdx > 0 ? Math.ceil(files.length / Number(process.argv[sampleIdx + 1])) : 1;
const targets = files.filter((_, i) => i % step === 0);

let match = 0, diff = 0;
const diffs = [];
for (const f of targets) {
  const py = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const js = extractGlyph(fonts, py.char);
  const fields = ['path', 'contours', 'hash', 'font_file', 'font_sha256', 'char'];
  const bad = fields.filter(k => JSON.stringify(js[k]) !== JSON.stringify(py[k]));
  if (bad.length === 0) match++;
  else {diff++; if (diffs.length < 5) diffs.push({file: f, bad, js: js.path.slice(0, 80), py: py.path.slice(0, 80)});}
}
console.log(JSON.stringify({checked: targets.length, match, diff, diffs}, null, 2));
process.exit(diff ? 1 : 0);
