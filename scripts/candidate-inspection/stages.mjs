// 单字的切分阶段对照：原生桥切分 → 生产同路径 generate（默认／deep／deep+semantic）→ 桥搜索单独重放。
//   node scripts/candidate-inspection/stages.mjs 字 [字…] [--bridges] [--deep] [--semantic] [--no-templates]
// 全部在内存中完成，不写候选。
import path from 'node:path';
import {generate} from '../../app/lib/production-core.mjs';
import {extract, endpointsFor} from '../../app/lib/bridge-core.mjs';
import {recoverBridge} from '../../app/lib/bridges/recovery.mjs';
import {ctx, candidates, read, parseArgs} from './lib.mjs';

const {chars, options} = parseArgs(process.argv.slice(2), {flagOptions: ['--bridges', '--deep', '--semantic', '--no-templates']});
if (!chars.length) throw Error('用法：node scripts/candidate-inspection/stages.mjs 字 [字…] [--bridges] [--deep] [--semantic] [--no-templates]');
const fmt = b => b.map(p => p.map(v => +v.toFixed(1)).join(',')).join('→');
for (const char of chars) {
  const entry = candidates.entry(char);
  const input = await candidates.inputFor(char);
  const reference = candidates.referenceFor(char);
  const stored = read(`data/auto/${char.codePointAt(0).toString(16)}.json`);
  console.log(`\n=== ${char} ${entry.count} 笔 | 落盘 rev ${stored?.revision.slice(0, 12)} method ${stored?.method} 桥 ${stored?.bridges.length} templates ${JSON.stringify(stored?.component_templates?.map(t => t.char + '→' + t.component + '@' + t.slot))}`);
  if (options.bridges) stored?.bridges.forEach((b, i) => console.log(`   落盘桥${i + 1} ${fmt(b)}`));
  const native = endpointsFor({...input, cut_style: 'straight'}).bridges;
  const base = extract({...input, cut_style: 'straight'}, native);
  console.log(`原生桥 ${native.length} → 区域 ${base.raw.length}/${entry.count}，log ${base.log.map(l => l.cls).join(',') || '无'}`);
  if (options.bridges) native.forEach((b, i) => console.log(`   原生桥${i + 1} ${fmt(b)}`));
  const templates = options['no-templates'] ? [] : [candidates.previousComponentFor(char, stored?.component_template), ...candidates.automaticComponentsFor(char)].filter(Boolean);
  const named = templates.filter(t => t.char), defaults = templates.length - named.length;
  console.log(`模板 ${templates.length}: ${named.map(t => `${t.char}→${t.component}@${t.slot}`).join(" ")}${defaults ? ` + 亻默认模板×${defaults}` : ""}`);
  const modes = options.deep || options.semantic ? [options.deep && !options.semantic ? ['deep', {deep_recovery: true}] : null, options.semantic ? ['deep+semantic', {deep_recovery: true, semantic_recovery: true}] : null].filter(Boolean) : [['默认', {}]];
  for (const [label, flags] of modes) {
    const out = generate({...input, ...flags}, entry, ctx.catalog.models, null, null, reference, templates);
    console.log(`-- generate(${label}): method ${out.method} 桥 ${out.bridges.length} 区域 ${out.raw.length} 状态 ${out.status} reasons ${out.reasons.join('|') || '-'}`);
    if (options.bridges) out.bridges.forEach((b, i) => console.log(`   桥${i + 1} ${fmt(b)}`));
    console.log(`   order ${JSON.stringify(out.order)} reversed ${JSON.stringify(out.reversed)} 交叉 ${JSON.stringify(out.automatic_review?.crossing ?? null)} 判定 ${out.automatic_review?.verdict}`);
    out.glyph.medians.forEach((m, i) => console.log(`   笔${i + 1} ${entry.sequence[i][0]} 区${out.order[i]} 中线 ${m ? m[0].map(Math.round) + '→' + m.at(-1).map(Math.round) + ` (${m.length})` : '无'}`));
  }
  const search = recoverBridge({...input, deep_recovery: true}, native, reference, entry.count, base.preserve_bridges, null);
  console.log(`-- 桥搜索(reference) resolved=${search?.resolved} attempts=${search?.attempts ?? '-'} 桥 ${search?.bridges?.length ?? '-'} ${search?.reason ?? ''}`);
}
