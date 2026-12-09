import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {generate} from '../../app/lib/production-core.mjs';
import {bridgeKey} from '../../app/lib/bridges/shared.mjs';
import {transferGlyphs} from './measure-transfer.mjs';
import {medianDifference,strictMedianCompare,readReview,outlineMediansOn} from '../../app/lib/median-compare.mjs';

try {
  const [char, ...extra] = process.argv.slice(2);
  const checkBridges = extra.includes('--bridges');
  const retry = extra.includes('--retry');
  const invalidFlags = extra.some(flag => !['--bridges', '--retry'].includes(flag)) || new Set(extra).size !== extra.length;
  if (!char || !/^\p{Unified_Ideograph}$/u.test(char) || invalidFlags) {
    throw Error('用法：node scripts/production/check-generated.mjs 要验证的字 [--bridges] [--retry]');
  }

  const root = fileURLToPath(new URL('../../', import.meta.url));
  const dir = path.join(root, 'data');
  const ctx = createContext(root, dir);
  const candidates = createCandidates(ctx, {});
  const entry = candidates.entry(char);
  const final = ctx.read(path.join(dir, 'reviewed', char + '.json'));
  // 中线只有生成端与产物是同一套规则时才逐点比（见 app/lib/median-compare.mjs）：开关开启而产物是老算法的，只验同向与在本笔内。
  const strictMedians=strictMedianCompare(readReview(dir,char));
  if (!final) throw Error(`「${char}」没有已保存的最终产物`);
  if (final.char !== char || final.strokes?.length !== entry.count ||
      final.medians?.length !== entry.count || !final.medians.every(m => Array.isArray(m) && m.length >= 2)) {
    throw Error(`「${char}」的最终产物字、笔数或中线无效`);
  }

  const input = await candidates.inputFor(char);
  const saved=candidates.stored(char);
  const templates=[candidates.previousComponentFor(char,saved?.component_template)??candidates.leftRenFor(char),
    ...candidates.automaticComponentsFor(char)].filter(Boolean);
  const generationInput = retry || saved?.deep_recovery ? {
    ...input,
    deep_recovery: true,
    semantic_recovery: retry || saved?.semantic_recovery,
    raster_verify_tails: saved?.raster_verify_tails,
  } : input;
  const candidate = generate(generationInput, entry, ctx.catalog.models, null, candidates.confirmedBi(), candidates.referenceFor(char), templates);
  let glyph=candidate.glyph;
  if(candidate.component_templates?.length || saved?.repair && JSON.stringify(glyph)!==JSON.stringify(final)){
    [glyph]=await transferGlyphs([candidate]);
  }
  const equalPoints = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const problems = [];
  if(checkBridges){
    const draft=ctx.read(path.join(dir,'bridges','wenjin-'+char.codePointAt(0).toString(16)+'.json'));
    if(!draft)throw Error('缺少人工桥草稿');
    const keys=cuts=>cuts.map(bridgeKey).sort();
    if(JSON.stringify(keys(draft.bridges))!==JSON.stringify(keys(candidate.bridges)))problems.push('自动桥与人工桥不同');
  }
  if (glyph.strokes.length !== final.strokes.length || glyph.medians.length !== final.medians.length) {
    problems.push(`笔数不同，自动轮廓／中线 ${glyph.strokes.length}／${glyph.medians.length}，最终 ${entry.count} 笔`);
  }
  for (let i = 0; i < Math.min(glyph.strokes.length, final.strokes.length); i++) {
    if (glyph.strokes[i] !== final.strokes[i]) {
      const other = final.strokes.indexOf(glyph.strokes[i]);
      problems.push(other >= 0 ? `自动第 ${i + 1} 笔轮廓对应最终第 ${other + 1} 笔，笔顺不同` : `第 ${i + 1} 笔轮廓不同`);
    }
    const problem=medianDifference(glyph.medians[i],final.medians[i],glyph.strokes[i],{strict:strictMedians,exact:true});
    if(problem)problems.push(`第 ${i+1} 笔${problem}${strictMedians?'':'（产物中线是'+(outlineMediansOn()?'老算法':'新规则')+'，只验同向与在本笔内）'}`);
  }
  if (problems.length) throw Error(`「${char}」与最终产物不一致\n${problems.join('\n')}`);
  const details = [retry && '退回重跑', checkBridges && `${candidate.bridges.length} 条桥一致`].filter(Boolean);
  console.log(`「${char}」${entry.count} 笔的轮廓、笔顺与有序中线均与最终产物一致${strictMedians?'':'（产物中线是'+(outlineMediansOn()?'老算法':'新规则')+'，中线只验同向与在本笔内）'}${details.length ? '（'+details.join('，')+'）' : ''}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
