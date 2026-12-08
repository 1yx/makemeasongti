// 部件模板的独立重放：用已确认来源提取同位置模板，在目标的原生桥上 applyComponentBridge，再与落盘候选比较
// 受保护桥集合与右部（或指定槽位）逐笔轮廓／中线（同 check-transfer-targets.mjs 的做法）。
//   node scripts/candidate-inspection/replay-template.mjs 目标字… --template 来源字:来源槽:目标槽 [--strokes 起笔-止笔]
// 槽位笔画默认按目标字的 IDS 骨架取目标槽；--strokes（1 起的闭区间）可改为任意笔。目录里逐笔部件名并不一致，不按部件名取。
// 例：node scripts/candidate-inspection/replay-template.mjs 栈 贱 --template 线:1:1
import {applyComponentBridge} from '../../app/lib/bridges/left-ren-template.mjs';
import {extract, endpointsFor} from '../../app/lib/bridge-core.mjs';
import {resample, cloudCost, bounds, fit} from '../../app/lib/bridges/shared.mjs';
import {operandStrokes, resolveOperandPath} from '../../app/lib/bridges/operand-scope.mjs';
import {tool} from '../upstream-vector-validation/tool.mjs';
import {catalog, candidates, read, parseArgs} from './lib.mjs';
import {skeleton} from '../../app/lib/production-core.mjs';

const {chars, options} = parseArgs(process.argv.slice(2), {valueOptions: ['--template', '--strokes']});
if (!chars.length || !options.template) throw Error('用法：node scripts/candidate-inspection/replay-template.mjs 目标字… --template 来源字:来源槽:目标槽 [--component 部件字]');
const [source, sourceSlot, targetSlot] = options.template.split(':');
const template = candidates.componentFor(chars[0], source, sourceSlot === 'null' ? null : Number(sourceSlot), targetSlot === 'null' ? null : Number(targetSlot));
console.log(`模板 ${source}→${template.component}@${template.slot} sha256 ${template.sha256} 桥 ${template.bridges.length} 中线 ${template.medians.length}`);
for (const char of chars) {
  const entry = candidates.entry(char);
  const input = {...await candidates.inputFor(char), cut_style: 'straight'};
  const native = endpointsFor(input).bridges;
  // 与生成侧同口径：传目标字的结构（非 ⿰ 目标的槽位模板不做桥迁移，complete-stroke-junction-cuts 5.4）与操作数的笔及引导线
  // （范围收不全时的补集／引导线重取与一致性校验要它，nested-operand-templates）；失败原因与候选 log 相同。
  const atoms = skeleton(char, catalog.models);
  const slots = template.slot === null ? atoms.map((_, i) => i)
    : Array.isArray(template.slot) ? operandStrokes(atoms, char, {path: template.slot, ...resolveOperandPath(catalog.models, char, template.slot)})
    : atoms.flatMap((atom, i) => atom.path.includes(`${char}[${template.slot}]`) ? [i] : []);
  const target = bounds(tool.svg.convertSVGPathToPaths(input.path).flat().flatMap(seg => [seg.start, seg.end]));
  const guide = atoms.map(a => fit(a.points, bounds(atoms.flatMap(x => x.points)), [target[0], target[3], target[2], target[1]]));
  let match = null, error = '';
  const notes = [];
  try { match = applyComponentBridge(input, native, template, extract(input, native), notes, catalog.models[char]?.glyph, {strokes: slots, guide, rescue: true}); } catch (e) { error = e.message; }
  if (!match && notes.length) error = notes.map(n => n.stage + '：' + n.detail).join('；');
  const stored = read(`data/auto/${char.codePointAt(0).toString(16)}.json`);
  console.log(`== ${char}：独立重放 ${match ? `匹配（桥 ${match.bridges.length}${match.rescope ? '，范围 ' + match.rescope : ''}）` : 'null ' + error}；落盘 method ${stored?.method} 桥 ${stored?.bridges.length} 模板 ${JSON.stringify(stored?.component_templates?.map(t => t.char + '→' + t.component + '@' + t.slot))}`);
  if (!match) continue;
  const key = b => b.map(p => p.join(',')).sort().join('|');
  const local = bridges => bridges.filter(b => b.every(p => match.protectedPoints.has(p.join(',')))).map(key).sort();
  console.log(`   受保护桥集合与落盘一致：${JSON.stringify(local(match.bridges)) === JSON.stringify(local(stored.bridges))}（${local(match.bridges).length} 条）`);
  const [from, to] = options.strokes ? options.strokes.split('-').map(Number) : [];
  let same = 0;
  const slotsIn = slots.filter((k,j) => k < entry.count && match.order[j] !== undefined && (!from || k+1>=from && k+1<=to));
  slotsIn.forEach(k => {
    const j = slots.indexOf(k), region = match.order[j];
    const path = match.result.strokes[region], line = match.result.medians[region];
    const directed = match.reversed[j] ? [...line].reverse() : line;
    const cost = cloudCost(resample(directed), resample(stored.glyph.medians[k]));
    const identical = path === stored.glyph.strokes[k];
    if (identical && cost === 0) same++;
    else console.log(`   笔${k + 1} ${entry.sequence[k][0]}：轮廓${identical ? '相同' : '子路径不同'}，中线云代价 ${cost.toFixed(2)}${cost === 0 ? '（几何等价）' : ''}`);
  });
  console.log(`   槽位 ${slotsIn.map(k => k + 1).join('、')}：逐笔轮廓与有向中线一致 ${same}/${slotsIn.length}`);
}
