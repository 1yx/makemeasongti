import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {generate} from '../../app/lib/production-core.mjs';
import {transferGlyphs} from './measure-transfer.mjs';

try {
  const [char, ...extra] = process.argv.slice(2);
  if (!char || !/^\p{Unified_Ideograph}$/u.test(char) || extra.length) {
    throw Error('用法：node scripts/production/check-generated.mjs 要验证的字');
  }

  const root = fileURLToPath(new URL('../../', import.meta.url));
  const dir = path.join(root, 'data');
  const ctx = createContext(root, dir);
  const candidates = createCandidates(ctx, {});
  const entry = candidates.entry(char);
  const final = ctx.read(path.join(dir, 'reviewed', char + '.json'));
  if (!final) throw Error(`「${char}」没有已保存的最终产物`);
  if (final.char !== char || final.strokes?.length !== entry.count ||
      final.medians?.length !== entry.count || !final.medians.every(m => Array.isArray(m) && m.length >= 2)) {
    throw Error(`「${char}」的最终产物字、笔数或中线无效`);
  }

  const input = await candidates.inputFor(char);
  const saved=candidates.stored(char);
  const templates=[candidates.previousComponentFor(char,saved?.component_template)??candidates.leftRenFor(char),
    ...candidates.automaticComponentsFor(char)].filter(Boolean);
  const candidate = generate(input, entry, ctx.catalog.models, null, candidates.confirmedBi(), candidates.referenceFor(char), templates);
  const [glyph]=candidate.component_templates?.length?await transferGlyphs([candidate]):[candidate.glyph];
  const equalPoints = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const problems = [];
  if (glyph.strokes.length !== final.strokes.length || glyph.medians.length !== final.medians.length) {
    problems.push(`笔数不同，自动轮廓／中线 ${glyph.strokes.length}／${glyph.medians.length}，最终 ${entry.count} 笔`);
  }
  for (let i = 0; i < Math.min(glyph.strokes.length, final.strokes.length); i++) {
    if (glyph.strokes[i] !== final.strokes[i]) {
      const other = final.strokes.indexOf(glyph.strokes[i]);
      problems.push(other >= 0 ? `自动第 ${i + 1} 笔轮廓对应最终第 ${other + 1} 笔，笔顺不同` : `第 ${i + 1} 笔轮廓不同`);
    }
    const median = glyph.medians[i];
    if (!equalPoints(median, final.medians[i])) {
      const reversed = median && equalPoints([...median].reverse(), final.medians[i]);
      problems.push(`第 ${i + 1} 笔${reversed ? '中线方向相反' : '有序中线不同'}`);
    }
  }
  if (problems.length) throw Error(`「${char}」与最终产物不一致\n${problems.join('\n')}`);
  console.log(`「${char}」${entry.count} 笔的轮廓、笔顺与有序中线均与最终产物一致`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
