// 标定已登记逐笔先验的阈值。只读 data/，结果写进 change 目录 calibration.md。
// 三组带标签的产物：
//   cohort——check-review-gates.mjs 的 27 个通过字与 32 个退回字（产物取提交 d48c31b9 的 data/reviewed）；
//   accepted——人工验收且冻结产物与验收记录哈希一致的字（抽 --accepted 个）；
//   rejected——人工退回（confirmed、非复判）且候选产物与退回时一致的字（取 data/auto 的 glyph）。
// 每字跑一次核对并记下逐笔原始度量，再在度量上扫阈值网格：负例未被自动放行的比例（拦下）≥80% 的阈值里，取正例放行最多的。
//   node scripts/production/calibrate-stroke-priors.mjs [--accepted 200] [--quiet]
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {loadStrokePriors, verifyStrokePrior, DEFAULT_PARAMS, describeStrokePrior} from '../../app/lib/stroke-prior.mjs';
import {strokePriorDetail} from '../../app/lib/acceptance-with-prior.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args[i + 1]; };
const acceptedLimit = Number(option('--accepted', 200));
const quiet = args.includes('--quiet');
const sha = value => createHash('sha256').update(value).digest('hex');
const read = file => fs.existsSync(path.join(root, file)) ? JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')) : null;
const code = char => char.codePointAt(0).toString(16);
const catalog = read('data/catalog.json');
const priors = loadStrokePriors(path.join(root, 'data'), {root, rebuild: false});
if (!priors) throw Error('先验索引缺失：先运行 node scripts/production/build-stroke-priors.mjs');
// 与 scripts/production/check-review-gates.mjs 同一份对照集。
const cohortPass = '所斜斟斯新棘歧氓瓴瓻甑甗甥疏皕胡虤融谿豨赧赫靛韧韫韬鸵';
const cohortFail = '懿朔毓毫牍瓶甄畅疆疑皱皲繇罅耀舐舔舛艳虓衄豌豫赣赪辉辟釉飘飙鼽鼾';

const items = [];
for (const [label, chars] of [['pos', cohortPass], ['neg', cohortFail]]) for (const char of chars) {
  const glyph = JSON.parse(execFileSync('git', ['show', `d48c31b9:data/reviewed/${char}.json`], {cwd: root, encoding: 'utf8'}));
  items.push({char, label, set: 'cohort', glyph, guide: null});
}
let seed = 20261205;
const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const acceptedPool = [], rejected = [];
for (const file of fs.readdirSync(path.join(root, 'data/reviews'))) {
  if (!/^[0-9a-f]{1,6}\.json$/.test(file)) continue;
  const review = read('data/reviews/' + file);
  const char = review?.char;
  if (!char || ![1, 2, 3].includes(catalog.characters[char]?.tier)) continue;
  if (review.decision === 'reviewed_pass') {
    const glyph = read('data/reviewed/' + char + '.json');
    if (glyph && review.glyph_sha256 === sha(JSON.stringify(glyph))) acceptedPool.push({char, label: 'pos', set: 'accepted', glyph, guide: null});
  } else if (review.decision === 'needs_review' && review.confirmed === true && !review.rejudged && !/^历史复判/.test(review.reason || '')) {
    const candidate = read('data/auto/' + code(char) + '.json');
    if (candidate?.glyph?.strokes?.length && review.glyph_sha256 === sha(JSON.stringify(candidate.glyph))) rejected.push({char, label: 'neg', set: 'rejected', glyph: candidate.glyph, guide: candidate.guide ?? null, reason: review.reason});
  }
}
while (acceptedPool.length > acceptedLimit) acceptedPool.splice(Math.floor(random() * acceptedPool.length), 1);
items.push(...acceptedPool, ...rejected);

