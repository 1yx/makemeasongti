// 查看单字的生成状态：骨架序列、候选状态、桥、中线、方向、几何。
// 用法：node scripts/inspect-char.mjs 四
//       node scripts/inspect-char.mjs 四 干 于   （多字）
//       node scripts/inspect-char.mjs --compare 四  （对比手动草稿）
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json'), 'utf8'));
const {generate, skeleton} = await import(path.join(root, 'app/lib/production-core.mjs'));

const compare = process.argv.includes('--compare');
const chars = process.argv.slice(2).filter(a => !a.startsWith('--'));

if (!chars.length) {
  console.log('用法: node scripts/inspect-char.mjs <字> [--compare]');
  process.exit(1);
}

for (const ch of chars) {
  const code = ch.codePointAt(0).toString(16);
  const entry = catalog.characters[ch];
  if (!entry) { console.log(`${ch}: 不在目录中`); continue; }
  const inputFile = path.join(root, 'data/font-inputs', code + '.json');
  if (!fs.existsSync(inputFile)) { console.log(`${ch}: 无轮廓缓存（先运行 prewarm.mjs）`); continue; }
  const input = JSON.parse(fs.readFileSync(inputFile, 'utf8'));

  console.log(`\n=== ${ch} (U+${ch.codePointAt(0).toString(16).toUpperCase()}) ===`);
  console.log(`序列: ${entry.sequence.map(s => s[0]).join(',')}  (${entry.count} 笔)`);

  // 参考
  const refFile = path.join(root, 'vendor/makemeahanzi-medians', ch + '.json');
  const ref = fs.existsSync(refFile)
    ? {...JSON.parse(fs.readFileSync(refFile, 'utf8')), sha256: 'inspect'} : null;
  console.log(`参考: ${ref ? ref.medians.length + ' 笔' : '无'}`);

  // 纯自动生成（不用草稿）
  const auto = generate({...input, deep_recovery:true}, entry, catalog.models, null, null, ref);
  console.log(`\n[自动]`);
  console.log(`  状态: ${auto.status}  方法: ${auto.method}`);
  console.log(`  笔数: ${auto.glyph.strokes.length}/${auto.expected_count}`);
  console.log(`  原因: ${auto.reasons.join(', ') || '无'}`);
  console.log(`  桥 (${auto.bridges.length}):`);
  for (const [i, b] of auto.bridges.entries()) {
    const [x1, y1] = b[0], [x2, y2] = b[1];
    const o = Math.abs(x2 - x1) > Math.abs(y2 - y1) ? '横' : '竖';
    console.log(`    桥${i + 1}: [${x1.toFixed(1)},${y1.toFixed(1)}]→[${x2.toFixed(1)},${y2.toFixed(1)}] ${o} len=${Math.hypot(x2 - x1, y2 - y1).toFixed(0)}`);
  }
  console.log(`  中线:`);
  for (const [i, m] of auto.glyph.medians.entries()) {
    if (m) {
      const feat = entry.sequence[i]?.[0] || '?';
      console.log(`    笔${i + 1} ${feat}: (${m[0].map(Math.round)})→(${m.at(-1).map(Math.round)})  ${m.length}点`);
    } else console.log(`    笔${i + 1}: 未生成`);
  }

  // 手动草稿对比
  const draftFile = path.join(root, 'data/bridges', `wenjin-${code}.json`);
  if (fs.existsSync(draftFile)) {
    const draft = JSON.parse(fs.readFileSync(draftFile, 'utf8'));
    const manual = generate(input, entry, catalog.models, draft, null, ref);
    console.log(`\n[手动草稿]`);
    console.log(`  状态: ${manual.status}  方法: ${manual.method}`);
    console.log(`  桥: ${manual.bridges.length}`);
    if (compare) {
      const key = b => b.map(p => p.join(',')).sort().join('|');
      const autoKeys = new Set(auto.bridges.map(key));
      const matched = draft.bridges.filter(b => autoKeys.has(key(b))).length;
      console.log(`  自动匹配: ${matched}/${draft.bridges.length}`);
      for (const [i, b] of draft.bridges.entries()) {
        const inAuto = autoKeys.has(key(b));
        if (!inAuto) console.log(`    仅手动 桥${i + 1}: [${b[0].map(x=>x.toFixed(1))}]→[${b[1].map(x=>x.toFixed(1))}]`);
      }
      const manualKeys = new Set(draft.bridges.map(key));
      for (const [i, b] of auto.bridges.entries()) {
        if (!manualKeys.has(key(b))) console.log(`    仅自动 桥${i + 1}: [${b[0].map(x=>x.toFixed(1))}]→[${b[1].map(x=>x.toFixed(1))}]`);
      }
    }
  } else console.log(`\n[手动草稿] 无`);

  // 骨架
  try {
    const atoms = skeleton(ch, catalog.models);
    console.log(`\n[骨架] ${atoms.length} 笔: ${atoms.map(a => a.feature).join(',')}`);
  } catch (e) { console.log(`\n[骨架] 失败: ${e.message}`); }

  // 几何
  if (auto.geometry) {
    const g = auto.geometry;
    console.log(`\n[几何] 缺失=${g.missing_px} 溢出=${g.overflow_px} 空=${g.empty_strokes.length} 碎片=${g.fragmented_strokes.length} 越界=${g.strokes.filter(s=>s.median_points_outside>0).length}`);
  } else console.log(`\n[几何] 未检查`);
}
