// 交叉四臂审计：按引导线找出两笔相交处，沿两笔各自主轴放四臂探测点，按笔号核对——交叉中心为两笔共有，各臂只归自己那一笔。
//   node scripts/candidate-inspection/crossing-audit.mjs 字 [字…] [--cand 候选.json] [--source skeleton|reference] [--skipped]
// 默认读 data/auto 的落盘候选；引导线默认用候选自带的骨架引导（--source reference 改用 makemeahanzi 参考中线按包围盒缩放）。
// 只读。探测点落到墨外的交叉不可判（引导线与宋体笔画位置常有几十单位偏差），--skipped 一并列出。
import path from 'node:path';
import fs from 'node:fs';
import {ctx, candidates, read, autoFile, parseArgs} from './lib.mjs';
import {fit, bounds} from '../../app/lib/bridges/shared.mjs';
import {crossingAudits} from '../../app/lib/bridges/crossing-audit.mjs';

const {chars, options} = parseArgs(process.argv.slice(2), {valueOptions: ['--cand', '--source'], flagOptions: ['--skipped']});
if (!chars.length) throw Error('用法：node scripts/candidate-inspection/crossing-audit.mjs 字 [字…] [--cand 候选.json] [--source skeleton|reference] [--skipped]');
for (const char of chars) {
  const candidate = options.cand ? JSON.parse(fs.readFileSync(path.resolve(options.cand), 'utf8')) : read(autoFile(char));
  if (!candidate?.glyph?.strokes?.length || !candidate?.glyph?.medians?.length) { console.log(`${char}：没有候选`); continue; }
  let guides = candidate.guide;
  if (options.source === 'reference') {
    const reference = (await candidates.referenceFor(char))?.medians;
    if (reference?.length === candidate.glyph.medians.length) guides = reference.map(m => fit(m, bounds(reference.flat()), bounds(candidate.glyph.medians.flat())));
  }
  const n = candidate.glyph.strokes.length;
  if (!Array.isArray(guides) || guides.length !== n) { console.log(`${char}：没有可用的引导线`); continue; }
  const audits = crossingAudits(guides, candidate.glyph.strokes, {includeSkipped: !!options.skipped});
  console.log(`\n== ${char} rev ${String(candidate.revision || '').slice(0, 8)} ${candidate.method} ${candidate.raw?.length}/${candidate.expected_count} ${(candidate.reasons ?? []).join('|') || '-'} 交叉 ${audits.filter(a => !a.skipped).length} 处，不合格 ${audits.filter(a => !a.skipped && !a.ok).length}${options.skipped ? `，不可判 ${audits.filter(a => a.skipped).length}` : ''}`);
  for (const a of audits) {
    if (a.skipped && !options.skipped) continue;
    const arms = a.strokes.map(s => `${s + 1}:${a.owners.arms[s].map(o => o.map(x => x + 1).join('') || '-').join('/')}`).join(' ');
    console.log(`  ${a.strokes.map(s => s + 1).join('×')} 中心 ${a.owners.center.map(s => s + 1).join('、') || '-'} 臂 ${arms} ${a.skipped ? '（不可判）' : a.ok ? '✓' : '✗ ' + a.problems.join('；')}`);
  }
}
