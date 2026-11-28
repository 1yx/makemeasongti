// AI 预审（glyph-ai-prescreen）：按字表给候选字出审图页，agent 看图给逐笔结论后写进 reviews 文件的 ai_prescreen 字段。
//   node scripts/candidate-inspection/ai-screen.mjs 那鳞 --prepare [--limit N] [--out 目录]   回读（stale 则按页面流程重建）→ 出审图页 → 打印标记表
//   node scripts/candidate-inspection/ai-screen.mjs --write '<json>'                       写 ai_prescreen（见 --write 说明）
//   node scripts/candidate-inspection/ai-screen.mjs 那鳞 --summary [--calibration-threshold 0.8 --min-sample 20]   准确率下限／最小样本
//   node scripts/candidate-inspection/ai-screen.mjs --calibrate
// 字表参数是字串或 @文件（lib.mjs charlist）。人工字段 decision／confirmed 永不改。
// 记录绑的是判字时看到的那张图（产物＝glyph＋bridges＋order＋reversed）：revision 相同或产物指纹相同都算有效，图变了才过期（app/lib/ai-prescreen.mjs）。
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {charlist, read, autoFile, fontFile, codeOf, API, root, ctx, api} from './lib.mjs';
import {aiPrescreenVerdict, prescreenBinding, judgmentBinding, humanJudgment, glyphSha256, productSha256} from '../../app/lib/ai-prescreen.mjs';
import {junctionWindows, reviewPageHtml, reviewPagePng} from './review-page.mjs';

const argv = process.argv.slice(2);
const valueOptions = ['--out', '--limit', '--calibration-threshold', '--min-sample'];
const tokens = argv.filter((a, i) => !a.startsWith('--') && !valueOptions.includes(argv[i - 1]));
const option = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const list = () => charlist(tokens);
const outDir = option('--out') ?? '/tmp/ai-screen';
const script = name => path.join(root, 'scripts/candidate-inspection', name);

export const reviewFilePath = char => `data/reviews/${codeOf(char)}.json`;
export const glyphHash = glyphSha256;
// 当前有效的 AI 记录：同一份候选，或候选重建过但图未变；否则视为过期。
export function currentPrescreen(candidate, review) {
  return aiPrescreenVerdict(candidate, review) ? review.ai_prescreen : null;
}

