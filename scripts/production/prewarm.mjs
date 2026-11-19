// 批量预热 data/font-inputs：每套 TTF 只加载一次，按 prepare.mjs 相同的
// 字体优先级顺序提取（排序后第一个覆盖该字的字体胜出）。可重跑；已有缓存
// 保留，除非 --force。
// 用法：node scripts/production/prewarm.mjs [--force]
import fs from 'node:fs';
import path from 'node:path';
import {loadFonts, extractGlyph} from '../../app/lib/font-extract.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const force = process.argv.includes('--force');
const catalog = JSON.parse(fs.readFileSync(`${ROOT}/data/catalog.json`, 'utf8'));
const chars = Object.keys(catalog.characters);
const fonts = loadFonts(`${ROOT}/vendor/wenjin/ttf`);
let extracted = 0;
const covered = new Set();
for (const {name} of fonts) console.log(`loaded ${name}`);
for (const font of fonts) {
  const pending = chars.filter(c => !covered.has(c) && font.cmap.has(c.codePointAt(0))
    && (force || !fs.existsSync(`${ROOT}/data/font-inputs/${c.codePointAt(0).toString(16)}.json`)));
  for (const char of pending) {
    const data = extractGlyph([font], char); // 单字体提取（该字必在此字体中）
    const cache = `${ROOT}/data/font-inputs/${char.codePointAt(0).toString(16)}.json`;
    fs.mkdirSync(path.dirname(cache), {recursive: true});
    const tmp = `${cache}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, cache);
    covered.add(char);
    extracted++;
  }
  console.log(`${font.name}: cumulative extracted ${extracted}`);
}
const remaining = chars.filter(c => !fs.existsSync(`${ROOT}/data/font-inputs/${c.codePointAt(0).toString(16)}.json`));
console.log(JSON.stringify({catalog: chars.length, extracted_now: extracted,
  missing_after: remaining.length, missing_sample: remaining.slice(0, 10)}));