const started = Date.now();
for (const item of items) {
  const input = read('data/font-inputs/' + code(item.char) + '.json');
  if (!input?.path) { item.error = '没有原生轮廓'; continue; }
  const result = verifyStrokePrior({char: item.char, glyph: item.glyph, sequence: catalog.characters[item.char].sequence, catalog, outline: input.path, priors, guide: item.guide});
  item.msecs = result.msecs; item.verdict = result.verdict;
  item.strokes = result.strokes.map(stroke => ({stroke: stroke.stroke, feature: stroke.feature, verdict: stroke.verdict, raw: stroke.raw ?? null, detail: stroke.verdict === 'ok' ? '' : strokePriorDetail(stroke), component: stroke.component}));
  item.groups = result.groups.map(group => ({component: group.component, quality: group.quality, trusted: group.trusted, instance: group.instance?.char}));
}

fs.mkdirSync(path.join(root, 'data/tmp'), {recursive: true});
fs.writeFileSync(path.join(root, 'data/tmp/prior-calibration-items.json'), JSON.stringify(items));
console.log(`回放 ${items.length} 字：${((Date.now() - started) / 1000).toFixed(0)} 秒`);

// 在原始度量上按给定阈值重判一笔。
function strokeVerdict(raw, p) {
  if (!raw || !(raw.quality >= p.qualityMin)) return 'insufficient';
  let verdict = 'ok';
  if (raw.missingRatio >= p.missingSuspect) verdict = raw.missingRatio >= p.missingHigh && raw.destShare >= p.destMin ? 'wrong' : 'suspect';
  if (raw.foreignRatio >= p.foreignSuspect) verdict = raw.foreignRatio >= p.foreignHigh ? 'wrong' : verdict === 'ok' ? 'suspect' : verdict;
  if (raw.reversed) verdict = 'wrong';
  else if (raw.offset >= p.medianOffsetHigh || raw.lengthRatio < p.lengthRatioLow || raw.lengthRatio > p.lengthRatioHigh) verdict = 'wrong';
  else if (raw.offset >= p.medianOffsetSuspect && verdict === 'ok') verdict = 'suspect';
  return verdict;
}
const verdictAt = (item, p) => {
  if (item.error) return 'error';
  const verdicts = item.strokes.map(stroke => strokeVerdict(stroke.raw, p));
  return verdicts.includes('wrong') ? 'fail' : verdicts.every(v => v === 'ok') ? 'pass' : 'partial';
};
const grid = {};
for (const [key, values] of Object.entries({
  qualityMin: [DEFAULT_PARAMS.qualityMin, 0.85], missingSuspect: [0.15, 0.2, 0.25], missingHigh: [0.25, 0.3, 0.35], destMin: [0.5, 0.6],
  foreignSuspect: [0.1, 0.15, 0.2], foreignHigh: [0.2, 0.25, 0.3], medianOffsetSuspect: [0.1, 0.12, 0.15], medianOffsetHigh: [0.18, 0.22, 0.28],
  lengthRatioLow: [0.5, 0.6, 0.7], lengthRatioHigh: [1.4, 1.6, 1.8],
})) grid[key] = values;
const combinations = (keys, i = 0, current = {}) => i === keys.length ? [current] : grid[keys[i]].flatMap(value => combinations(keys, i + 1, {...current, [keys[i]]: value}));
const evaluate = p => {
  const cell = {};
  for (const item of items) {
    const verdict = verdictAt(item, p);
    const key = `${item.label}:${verdict}`;
    cell[key] = (cell[key] || 0) + 1;
  }
  const pos = items.filter(item => !item.error && item.label === 'pos'), neg = items.filter(item => !item.error && item.label === 'neg');
  const posPass = pos.filter(item => verdictAt(item, p) === 'pass').length, negPass = neg.filter(item => verdictAt(item, p) === 'pass').length;
  return {...cell, posPass, pos: pos.length, negPass, neg: neg.length, release: posPass / Math.max(1, pos.length), block: 1 - negPass / Math.max(1, neg.length)};
};
const table = combinations(Object.keys(grid)).map(p => ({p, ...evaluate(p)}));
const feasible = table.filter(row => row.block >= 0.8).sort((a, b) => b.release - a.release || a.negPass - b.negPass);
const chosen = feasible[0];
const current = evaluate(DEFAULT_PARAMS);
const times = items.filter(item => item.msecs).map(item => item.msecs).sort((a, b) => a - b);
const pct = v => (100 * v).toFixed(1) + '%';
const line = (name, row) => `| ${name} | ${row.posPass}／${row.pos}（${pct(row.release)}） | ${row.negPass}／${row.neg}（${pct(row['neg:fail'] ? row['neg:fail'] / row.neg : 0)}） | ${pct(row.block)} |`;
const show = p => Object.entries(p).map(([key, value]) => `${key}=${value}`).join('，');
const rowsOf = (label, verdictFilter) => items.filter(item => item.label === label && !item.error && verdictFilter(verdictAt(item, chosen.p)));
const format = item => `${item.char}（${item.set}）${verdictAt(item, chosen.p)}：${item.strokes.filter(stroke => ['wrong', 'suspect'].includes(strokeVerdict(stroke.raw, chosen.p))).map(stroke => `第 ${stroke.stroke} 笔 ${stroke.feature} ${strokeVerdict(stroke.raw, chosen.p)}：${stroke.detail}`).join('；') || '证据不足：' + [...new Set(item.strokes.filter(stroke => strokeVerdict(stroke.raw, chosen.p) === 'insufficient').map(stroke => String(stroke.component ?? '').replace(/[\uE000-\uF8FF]/g, c => '+' + c.codePointAt(0).toString(16))))].join('、')}`;
const text = [
  '# 先验阈值标定', '',
  `索引 ${priors.sha256.slice(0, 12)}（${priors.meta.instances} 个实例）；样本：cohort 正 ${items.filter(i => i.set === 'cohort' && i.label === 'pos').length}／负 ${items.filter(i => i.set === 'cohort' && i.label === 'neg').length}，人工验收 ${items.filter(i => i.set === 'accepted').length}，人工退回且候选未变 ${items.filter(i => i.set === 'rejected').length}；单字耗时 p50 ${times[times.length >> 1]} 毫秒、p95 ${times[Math.floor(times.length * 0.95)]} 毫秒。`, '',
  '放行＝整字 pass（每笔通过）；拦下＝负例不是 pass。', '',
  '## 当前默认阈值', '', `| 样本 | 正例放行 | 负例放行 | 拦下 |`, `|---|---|---|---|`, line('全部', current), '',
  '## 网格里拦下 ≥80% 且放行最多的阈值', '', `共 ${table.length} 组，可行 ${feasible.length} 组。`, '', `\`${show(chosen.p)}\``, '',
  `| 样本 | 正例放行 | 负例放行 | 拦下 |`, `|---|---|---|---|`, line('全部', chosen), '',
  '## 选定阈值下仍被放行的负例', '', ...items.filter(item => item.label === 'neg' && !item.error && verdictAt(item, chosen.p) === 'pass').map(item => `- ${item.char}（${item.set}）${item.reason ? '退回原因：' + item.reason : ''}`), '',
  '## 选定阈值下未放行的正例（按机制）', '',
];
for (const item of rowsOf('pos', v => v !== 'pass')) text.push(`- ${format(item)}`);
text.push('', '## 选定阈值下的负例明细', '');
for (const item of rowsOf('neg', v => v !== 'pass')) text.push(`- ${format(item)}`);
fs.mkdirSync(path.join(root, 'openspec/changes/verify-strokes-against-registered-priors'), {recursive: true});
fs.writeFileSync(path.join(root, 'openspec/changes/verify-strokes-against-registered-priors/calibration.md'), text.join('\n') + '\n');
fs.writeFileSync(path.join(root, 'data/tmp/prior-calibration.json'), JSON.stringify({chosen: chosen.p, current, items}, null, 1));
if (!quiet) console.log(text.slice(0, 22).join('\n'));
console.log(`标定完成：${((Date.now() - started) / 1000).toFixed(0)} 秒，${items.length} 字；当前 放行 ${pct(current.release)}／拦下 ${pct(current.block)}，选定 放行 ${pct(chosen.release)}／拦下 ${pct(chosen.block)}`);
