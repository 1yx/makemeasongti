// 冻结接点样本：已知回归、调参与按目标字留出的独立样本，以及正确切口、真实错桥、合成扰动、待裁决四份清单。
// 标注只取人工确认且哈希吻合的记录；交点位置由人工产物对应候选的中线与区域计算。只读人工库。
//   node scripts/stroke-junction-validation/freeze-samples.mjs                       # 维护命令：读仓库实时人工库，刷新本目录的 samples.json 基线
//   node scripts/stroke-junction-validation/freeze-samples.mjs --data-root <dir> --out <dir>   # 隔离冻结：人工记录从 <dir>（布局同 data/）读，写到 <dir>/samples.json
// 字形、目录、样本清单等固定输入仍从仓库读；只有人工记录（reviews/ auto/ reviewed/ bridges/）随 --data-root 变化。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {validationContext, humanRecord, read, discoverJunctions, sharedSeams, sha, writeJson, MATCH_TOLERANCE, round, HELDOUT_CROSSING_CANDIDATES} from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const option = name => {const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null;};
const dataRoot = option('--data-root');
const outDir = option('--out') ?? here;
const humans = {dataRoot: dataRoot ? path.resolve(dataRoot) : null};
const ctx = validationContext();
const shoulderSamples = read('scripts/production/ren-shoulder-samples-20261125.json');
const scan = read('scripts/production/ren-shoulder-scan-20261125.json');
const fixture = read('app/test/fixtures/ren-shoulder-741f.json');

const fontInput = char => read(`data/font-inputs/${char.codePointAt(0).toString(16)}.json`);
// 人工候选上的接点：用同一发现逻辑在人工确认的候选上运行，得到可核对的笔号与位置。
function humanJunctions(char) {
  const human = humanRecord(ctx, char, humans);
  if (!human.confirmed || !human.stored) return null;
  const found = discoverJunctions(human.stored, fontInput(char));
  return {human, found};
}
const REGRESSION = {shoulder: [...shoulderSamples.human_verified.map(s => s.char), '琟'], crossing: ['半', '耕', '什'], hengpie: ['孙', '孩', '孺']};
const TUNING = {shoulder: [...shoulderSamples.human_verified.map(s => s.char), '琟'], crossing: ['半', '耕', '什'], hengpie: ['孙', '孩', '孺'], note: '阈值 12°／40° 与四臂、共边判据均在这些字上标定；留出集不含其中任何字'};
const inRegression = char => Object.values(REGRESSION).flat().includes(char);

const annotations = [];   // {char, type, strokes, center, source, split, seam?}
const wrong = [];         // 真实错桥 {char, type, strokes, seam, angles, origin}
const synthetic = [];     // 合成扰动
const pending = [];       // 待裁决

// 1. 肩部：人工核实 8 处（回归＋调参）；琟 取冻结样本的正确切口 2–4；留出取扫描中人工确认且不在回归／调参的字。
for (const s of shoulderSamples.human_verified) {
  const j = humanJunctions(s.char);
  const hit = j?.found.find(x => x.type === 'shoulder' && x.strokes.join(',') === [s.slot_pie + 1, s.slot_shu + 1].sort((a, b) => a - b).join(','));
  annotations.push({char: s.char, type: 'shoulder', strokes: [s.slot_pie + 1, s.slot_shu + 1].sort((a, b) => a - b), center: s.seam[0].points.reduce((m, p) => m.map((v, i) => (v + p[i]) / 2)), seam: s.seam[0].points,
    source: 'ren-shoulder-samples human_verified', split: 'regression', review: s.review.decision, rediscoveredOnHuman: hit ? {center: hit.center, distance: round(Math.hypot(hit.center[0] - s.seam[0].points[0][0], 0))} : null});
}
{
  const low = fixture.shoulder_points.low.point, top = fixture.shoulder_points.top.point, upper = fixture.shoulder_points.upper.point;
  annotations.push({char: '琟', type: 'shoulder', strokes: [5, 6], center: [(low[0] + top[0]) / 2, (low[1] + top[1]) / 2], seam: [low, top], source: 'ren-shoulder-741f fixture 2–4', split: 'regression', review: 'fixture（无人工验收记录，正确切口来自隹肩计划与人工对照）'});
  wrong.push({char: '琟', type: 'shoulder', strokes: [5, 6], seam: [low, upper], angles: {upper: 108.0, lower: 6.7}, origin: 'fixture 1–4：雉→隹@1 迁移首次采用', status: 'sharp_fold'});
}
for (const row of scan.rows) {
  if (!row.accepted?.confirmed || inRegression(row.char)) continue;
  for (const inst of row.instances) if (inst.new_seam && inst.cls !== '轮廓未识别')
    annotations.push({char: row.char, type: 'shoulder', strokes: inst.strokes, center: inst.new_seam[0].map((v, i) => (v + inst.new_seam[1][i]) / 2), seam: inst.new_seam, source: 'ren-shoulder-scan-20261125（人工确认产物）', split: 'heldout', review: row.accepted.decision, angles: inst.new_angles});
}
for (const row of scan.rows) for (const inst of row.instances) if (['实际纠正', '仍尖折', '无法唯一选桥'].includes(inst.cls))
  wrong.push({char: row.char, type: 'shoulder', strokes: inst.strokes, seam: inst.old_seam, angles: inst.old_angles ? {upper: round(inst.old_angles.upper), lower: round(inst.old_angles.lower)} : null, origin: `scan ${inst.cls}`, status: inst.old});

