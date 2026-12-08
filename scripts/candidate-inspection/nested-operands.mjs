// 嵌套操作数模板的量测（只读，OpenSpec nested-operand-templates 1.2／1.3／4.3）：
//   node scripts/candidate-inspection/nested-operands.mjs --plan 森 絮 腐        按大者优先会套哪些操作数、来源按宽高比差排序、清单
//   node scripts/candidate-inspection/nested-operands.mjs --scope 森 絮 腐       每个操作数按引导线归属取到的范围（区域、包围盒、轮廓、接缝）与逐区域归属表
//   node scripts/candidate-inspection/nested-operands.mjs --registration 森 膨   每个操作数的首选来源：切刀按包围盒配准后到目标凹角的距离分布
//   node scripts/candidate-inspection/nested-operands.mjs --catalog             全目录非 ⿰ 两操作数字里操作数有来源的字数与来源数分布
// 范围与配准都按原生切分的结果算（模板循环之前的精化会改区域，这里只要量级）；真正的阶段输出看 XG_DEBUG 的 [operand-scope] 行。
import {endpointsFor, extract} from '../../app/lib/bridge-core.mjs';
import {skeleton} from '../../app/lib/production-core.mjs';
import {bounds, distance, fit} from '../../app/lib/bridges/shared.mjs';
import {operandScopeByGuide, operandStrokes, resolveOperandPath, guideOwnership} from '../../app/lib/bridges/operand-scope.mjs';
import {tool} from '../upstream-vector-validation/tool.mjs';
import {ctx, candidates, parseArgs} from './lib.mjs';

const {chars, options} = parseArgs(process.argv.slice(2), {flagOptions: ['--plan', '--scope', '--registration', '--catalog']});
const f = v => v.toFixed(0);
const nativeResult = async char => {
  const input = await candidates.inputFor(char);
  const nativeInput = {...input, cap_precision: 'native', cut_style: 'straight'};
  const bridges = endpointsFor(nativeInput).bridges;
  return {input: nativeInput, bridges, result: extract({...input, cut_style: 'straight'}, bridges)};
};
if (options.plan) for (const char of chars) {
  const plan = candidates.nestedOperandPlan(char);
  console.log(`\n=== ${char} ${ctx.catalog.models[char].glyph.operator}[${ctx.catalog.models[char].glyph.operandList}]`);
  for (const node of plan) console.log(`  ${node.component}@${node.path.join('.')} 笔 ${node.strokes.map(i => i + 1).join(',')} 宽高比 ${node.ratio?.toFixed(2)} 来源 ${node.sources.length}：${node.sources.slice(0, 8).map(s => `${s.char}${s.sourcePath === null ? '' : '@' + s.sourcePath.join('.')}(Δ${s.delta.toFixed(2)})`).join(' ')}${node.sources.length > 8 ? ' …' : ''}`);
  const list = candidates.automaticComponentsFor(char).filter(t => Array.isArray(t.slot));
  console.log(`  嵌套清单 ${list.length}：${list.map(t => `${t.char}→${t.component}@${t.slot.join('.')}←${t.sourceSlot === null ? '整字' : t.sourceSlot.join('.')}(${t.bridges.length} 桥)`).join('  ')}`);
}

if (options.scope) {
  // 需要字形范围来贴引导线，所以先取输入再算。
  for (const char of chars) {
    const {input, bridges, result} = await nativeResult(char);
    const atoms = skeleton(char, ctx.catalog.models);
    const target = bounds(tool.svg.convertSVGPathToPaths(input.path).flat().flatMap(s => [s.start, s.end]));
    const guide = atoms.map(a => fit(a.points, bounds(atoms.flatMap(x => x.points)), [target[0], target[3], target[2], target[1]]));
    console.log(`\n=== ${char} 原生切分 ${result.raw.length} 区`);
    guideOwnership(result, guide).forEach((m, r) => {
      const b = bounds(tool.svg.convertSVGPathToPaths(result.raw[r]).flat().flatMap(s => [s.start, s.end]));
      console.log(`  区${r + 1} box ${b.map(f).join(',')}  ${[...m].sort((a, b) => a[0] - b[0]).map(([s, n]) => `${s + 1}:${n}`).join(' ') || '-'}`);
    });
    for (const node of candidates.nestedOperandPlan(char)) {
      const strokes = operandStrokes(atoms, char, node);
      const notes = [];
      const scope = operandScopeByGuide({input, bridges, result, guide, strokes}, notes);
      console.log(`  ${node.component}@${node.path.join('.')} 笔 ${strokes.map(i => i + 1).join(',')} → ${scope ? `区域 [${scope.regions.map(i => i + 1)}] box ${scope.box.map(f).join(',')} 轮廓 ${scope.input.contours.length} 凹角 ${scope.endpoints.filter(e => e.corner).length} 原生桥 ${endpointsFor(scope.input).bridges.length} 接缝 ${scope.seams.length}` : `取不到：${notes.map(n => n.detail).join('；')}`}`);
    }
  }
}

