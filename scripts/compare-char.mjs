// 手动 vs 自动中线对比：逐笔显示两版 medians 起终点和差异。
// 用法：node scripts/compare-char.mjs 才
//       node scripts/compare-char.mjs 干 于 土   （多字）
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json'), 'utf8'));
const {generate} = await import(path.join(root, 'app/lib/production-core.mjs'));

const chars = process.argv.slice(2).filter(a => !a.startsWith('--'));
if (!chars.length) { console.log('用法: node scripts/compare-char.mjs <字> [字...]'); process.exit(1); }

for (const ch of chars) {
  const code = ch.codePointAt(0).toString(16);
  const entry = catalog.characters[ch];
  if (!entry) { console.log(`${ch}: 不在目录中`); continue; }
  const input = JSON.parse(fs.readFileSync(path.join(root, 'data/font-inputs', code + '.json'), 'utf8'));
  const refFile = path.join(root, 'vendor/makemeahanzi-medians', ch + '.json');
  const ref = fs.existsSync(refFile)
    ? {...JSON.parse(fs.readFileSync(refFile, 'utf8')), sha256: 'compare'} : null;
  const draftFile = path.join(root, 'data/bridges', `wenjin-${code}.json`);
  const draft = fs.existsSync(draftFile)
    ? JSON.parse(fs.readFileSync(draftFile, 'utf8')) : null;

  const auto = generate(input, entry, catalog.models, null, null, ref);
  console.log(`\n=== ${ch} ===`);
  console.log(`[自动] ${auto.status} ${auto.method} ${auto.glyph.strokes.length}/${auto.expected_count}笔 bridges:${auto.bridges.length} reasons:${auto.reasons.join(',')||'无'}`);

  if (draft) {
    const manual = generate(input, entry, catalog.models, draft, null, ref);
    console.log(`[手动] ${manual.status} ${manual.method} ${manual.glyph.strokes.length}/${manual.expected_count}笔 bridges:${manual.bridges.length}`);
    console.log(`\n中线对比（自动 vs 手动）：`);
    for (let i = 0; i < entry.count; i++) {
      const feat = entry.sequence[i]?.[0] || '?';
      const am = auto.glyph.medians[i];
      const mm = manual.glyph.medians[i];
      if (am && mm) {
        const aStart = `(${am[0].map(Math.round)})`, aEnd = `(${am.at(-1).map(Math.round)})`;
        const mStart = `(${mm[0].map(Math.round)})`, mEnd = `(${mm.at(-1).map(Math.round)})`;
        const same = aStart === mStart && aEnd === mEnd;
        console.log(`  笔${i+1} ${feat}: ${same ? '✓ 一致' : `${aStart}→${aEnd} vs ${mStart}→${mEnd}`}`);
      } else {
        console.log(`  笔${i+1} ${feat}: ${am ? '仅自动' : mm ? '仅手动' : '均未生成'}`);
      }
    }
    // 桥差异
    const key = b => b.map(p => p.join(',')).sort().join('|');
    const autoKeys = new Set(auto.bridges.map(key));
    const manualKeys = new Set(draft.bridges.map(key));
    const onlyAuto = auto.bridges.filter(b => !manualKeys.has(key(b)));
    const onlyManual = draft.bridges.filter(b => !autoKeys.has(key(b)));
    if (onlyAuto.length) {
      console.log(`\n仅自动桥 (${onlyAuto.length}):`);
      onlyAuto.forEach((b, i) => console.log(`  [${b[0].map(x=>x.toFixed(0))}]→[${b[1].map(x=>x.toFixed(0))}]`));
    }
    if (onlyManual.length) {
      console.log(`\n仅手动桥 (${onlyManual.length}):`);
      onlyManual.forEach((b, i) => console.log(`  [${b[0].map(x=>x.toFixed(0))}]→[${b[1].map(x=>x.toFixed(0))}]`));
    }
  } else {
    console.log(`\n无手动草稿`);
    auto.glyph.medians.forEach((m, i) => {
      if (m) console.log(`  笔${i+1}: (${m[0].map(Math.round)})→(${m.at(-1).map(Math.round)})`);
    });
  }
}