// 2. 十字：半、耕、什 为回归；留出取人工确认、不在回归／调参、且在人工候选上发现四臂分属两笔的交点。
for (const char of REGRESSION.crossing) {
  const j = humanJunctions(char);
  for (const x of j?.found.filter(x => x.type === 'crossing') ?? [])
    annotations.push({char, type: 'crossing', strokes: x.strokes, center: x.center, source: 'crossing-continuity-validation 样本（人工确认候选）', split: 'regression', review: j.human.review.decision, armsOk: x.armsOk, missingArms: x.missingArms});
}
const B = HELDOUT_CROSSING_CANDIDATES;
const heldoutCrossings = new Set();
for (const char of B) {
  if (inRegression(char)) continue;
  const j = humanJunctions(char);
  if (!j) continue;
  const clean = j.found.filter(x => x.type === 'crossing' && x.armsOk);
  if (!clean.length) continue;
  heldoutCrossings.add(char);
  for (const x of clean) annotations.push({char, type: 'crossing', strokes: x.strokes, center: x.center, source: '人工确认 ⿰ 字（B 批）', split: 'heldout', review: j.human.review.decision, armsOk: true});
}

// 3. 横撇收笔：孙、孩、孺 第 1–2 笔共边（回归）。留出：带同结构且人工确认的字——当前无。
for (const char of REGRESSION.hengpie) {
  const j = humanJunctions(char);
  const hit = j?.found.find(x => x.type === 'hengpie');
  if (!hit) { pending.push({char, type: 'hengpie', why: '人工候选上未发现横撇收笔共边', strokes: [1, 2]}); continue; }
  annotations.push({char, type: 'hengpie', strokes: [1, 2], center: hit.center, seam: hit.seam, source: 'hengpie-continuity-validation（人工确认）', split: 'regression', review: j.human.review.decision, tipDistance: hit.tipDistance});
}
const hengpieCandidates = Object.entries(ctx.catalog.characters).filter(([ch, e]) => e.tier && ctx.catalog.models[ch]?.glyph?.operator === '⿰' && e.sequence[0][0] === '横撇' && e.sequence[1][0] === '竖钩').map(([ch]) => ch);
const hengpieWithoutHuman = hengpieCandidates.filter(ch => !humanRecord(ctx, ch, humans).confirmed);

// 4. 合成扰动：亿 的受控错配；对每处正确肩部切口把上端沿撇区域路径移 20 单位。
synthetic.push({char: '亿', type: 'shoulder', name: shoulderSamples.controlled.find(c => c.name !== 'serif')?.name, why: shoulderSamples.controlled.find(c => c.name !== 'serif')?.why, origin: 'ren-shoulder-samples controlled'});
synthetic.push({char: '亿', type: 'shoulder', name: 'serif', why: shoulderSamples.controlled.find(c => c.name === 'serif')?.why, origin: 'ren-shoulder-samples controlled'});
for (const a of annotations.filter(x => x.type === 'shoulder' && x.split === 'regression'))
  synthetic.push({char: a.char, type: 'shoulder', strokes: a.strokes, name: 'upper_end_shifted_20', why: '把共边上端沿撇区域路径移 20 单位后再提取，用作人为移动端点的合成负例', base: a.seam});

