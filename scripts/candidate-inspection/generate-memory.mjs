// 在内存中用生产同路径 generate 重跑字，与落盘候选比较桥集，输出候选 JSON 供 render.mjs／geometry.mjs 使用。
//   node scripts/candidate-inspection/generate-memory.mjs 字 [字…] [--deep-only] [--no-templates] [--out 目录]
import fs from 'node:fs';
import path from 'node:path';
import {generate} from '../../app/lib/production-core.mjs';
import {ctx, candidates, read, parseArgs, API} from './lib.mjs';

const {chars, options} = parseArgs(process.argv.slice(2), {flagOptions: ['--deep-only', '--no-templates'], valueOptions: ['--out']});
if (!chars.length) throw Error('用法：node scripts/candidate-inspection/generate-memory.mjs 字 [字…] [--deep-only] [--no-templates] [--out 目录]');
const outDir = path.resolve(options.out ?? '/tmp/candidate-inspection');
fs.mkdirSync(outDir, {recursive: true});
for (const char of chars) {
  const entry = candidates.entry(char);
  const input = await candidates.inputFor(char);
  const reference = candidates.referenceFor(char);
  const stored = read(`data/auto/${char.codePointAt(0).toString(16)}.json`);
  const templates = options['no-templates'] ? [] : [candidates.previousComponentFor(char, stored?.component_template), ...candidates.automaticComponentsFor(char)].filter(Boolean);
  const flags = {deep_recovery: true, ...(options['deep-only'] ? {} : {semantic_recovery: true})};
  const out = generate({...input, ...flags}, entry, ctx.catalog.models, null, null, reference, templates);
  const changed = stored && JSON.stringify(out.bridges) !== JSON.stringify(stored.bridges);
  const data = await fetch(`${API}/api/character?char=${encodeURIComponent(char)}`).then(r => r.json());
  const bars = entry.sequence.map(([f], i) => f.startsWith('横') ? `${i + 1}${f} ${out.glyph.medians[i][0].map(Math.round)}→${out.glyph.medians[i].at(-1).map(Math.round)}` : null).filter(Boolean).join(' | ');
  console.log(`${char} 桥 ${stored?.bridges.length ?? '-'}→${out.bridges.length} ${changed ? '⟳改' : ''} method ${out.method} raw ${out.raw.length}/${entry.count} reasons ${out.reasons.join('|') || '-'} template ${out.component_template ? out.component_template.char + '→' + out.component_template.component : '无'} | ${bars}`);
  const file = path.join(outDir, `${char}-fix.json`);
  fs.writeFileSync(file, JSON.stringify(out));
  console.log(`   → ${file}（落盘 acc=${!!data.accepted} status=${data.status}）`);
}