if (options.registration) for (const char of chars) {
  const {input, bridges, result} = await nativeResult(char);
  const atoms = skeleton(char, ctx.catalog.models);
  const target = bounds(tool.svg.convertSVGPathToPaths(input.path).flat().flatMap(s => [s.start, s.end]));
  const guide = atoms.map(a => fit(a.points, bounds(atoms.flatMap(x => x.points)), [target[0], target[3], target[2], target[1]]));
  console.log(`\n=== ${char}`);
  // 只量嵌套模板：⿰ 槽位模板走原取法（范围不完整时走补集），不在这里按引导线取。
  for (const t of candidates.automaticComponentsFor(char).filter(t => Array.isArray(t.slot))) {
    const strokes = operandStrokes(atoms, char, {path: t.slot, ...resolveOperandPath(ctx.catalog.models, char, t.slot)});
    const scope = operandScopeByGuide({input, bridges, result, guide, strokes}, []);
    if (!scope) {console.log(`  ${t.char}→${t.component}@${t.slot.join('.')} 范围取不到`); continue;}
    const corners = scope.endpoints.filter(e => e.corner).map(e => e.point);
    const limit = Math.hypot(scope.box[2] - scope.box[0], scope.box[3] - scope.box[1]) * 0.1;
    const errors = t.bridges.flat().map(p => {const q = fit([p], t.box, scope.box)[0]; return Math.min(...corners.map(c => distance(c, q)));}).sort((a, b) => a - b);
    const label = `${t.char}→${t.component}@${Array.isArray(t.slot) ? t.slot.join('.') : t.slot}←${t.sourceSlot === null ? '整字' : t.sourceSlot}`;
    console.log(`  ${label} 范围 box ${scope.box.map(f).join(',')} 凹角 ${corners.length}；切刀端点到最近凹角 中位 ${f(errors[Math.floor(errors.length / 2)])} 最大 ${f(errors.at(-1))}，≤${f(limit)}（scale×0.1）的 ${errors.filter(e => e <= limit).length}/${errors.length}`);
  }
}

if (options.catalog) {
  const stats = {chars: 0, withOperandSource: 0, operands: 0, operandsWithSource: 0, sourceCount: {}, perCharTemplates: {}, depth: {}, unaccepted: 0};
  for (const [char, model] of Object.entries(ctx.catalog.models)) {
    const glyph = model.glyph;
    if (!['⿱', '⿸', '⿺', '⿿'].includes(glyph?.operator) || !ctx.catalog.characters[char]) continue;
    stats.chars++;
    if (!candidates.accepted(candidates.stored(char))) stats.unaccepted++;
    let total = 0;
    for (const node of candidates.nestedOperandPlan(char)) {
      stats.operands++;
      const bucket = node.sources.length === 0 ? '0' : node.sources.length <= 3 ? '1-3' : node.sources.length <= 10 ? '4-10' : '11+';
      stats.sourceCount[bucket] = (stats.sourceCount[bucket] || 0) + 1;
      if (!node.sources.length) continue;
      stats.operandsWithSource++;
      total += Math.min(node.sources.length, 3);
      stats.depth[node.path.length] = (stats.depth[node.path.length] || 0) + 1;
    }
    if (total) {stats.withOperandSource++; stats.perCharTemplates[Math.min(total, 12)] = (stats.perCharTemplates[Math.min(total, 12)] || 0) + 1;}
  }
  console.log(JSON.stringify(stats));
}
