// 模板迁移对照（只读、不起浏览器、不写 data）：对一批「来源→目标@槽位」的部件模板跑 applyComponentBridge（与生成器同一套切刀对位与对应），
// 记成功率、对应的区域（order）、各笔方向（reversed）、代价、迁移出的部件笔画是否与已验收产物逐笔相同、失败原因；
// 可与改动前跑出的基线报告逐对比较。模板中线与目标区域的中线都按轮廓量现量之后（OpenSpec template-correspondence-style-gap-allowance），
// 用它核对迁移结果与改动前的差别；全量刷新前后也各跑一遍。
//   node scripts/production/template-transfer-regression.mjs [--n 200] [--per 2] [--chars 字串] [--json 报告.json] [--baseline 基线.json]
// --n 按目录顺序取多少个有模板的目标（0＝全部）；--per 每个目标取前几个「槽位是整数且等于来源槽位」的模板；--chars 只看这些目标。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {canApprove} from '../../app/lib/review-policy.mjs';
import {extract, endpointsFor} from '../../app/lib/bridge-core.mjs';
import {applyComponentBridge} from '../../app/lib/bridges/left-ren-template.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url)), dir = path.join(root, 'data');
const args = process.argv.slice(2);
const opt = (name, dflt) => args.includes(name) ? args[args.indexOf(name) + 1] : dflt;
const n = +opt('--n', 200), per = +opt('--per', 2), only = opt('--chars', '') ? [...opt('--chars', '')] : null, jsonOut = opt('--json', null), baselineFile = opt('--baseline', null);
if (args.includes('--help')) { console.error('用法：node scripts/production/template-transfer-regression.mjs [--n 200] [--per 2] [--chars 字串] [--json 报告.json] [--baseline 基线.json]'); process.exit(2); }

const ctx = createContext(root, dir), candidates = createCandidates(ctx, {canApprove}), catalog = ctx.catalog.characters;

// 抽样：按目录顺序找有可用模板的目标，每个目标取前 per 个「槽位是整数且等于来源槽位、带中线」的模板
const pairs = [];
for (const char of Object.keys(catalog)) {
  if (char.codePointAt(0) > 0xffff) continue;
  if (only && !only.includes(char)) continue;
  let list;
  try { list = candidates.automaticComponentsFor(char); } catch { continue; }
  let taken = 0;
  for (const t of list) if (Number.isInteger(t.slot) && Number.isInteger(t.sourceSlot) && t.slot === t.sourceSlot && (t.count ?? t.medians?.length) > 0 && taken < per) {
    pairs.push({source: t.char, target: char, slot: t.slot, component: t.component, template: t}); taken++;
  }
  if (!only && n > 0 && pairs.length >= n * per) break;
}

// 失败原因归类（applyToScope 写进 notes 的说明）
const classify = details => {
  const text = details.join('；');
  if (/端点/.test(text)) return 'endpoint';
  if (/中线对应代价/.test(text)) return 'cost';
  if (/歧义/.test(text)) return 'ambiguous';
  if (/Uncertain|配不上|找不到对应端点|重切/.test(text)) return 'cut';
  if (/范围一致性/.test(text)) return 'scope';
  return details.length ? 'other' : 'none';
};

const run = async pair => {
  const targetInput = {...await candidates.inputFor(pair.target), cut_style: 'straight'};
  const native = endpointsFor(targetInput).bridges, base = extract(targetInput, native);
  const notes = [];
  const m = applyComponentBridge(targetInput, native, pair.template, base, notes);
  const details = notes.map(x => `${x.stage}：${x.detail}`);
  if (!m) return {ok: false, kind: classify(notes.map(x => x.detail)), details};
  // 迁移出的部件笔画是否就是已验收产物里该部件的笔画（目标未验收时无从比对）
  let same = null;
  const product = ctx.read(path.join(dir, 'reviewed', pair.target + '.json'));
  if (product?.strokes) {
    const count = pair.template.medians.length, start = pair.slot === 0 ? 0 : product.strokes.length - count;
    same = m.order.every((region, k) => m.result.strokes[region] === product.strokes[start + k]);
  }
  return {ok: true, order: m.order, reversed: m.reversed, costRatio: m.costRatio, same, kind: null};
};

const rows = [];
for (const pair of pairs) rows.push({source: pair.source, target: pair.target, slot: pair.slot, component: pair.component, run: await run(pair)});

const ok = rows.filter(r => r.run.ok);
const sum = {
  pairs: rows.length,
  ok: ok.length,
  fail: rows.filter(r => !r.run.ok).reduce((m, r) => (m[r.run.kind] = (m[r.run.kind] ?? 0) + 1, m), {}),
  sameProduct: {same: ok.filter(r => r.run.same === true).length, differs: ok.filter(r => r.run.same === false).length, noProduct: ok.filter(r => r.run.same == null).length},
};
console.log(JSON.stringify(sum));
const key = r => `${r.source}>${r.target}@${r.slot}`;
const label = r => `${key(r)}(${r.component})`;
if (baselineFile) {
  const base = JSON.parse(fs.readFileSync(path.resolve(root, baselineFile), 'utf8'));
  // 基线报告是旧版脚本（旧／新画法各跑一遍）时取「旧画法」那一遍——那是改动前的行为
  const B = new Map(base.rows.map(r => [key(r), r.run ?? r.old]));
  const flips = rows.filter(r => B.has(key(r)) && !!B.get(key(r)).ok !== r.run.ok);
  const diffs = rows.filter(r => B.has(key(r)) && B.get(key(r)).ok && r.run.ok && (JSON.stringify(B.get(key(r)).order) !== JSON.stringify(r.run.order) || JSON.stringify(B.get(key(r)).reversed) !== JSON.stringify(r.run.reversed)));
  const sames = rows.filter(r => B.has(key(r)) && B.get(key(r)).ok && r.run.ok && B.get(key(r)).same !== r.run.same);
  const gone = rows.filter(r => B.has(key(r)) && !B.get(key(r)).ok && r.run.ok).length, added = rows.filter(r => B.has(key(r)) && B.get(key(r)).ok && !r.run.ok).length;
  console.log(JSON.stringify({baseline: baselineFile, compared: rows.filter(r => B.has(key(r))).length, baselineOk: base.summary?.ok ?? null, becameOk: gone, becameFail: added, orderOrReversedDiff: diffs.length, sameChanged: sames.length}));
  const list = [...flips.map(r => `${label(r)} 基线${B.get(key(r)).ok ? '成功' : '失败'} 现${r.run.ok ? '成功' : '失败 ' + r.run.kind + ' ' + r.run.details.filter(d => /代价|端点|歧义/.test(d)).map(d => d.replace(/^apply：/, '').slice(0, 90)).join('；')}`),
    ...diffs.map(r => `${label(r)} 对应或方向不同 基线${JSON.stringify(B.get(key(r)).order)}/${JSON.stringify(B.get(key(r)).reversed)} 现${JSON.stringify(r.run.order)}/${JSON.stringify(r.run.reversed)}`),
    ...sames.map(r => `${label(r)} 与产物一致性 基线${B.get(key(r)).same} 现${r.run.same}`)];
  console.log(list.join('\n'));
}
if (jsonOut) { fs.writeFileSync(path.resolve(root, jsonOut), JSON.stringify({at: new Date().toISOString(), n, per, summary: sum, rows}, null, 1)); console.log('报告已写入', jsonOut); }