// 回读页面所见的候选；stale／缺失／未过栅格测量时按页面同流程重建（regen.mjs：generate → check → repair → retry），已验收字原样返回。
export function ensureCandidate(char) {
  const seen = api('/api/character?char=' + encodeURIComponent(char));   // 经 lib.mjs 的 api()：连接层失败会重发
  return seen.then(j => {
    let candidate = read(autoFile(char));
    if (candidate && j.status !== 'stale' && candidate.status !== 'awaiting_geometry' && candidate.status !== 'failed') return {candidate, rebuilt: false};
    const out = execFileSync(process.execPath, [script('regen.mjs'), char], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']});
    process.stdout.write(out);
    candidate = read(autoFile(char));
    if (!candidate) throw Error(char + ' 重建后仍没有候选');
    return {candidate, rebuilt: true};
  });
}

const run = (name, ...args) => execFileSync(process.execPath, [script(name), ...args], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']});

async function prepare() {
  const {chars, missing} = list();
  fs.mkdirSync(outDir, {recursive: true});
  const limit = Number(option('--limit') ?? 20);
  const browser = await chromium.launch();
  let made = 0, skipped = 0;
  try {
    const page = await browser.newPage();
    for (const char of chars) {
      const {candidate, rebuilt} = await ensureCandidate(char);
      const existing = currentPrescreen(candidate, read(reviewFilePath(char)));
      if (existing) { console.log(`${char}\t已审（${existing.verdict}，rev ${candidate.revision.slice(0, 8)}）\t跳过`); skipped++; continue; }
      if (made >= limit) { console.log(`${char}\t本批上限 ${limit} 已到，未出图`); continue; }
      const input = read(fontFile(char));
      const windows = junctionWindows(candidate, input);
      const file = path.join(outDir, `${codeOf(char)}.png`);
      await reviewPagePng(page, reviewPageHtml(candidate, input, windows), file);
      made++;
      console.log(`${char}\t${file}\t${rebuilt ? '已重建 ' : ''}rev ${candidate.revision.slice(0, 8)} ${candidate.status}${candidate.reasons.length ? ' ' + candidate.reasons.join('|') : ''}\t窗 ${windows.map(w => w.title).join('；')}`);
      candidate.glyph.medians.forEach((m, k) => console.log(`  笔${k + 1} ${candidate.sequence[k][0]} 中线 ${m ? m[0].map(Math.round) + '→' + m.at(-1).map(Math.round) : '无'}`));
      process.stdout.write(run('charlist-flags.mjs', char));
      process.stdout.write(run('read.mjs', char, '--all').split('\n').filter(l => /✗|名形矛盾|直笔带折|折笔无转折|钩缺失|区域带岔|出区/.test(l) && !l.startsWith('==')).join('\n') + '\n');
    }
  } finally { await browser.close(); }
  for (const char of missing) console.log(char, '目录外，未审');
  console.log(`出图 ${made} 字，已审跳过 ${skipped} 字`);
}

// --write '<json>'：{"<字>": {"revision": "bdbfd359…"（prepare 打印的前缀或完整）, "strokes": [{stroke, name, verdict: ok|wrong|unsure, issue?}], "note"?}}
// 校验每字的 revision／产物哈希与当前候选一致，不一致拒写；逐笔没给全的笔按 unsure 补齐；整字判定由逐笔导出。
export function prescreenFromStrokes(candidate, strokes, {model = '', at = new Date().toISOString()} = {}) {
  const n = candidate.glyph.strokes.length, per = [];
  for (let i = 0; i < n; i++) {
    const s = strokes.find(x => Number(x.stroke) === i + 1);
    const verdict = s && ['ok', 'wrong', 'unsure'].includes(s.verdict) ? s.verdict : 'unsure';
    if (s && verdict === 'wrong' && !(s.issue && String(s.issue).trim())) throw Error(`第 ${i + 1} 笔判 wrong 必须带现象`);
    if (s && s.name && s.name !== candidate.sequence[i][0]) throw Error(`第 ${i + 1} 笔笔名不符：给的是 ${s.name}，候选是 ${candidate.sequence[i][0]}`);
    per.push({stroke: i + 1, name: candidate.sequence[i][0], verdict, ...(s?.issue ? {issue: String(s.issue)} : {})});
  }
  const verdict = per.some(s => s.verdict === 'wrong') ? 'fail' : per.some(s => s.verdict === 'unsure') ? 'unsure' : 'pass';
  return {verdict, per_stroke: per, model, at, revision: candidate.revision, glyph_sha256: glyphSha256(candidate), product_sha256: productSha256(candidate)};
}

// 写入 data/reviews/<hex>.json 的 ai_prescreen，其余字段（人工 decision／confirmed／reason／revision／glyph_sha256）原样保留。
// io 可注入（测试用临时目录）：{candidate(char), review(char), write(file, record)}。
const defaultIo = {candidate: char => read(autoFile(char)), review: char => read(reviewFilePath(char)), write: (file, record) => ctx.write(file, record)};
export function writePrescreen(char, entry, io = defaultIo) {
  const candidate = io.candidate(char);
  if (!candidate) throw Error(char + ' 没有候选');
  if (!entry?.revision || !candidate.revision.startsWith(entry.revision)) throw Error(`${char} 候选已变化（审的是 ${entry?.revision ?? '-'}，现在是 ${candidate.revision.slice(0, 8)}），请重审`);
  const record = prescreenFromStrokes(candidate, entry.strokes || [], {model: entry.model});
  if (entry.note) record.note = String(entry.note);
  io.write(reviewFilePath(char), {...(io.review(char) || {}), ai_prescreen: record});
  return record;
}

function write() {
  const i = argv.indexOf('--write');
  const spec = JSON.parse(argv[i + 1]);
  const written = [], rejected = [];
  for (const [char, entry] of Object.entries(spec)) {
    try { const r = writePrescreen(char, entry); written.push(`${char}\t${r.verdict}\trev ${r.revision.slice(0, 8)}`); }
    catch (e) { rejected.push(`${char}\t拒写\t${e.message}`); }
  }
  if (written.length) process.stdout.write(execFileSync(process.execPath, [path.join(root, 'scripts/production/status.mjs')], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']}));
  console.log([...written, ...rejected].join('\n'));
  console.log(`写入 ${written.length} 字，拒写 ${rejected.length} 字`);
  if (rejected.length) process.exitCode = 1;
}

// ---- 汇总表与校准 ----
export const rank = {fail: 0, unsure: 1, pass: 2};
// 一字的汇总行：机器状态（status|reasons）、AI 判定（pass／unsure／fail／过期／未审）、错笔清单、记录与当前候选的关系。
// picture：''＝同一份候选；'图未变'＝候选重建过但产物相同；'图已变'＝过期且能确定图变了；'切分是否变过不明'＝旧记录没有产物指纹、中线未变。
export function summarize(candidate, review) {
  const p = review?.ai_prescreen, binding = prescreenBinding(candidate, review), verdict = binding ? p.verdict : null;
  let picture = '';
  if (p && binding === 'product') picture = '图未变';
  else if (p && !binding) picture = typeof p.product_sha256 === 'string' || p.glyph_sha256 !== glyphSha256(candidate) ? '图已变' : '切分是否变过不明';
  return {machine: candidate ? candidate.status + (candidate.reasons?.length ? '|' + candidate.reasons.join('|') : '') : '没有候选',
    ai: verdict || (p ? '过期' : '未审'),
    wrong: p ? (p.per_stroke || []).filter(x => x.verdict === 'wrong').map(x => `${x.stroke}${x.name}：${x.issue}`) : [], picture};
}
export const orderSummary = rows => [...rows].sort((a, b) => (rank[a.ai] ?? 3) - (rank[b.ai] ?? 3) || a.char.localeCompare(b.char));
// 门看准确率：AI 判 pass 且人对同一张图给过判断的样本够数（默认 20），且其中人按 y 的比例不低于下限（默认 0.8）时，pass 才可以当「可优先人工复看」展示。
export const MIN_SAMPLE = 20, MIN_PRECISION = 0.8;
export function passDisplayable(precision, sample, threshold = MIN_PRECISION, minSample = MIN_SAMPLE) {
  return typeof precision === 'number' && sample >= minSample && precision >= threshold;
}
// 汇总表里 AI 判定一栏的写法：pass 不可展示时仍列出，但标明原因（没有样本＝未校准；样本不够；准确率不达标）。
export function summaryLabel(ai, showPass, cal, threshold = MIN_PRECISION, minSample = MIN_SAMPLE) {
  if (ai !== 'pass' || showPass) return ai;
  if (!cal || cal.precision === null) return 'pass（未展示：未校准）';
  if (cal.labelled_pass < minSample) return `pass（未展示：样本 ${cal.labelled_pass} ＜ ${minSample}）`;
  return `pass（未展示：准确率 ${cal.precision.toFixed(3)} ＜ ${threshold}）`;
}
// 校准＝人对当前这张图给过的判断（y／n）× AI 对同一张图的判定，四个格子各数多少：
//   tp＝AI pass 且人 y（判对）  fp＝AI pass 且人 n（放过了坏字）  fn＝AI fail／unsure 且人 y（太严）  tn＝AI fail／unsure 且人 n（拦对了）
// 只数人和 AI 看的是同一张图的判断：人的判断按 judgmentBinding（同候选或图未变；旧记录只有中线指纹、中线未变的单列 glyph_same，图已变的计 stale），
// AI 的记录须对当前候选有效；人有判断而 AI 没有效记录的计 unreviewed。自动落盘与机器复判不是人的判断，不进表。
// 门看准确率 precision＝tp／(tp＋fp)；漏检率 miss＝fp／(fp＋tn) 只作参考；outcome 记 fail／unsure 里人按 y 的有多少（看 AI 是不是太保守）。
export function calibration(reviews, lookup) {
  const cell = {tp: 0, fp: 0, fn: 0, tn: 0}, unreviewed = {y: 0, n: 0}, outcome = {fail: {y: 0, n: 0}, unsure: {y: 0, n: 0}};
  let judged = 0, stale = 0; const glyphSame = [], truePass = [], falsePass = [];
  for (const r of reviews) {
    const {candidate, review} = lookup(r.char);
    const human = humanJudgment(review);
    if (!human) continue;
    const binding = judgmentBinding(candidate, review);
    if (binding === 'glyph') { glyphSame.push(r.char); continue; }
    if (!binding) { stale++; continue; }
    judged++;
    const ai = aiPrescreenVerdict(candidate, review);
    if (!ai) { unreviewed[human]++; continue; }
    if (ai === 'pass') { (human === 'y' ? (cell.tp++, truePass) : (cell.fp++, falsePass)).push(r.char); }
    else { human === 'y' ? cell.fn++ : cell.tn++; outcome[ai][human]++; }
  }
  const labelledPass = cell.tp + cell.fp, rejected = cell.fp + cell.tn;
  return {judged, ...cell, labelled_pass: labelledPass, rejected, unreviewed, outcome, stale, glyph_same: glyphSame, true_pass: truePass, false_pass: falsePass,
    precision: labelledPass ? cell.tp / labelledPass : null, miss: rejected ? cell.fp / rejected : null};
}
// 校准行的说法：四格表 → 准确率与门 → 参考数 → 没进表的情况。
export function calibrationLine(cal, threshold = MIN_PRECISION, minSample = MIN_SAMPLE) {
  const pct = v => v === null ? '-' : v.toFixed(3);
  const showPass = passDisplayable(cal.precision, cal.labelled_pass, threshold, minSample);
  return `校准：人与 AI 看同一张图的判断 ${cal.judged} 条｜AI pass：人 y ${cal.tp}、人 n ${cal.fp}；AI fail／unsure：人 y ${cal.fn}、人 n ${cal.tn}`
    + `｜准确率 ${cal.tp}／${cal.labelled_pass}＝${pct(cal.precision)}（下限 ${threshold}，样本最少 ${minSample}）→ pass ${showPass ? '可展示为「可优先人工复看」' : '不展示'}`
    + `｜漏检率 ${pct(cal.miss)}（参考）｜fail 里人 y ${cal.outcome.fail.y}／n ${cal.outcome.fail.n}，unsure 里人 y ${cal.outcome.unsure.y}／n ${cal.outcome.unsure.n}`
    + `｜人有判断而 AI 没审：y ${cal.unreviewed.y}、n ${cal.unreviewed.n}；图已变 ${cal.stale}；仅中线未变待确认 ${cal.glyph_same.length}${cal.glyph_same.length ? '：' + cal.glyph_same.join('') : ''}`
    + (cal.false_pass.length ? `｜放过的坏字：${cal.false_pass.join('')}` : '');
}

function reviewRecords() {
  const dir = path.join(root, 'data/reviews');
  return fs.readdirSync(dir).filter(f => /^[0-9a-f]+\.json$/.test(f)).map(f => ({file: path.join(dir, f), record: JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))}));
}
const lookupOf = file => char => ({candidate: read(autoFile(char)), review: read(reviewFilePath(char))});
const charOf = file => String.fromCodePoint(parseInt(path.basename(file, '.json'), 16));

function summary() {
  const {chars, missing} = list();
  const threshold = Number(option('--calibration-threshold') ?? MIN_PRECISION), minSample = Number(option('--min-sample') ?? MIN_SAMPLE);
  const records = reviewRecords();
  const cal = calibration(records.map(r => ({char: charOf(r.file), decision: r.record.decision})), lookupOf());
  const showPass = passDisplayable(cal.precision, cal.labelled_pass, threshold, minSample);
  const rows = chars.map(char => ({char, ...summarize(read(autoFile(char)), read(reviewFilePath(char)))}));
  const ordered = orderSummary(rows);
  console.log(calibrationLine(cal, threshold, minSample));
  for (const row of ordered) {
    const label = summaryLabel(row.ai, showPass, cal, threshold, minSample);
    console.log([row.char, row.machine, label, row.wrong.join('；') || '-', row.picture || '-'].join('\t'));
  }
  for (const char of missing) console.log(char, '目录外，未审');
}

function calibrate() {
  const records = reviewRecords();
  const cal = calibration(records.map(r => ({char: charOf(r.file), decision: r.record.decision})), lookupOf());
  const threshold = Number(option('--calibration-threshold') ?? MIN_PRECISION), minSample = Number(option('--min-sample') ?? MIN_SAMPLE);
  const revision = char => [char, read(autoFile(char))?.revision?.slice(0, 8)];
  console.log(JSON.stringify({...cal, revisions: Object.fromEntries([...cal.true_pass, ...cal.false_pass].map(revision))}));
  console.log(calibrationLine(cal, threshold, minSample));
  if (!cal.judged) console.error('还没有人与 AI 看同一张图的判断：先跑 --prepare → 看图 → --write，再由人在当前候选上按 y／n');
}

// 作为脚本运行时才分发子命令；被 import（测试）时只导出函数。
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const mode = argv.find(a => ['--prepare', '--write', '--summary', '--calibrate'].includes(a));
  if (mode === '--prepare') await prepare();
  else if (mode === '--write') write();
  else if (mode === '--summary') summary();
  else if (mode === '--calibrate') calibrate();
  else if (argv.length) throw Error('该子命令尚未实现或参数无效：' + argv.join(' '));
  else throw Error('缺少子命令');
}
