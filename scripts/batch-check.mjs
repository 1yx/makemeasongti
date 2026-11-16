// 批量状态检查：多字一行摘要（状态/笔数/桥数/手动匹配）。
// 用法：node scripts/batch-check.mjs 干 于 土 口 囚 国
//       node scripts/batch-check.mjs --enclosure   （全部包围结构字）
//       node scripts/batch-check.mjs --grid        （全部竖×横交叉字）
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json'), 'utf8'));
const {generate} = await import(path.join(root, 'app/lib/production-core.mjs'));

const flags = process.argv.filter(a => a.startsWith('--'));
const chars = process.argv.slice(2).filter(a => !a.startsWith('--'));

let targets = chars;
if (flags.includes('--enclosure')) {
  targets = Object.entries(catalog.characters)
    .filter(([, e]) => e.tier && e.sequence.length >= 3
      && e.sequence[0][0] === '竖' && e.sequence[1][0] === '横折'
      && e.sequence[e.sequence.length - 1][0] === '横')
    .map(([ch]) => ch);
} else if (flags.includes('--grid')) {
  targets = Object.entries(catalog.characters)
    .filter(([, e]) => e.tier
      && e.sequence.some(([f]) => f.startsWith('竖'))
      && e.sequence.some(([f]) => f === '横'))
    .map(([ch]) => ch);
}

if (!targets.length) {
  console.log('用法: node scripts/batch-check.mjs <字...> [--enclosure|--grid]');
  process.exit(1);
}

const key = b => b.map(p => p.join(',')).sort().join('|');
const results = [];
for (const ch of targets) {
  const code = ch.codePointAt(0).toString(16);
  const entry = catalog.characters[ch];
  if (!entry) continue;
  const inputFile = path.join(root, 'data/font-inputs', code + '.json');
  if (!fs.existsSync(inputFile)) continue;
  const input = JSON.parse(fs.readFileSync(inputFile, 'utf8'));
  const refFile = path.join(root, 'vendor/makemeahanzi-medians', ch + '.json');
  const ref = fs.existsSync(refFile)
    ? {...JSON.parse(fs.readFileSync(refFile, 'utf8')), sha256: 'batch'} : null;
  try {
    const c = generate(input, entry, catalog.models, null, null, ref);
    const draftFile = path.join(root, 'data/bridges', `wenjin-${code}.json`);
    let match = '';
    if (fs.existsSync(draftFile)) {
      const manual = JSON.parse(fs.readFileSync(draftFile, 'utf8'));
      const autoKeys = new Set(c.bridges.map(key));
      const m = manual.bridges.filter(b => autoKeys.has(key(b))).length;
      match = ` 匹配:${m}/${manual.bridges.length}`;
    }
    results.push({
      ch, ok: c.glyph.strokes.length === entry.count && !c.reasons.length,
      line: `${ch}: ${c.status} ${c.method} ${c.glyph.strokes.length}/${entry.count}笔 bridges:${c.bridges.length}${match} ${c.reasons.join(',')||'✓'}`,
    });
  } catch (e) {
    results.push({ch, ok: false, line: `${ch}: ERROR ${e.message}`});
  }
}

const pass = results.filter(r => r.ok).length;
console.log(`${pass}/${results.length} 通过：`);
for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.line}`);
if (pass < results.length) process.exitCode = 1;
