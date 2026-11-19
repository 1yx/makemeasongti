// 字节级比对：JS 提取 vs 独立 fontTools 基准指纹（不读轮廓缓存）
// 用法：node scripts/production/verify-python-parity.mjs [--sample 200]
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {parseArgs} from 'node:util';
import {loadFonts, extractGlyph} from '../../app/lib/font-extract.mjs';

const {values} = parseArgs({options: {sample: {type: 'string'}}});
const sample = values.sample === undefined ? undefined : Number(values.sample);
if (sample !== undefined && (!Number.isSafeInteger(sample) || sample < 1)) throw Error('--sample 须为正整数');
const root = fileURLToPath(new URL('../../', import.meta.url));
const all = Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json'))).characters);
if (!all.length) throw Error('字库目录没有待核验的字');
const count = Math.min(sample ?? all.length, all.length);
const targets = Array.from({length: count}, (_, i) => all[Math.floor(i * all.length / count)]);
const fonts = loadFonts(path.join(root, 'vendor/wenjin/ttf'));
const baseline = JSON.parse(fs.readFileSync(new URL('fonttools-baseline.json', import.meta.url)));
const fields = ['path', 'contours', 'hash', 'font_file', 'font_sha256'];
const diffs = [];
for (const char of targets) {
  const glyph = extractGlyph(fonts, char);
  const hash = createHash('sha256').update(JSON.stringify(fields.map(key => glyph[key]))).digest('hex');
  if (hash !== baseline[char]) diffs.push({char, expected: baseline[char] ?? null, actual: hash});
}
const diff = diffs.length, match = targets.length - diff;
console.log(JSON.stringify({checked: targets.length, match, diff, diffs: diffs.slice(0, 5)}, null, 2));
process.exit(diff ? 1 : 0);