// 5. 待裁决：扫描 needs_human 中仍尖折／无法唯一选桥的字，加 孜（横撇迁移）、中（局部通过整字失败）、孔（丢失候选）。
const unrecognized = (scan.needs_human ?? []).filter(need => need.cls === '轮廓未识别');
for (const need of scan.needs_human ?? []) if (['仍尖折', '无法唯一选桥'].includes(need.cls)) pending.push({char: need.char, type: 'shoulder', strokes: need.strokes, why: need.cls, angles: need.angles, origin: 'ren-shoulder-scan needs_human'});
for (const [char, strokes] of [['仨', [1, 2]], ['偃', [1, 2]]]) if (!pending.some(p => p.char === char)) pending.push({char, type: 'shoulder', strokes, why: '歧义（34.6°／12.3° 一类，新旧产物切法不同）', origin: 'ren-shoulder-report 独立样本'});
for (const [char, type, why] of [['孜', 'hengpie', '横撇六次迁移外的目标，新旧区域与播放需人工裁决'], ['中', 'crossing', '四边桥局部贯通、整字只切出三区'], ['孔', 'hengpie', '三来源迁移时丢失候选的位置待定位']])
  if (!pending.some(p => p.char === char && p.type === type)) pending.push({char, type, why, origin: 'design 列举'});

// 交集与独立字数
const charsOf = (list, pred = () => true) => [...new Set(list.filter(pred).map(x => x.char))];
const sets = {correct: charsOf(annotations), wrong: charsOf(wrong), synthetic: charsOf(synthetic), pending: charsOf(pending)};
const overlap = (a, b) => sets[a].filter(c => sets[b].includes(c));
const intersections = {'correct∩wrong': overlap('correct', 'wrong'), 'correct∩synthetic': overlap('correct', 'synthetic'), 'correct∩pending': overlap('correct', 'pending'), 'wrong∩pending': overlap('wrong', 'pending')};
const bySplit = {}; for (const a of annotations) { bySplit[a.split] ??= {chars: new Set(), junctions: 0, types: {}}; bySplit[a.split].chars.add(a.char); bySplit[a.split].junctions++; bySplit[a.split].types[a.type] = (bySplit[a.split].types[a.type] ?? 0) + 1; }
const manifest = {schema: 1, algorithm: ctx.algorithmHash, matchTolerance: MATCH_TOLERANCE,
  splits: {regression: REGRESSION, tuning: TUNING, heldout: {shoulder: [...new Set(annotations.filter(a => a.type === 'shoulder' && a.split === 'heldout').map(a => a.char))], crossing: [...heldoutCrossings].sort(), hengpie: []}},
  bySplit: Object.fromEntries(Object.entries(bySplit).map(([k, v]) => [k, {chars: [...v.chars].sort(), junctions: v.junctions, types: v.types}])),
  lists: {correct_cuts: annotations, real_wrong_bridges: wrong, synthetic_perturbations: synthetic, pending_adjudication: pending},
  counts: Object.fromEntries(Object.entries(sets).map(([k, v]) => [k, {chars: v.length, junctions: {correct: annotations, wrong, synthetic, pending}[k].length}])),
  intersections,
  withoutHumanReference: {hengpie: hengpieWithoutHuman, shoulder_unrecognized: unrecognized.map(u => ({char: u.char, strokes: u.strokes})), note: '横撇类只有孙、孩、孺有人工对照；孔、孤、孜、孢、孖、勐 无人工确认记录，只能作迁移目标，不能作独立正确对照'},
  sources: {'ren-shoulder-samples-20261125.json': sha(fs.readFileSync(path.join(ctx.root, 'scripts/production/ren-shoulder-samples-20261125.json'))), 'ren-shoulder-scan-20261125.json': sha(fs.readFileSync(path.join(ctx.root, 'scripts/production/ren-shoulder-scan-20261125.json'))), 'ren-shoulder-741f.json': sha(fs.readFileSync(path.join(ctx.root, 'app/test/fixtures/ren-shoulder-741f.json')))}};
const outputFile = path.join(outDir, 'samples.json');
writeJson(outputFile, manifest);
console.log(`${dataRoot ? `隔离冻结（人工记录 ${path.relative(ctx.root, humans.dataRoot) || humans.dataRoot}）` : '维护命令（仓库实时人工库）'}→ ${path.relative(ctx.root, outputFile) || outputFile}`);
console.log(`标注 ${annotations.length} 处（回归 ${bySplit.regression?.junctions ?? 0}、留出 ${bySplit.heldout?.junctions ?? 0}）：肩 ${annotations.filter(a => a.type === 'shoulder').length}、十字 ${annotations.filter(a => a.type === 'crossing').length}、横撇 ${annotations.filter(a => a.type === 'hengpie').length}`);
console.log(`四份清单：正确切口 ${sets.correct.length} 字／${annotations.length} 处，真实错桥 ${sets.wrong.length} 字／${wrong.length} 处，合成扰动 ${synthetic.length} 项，待裁决 ${pending.length} 项；交集 ${JSON.stringify(intersections)}`);
console.log(`无独立人工对照：横撇 ${hengpieWithoutHuman.join('')}`);
