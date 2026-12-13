// 撤回验收、按现在的生成器重新生成、重判（用户 2026-12-13 定；OpenSpec folded-stroke-median-sampling 2.3c）。
// 这些字的产物是旧切法，名形强判据命中，或验收记录与存档候选对不上；已验收字不重建，错的一直冻在产物里。四类（自动选出，或 --file 指定）：
//   A 自动通过、没有人工确认：产物按现行规则量的中线命中名形强判据，或验收记录与存档候选对不上（修订号、产物哈希不同）；
//   B 人工确认过，产物命中名形强判据（即 卵 躺 躬 喝 鸳 …）；
//   C 人工确认过，验收记录与存档候选对不上（刷新脚本跳过的那些：廖 弼 忒 …）；
//   D 验收记录是 needs_review（机器复判、未经人工确认）而产物还在（12-10 历史复判留下的）。
// 有修桥草稿的字（人工在修）不选；部件模板的来源产物 珌 不选。
// 流程：旧产物与记录备份后撤回——A、D 的记录改成 needs_review（rejudged.source='regenerate'，未经人工确认：新候选全过时服务端照常重新自动落盘，
//       不过就留在复看队列）；B、C 的记录改成 needs_review（rejudged.source='retract'，旧的人工确认留在 previous：新候选要人按 y 才重新验收）；
//       旧产物移出 data/reviewed；存档候选标成过期（candidate_outdated），之后由 scripts/production/drive.mjs 按生产同一条路逐字重建、
//       浏览器量几何、判定、自动落盘（--drive 接着跑；--port 指向隔离服务、--data-dir 指向数据副本时就是一次完整演练）。
//   node scripts/production/retract-regenerate-rejudge.mjs [--select] [--file 字表] [--sample 每类N] [--apply --backup 目录 --log 日志.jsonl]
//        [--json 报告.json] [--data-dir 目录] [--drive [--port 端口]] [--report 报告.json]
// 不带 --apply 只选出字、分类、报告数字，不动数据。--report 对已撤回并重建过的数据目录出结果：自动落盘／待人工／仍需复看／失败，切法变没变，强判据剩几处。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createContext} from '../../app/server/context.mjs';
import {productSha256} from '../../app/lib/ai-prescreen.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const STRONG = /折笔无转折|钩缺失|名形矛盾|直笔带折/;

// 选字（分片用）：逐个已验收产物算强判据命中（中线按现行规则量）与「记录↔候选↔产物」是否一致
if (process.argv[2] === '--worker') {
  const [inFile, outFile, dirArg] = process.argv.slice(3);
  const dir = path.resolve(root, dirArg);
  const ctx = createContext(root, dir);
  const {medianShapeChecks} = await import('../../app/lib/bridges/stroke-geometry.mjs');
  const {outlineMedianForStroke} = await import('../../app/lib/bridges/outline-median.mjs');
  const out = [];
  for (const char of JSON.parse(fs.readFileSync(inFile, 'utf8'))) {
    const row = {char};
    try {
      const g = JSON.parse(fs.readFileSync(path.join(dir, 'reviewed', char + '.json'), 'utf8'));
      const review = JSON.parse(fs.readFileSync(ctx.files(char, 'reviews'), 'utf8'));
      const cand = JSON.parse(fs.readFileSync(ctx.files(char, 'auto'), 'utf8'));
      const entry = ctx.catalog.characters[char];
      const measured = entry.sequence.map(([name], i) => { try { return outlineMedianForStroke(g.strokes[i], name, g.medians[i]).line ?? g.medians[i]; } catch { return g.medians[i]; } });
      row.hits = medianShapeChecks({strokes: g.strokes, medians: measured}, entry.sequence).filter(h => STRONG.test(h.rule)).map(h => h.stroke + h.rule);
      const candHash = ctx.hash(JSON.stringify(cand.glyph));
      row.mismatch = review.revision !== cand.revision || review.glyph_sha256 !== candHash || (!!review.product_sha256 && review.product_sha256 !== productSha256(cand)) ? '候选' : null;
      if (review.glyph_sha256 !== ctx.hash(JSON.stringify(g))) row.mismatch = (row.mismatch ? row.mismatch + '+' : '') + '产物';
      row.decision = review.decision; row.confirmed = review.confirmed === true; row.rejudged = !!review.rejudged;
      row.candStatus = cand.status; row.candReasons = cand.reasons ?? [];
    } catch (error) { row.error = String(error?.message ?? error).slice(0, 120); }
    out.push(row);
  }
  fs.appendFileSync(outFile, out.map(o => JSON.stringify(o)).join('\n') + '\n');
  process.exit(0);
}

const args = process.argv.slice(2);
const opt = (name, d) => args.includes(name) ? args[args.indexOf(name) + 1] : d;
const dir = path.resolve(root, process.env.DATA_DIR ?? opt('--data-dir', 'data'));
const apply = args.includes('--apply'), drive = args.includes('--drive');
const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const tmpDir = dir === path.join(root, 'data') ? path.join(root, 'data', 'tmp') : path.join(dir, 'tmp');
const backup = apply ? path.resolve(root, opt('--backup', path.join(tmpDir, `retract-${stamp}`))) : null;
const logFile = apply ? path.resolve(root, opt('--log', path.join(tmpDir, `retract-${stamp}.jsonl`))) : null;
const jsonFile = opt('--json', null);
const ctx = createContext(root, dir);
const {read, write, hash, files, catalog} = ctx;
const hexOf = char => char.codePointAt(0).toString(16);
// 结果报告：撤回并重建之后的数据目录里，每个字落到了哪一步
if (args.includes('--report')) {
  const {medianShapeChecks} = await import('../../app/lib/bridges/stroke-geometry.mjs');
  const backupDir = path.resolve(root, opt('--backup', ''));
  const chars = [...new Set(fs.readFileSync(path.resolve(root, opt('--file')), 'utf8').split(/\s+/).filter(Boolean).join(''))];
  // 组别以撤回日志为准：自动落盘后服务端重写记录，rejudged 就不在了
  const groupOfChar = new Map((opt('--log', null) ? fs.readFileSync(path.resolve(root, opt('--log')), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).map(l => [l.char, l.group]) : []));
  const out = [];
  for (const char of chars) {
    const entry = catalog.characters[char];
    const cand = read(files(char, 'auto')), review = read(files(char, 'reviews'));
    const hasProduct = fs.existsSync(path.join(dir, 'reviewed', char + '.json'));
    const oldFile = path.join(backupDir, 'reviewed', char + '.json');
    const old = fs.existsSync(oldFile) ? JSON.parse(fs.readFileSync(oldFile, 'utf8')) : null;
    const hits = cand?.glyph?.medians?.length ? medianShapeChecks(cand.glyph, entry.sequence).filter(h => STRONG.test(h.rule)).map(h => h.stroke + h.rule) : [];
    const state = !cand ? '没有候选' : cand.status === 'failed' ? '生成失败' : hasProduct && review?.decision === 'automatic_pass' ? '重新自动落盘'
      : review?.rejudged?.source === 'retract' ? (cand.status === 'machine_pass' ? '待人工按 y' : '人工复看（候选仍需复看）') : cand.status === 'machine_pass' ? '候选通过、待落盘' : '仍需复看';
    out.push({char, group: review?.rejudged?.group ?? groupOfChar.get(char) ?? null, state, status: cand?.status ?? null, reasons: cand?.reasons ?? [], cutsChanged: old ? JSON.stringify(old.strokes) !== JSON.stringify(cand?.glyph?.strokes ?? null) : null, hitsBefore: review?.rejudged?.hits ?? [], hitsAfter: hits, blocking: review?.decision === 'needs_review' && !hasProduct ? (cand?.automatic_review?.blocking ?? []) : []});
  }
  const tally = {}; for (const o of out) { const k = o.group + ' ' + o.state; tally[k] = (tally[k] || 0) + 1; }
  console.log(`结果（${out.length} 字）：` + Object.entries(tally).sort().map(([k, v]) => `${k} ${v}`).join('；'));
  console.log(`切法变了 ${out.filter(o => o.cutsChanged).length}、没变 ${out.filter(o => o.cutsChanged === false).length}；强判据命中 改前 ${out.reduce((n, o) => n + o.hitsBefore.length, 0)} 处 → 改后 ${out.reduce((n, o) => n + o.hitsAfter.length, 0)} 处`);
  const left = out.filter(o => o.hitsAfter.length);
  if (left.length) console.log('改后仍命中强判据：' + left.map(o => `${o.char}${o.hitsAfter.join('/')}`).join('　'));
  const fail = out.filter(o => o.state === '生成失败' || o.status === 'failed' || o.state === '没有候选');
  if (fail.length) console.log('失败：' + fail.map(o => o.char + (o.reasons || []).join(',')).join('　'));
  fs.writeFileSync(path.resolve(root, opt('--report')), JSON.stringify({at: new Date().toISOString(), rows: out}, null, 1));
  console.log('明细 ' + opt('--report'));
  process.exit(0);
}
const groupText = {A: '自动通过、没有人工确认；产物命中名形强判据或与存档候选对不上', B: '人工确认过；产物命中名形强判据', C: '人工确认过；验收记录与存档候选对不上', D: '记录是机器复判的 needs_review，产物还在'};
const groups = {A: [], B: [], C: [], D: []}, skipped = {};
const skip = (char, why) => { (skipped[why] ??= []).push(char); };

// 1. 选字
let rows;
if (args.includes('--file')) {
  const chars = [...new Set(fs.readFileSync(path.resolve(root, opt('--file')), 'utf8').split(/\s+/).filter(Boolean).join(''))];
  rows = select(chars);
} else if (args.includes('--select')) {
  const chars = fs.readdirSync(path.join(dir, 'reviewed')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5));
  rows = select(chars);
} else { console.error('用法见文件头：--select 或 --file 必给一个'); process.exit(2); }

function select(chars) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'retract-')), jobs = Math.max(1, Math.min(8, os.cpus().length));
  const t0 = Date.now();
  const all = Array.from({length: jobs}, (_, j) => chars.filter((_, i) => i % jobs === j)).flatMap((list, j) => {
    const inFile = path.join(tmp, `in-${j}.json`), outFile = path.join(tmp, `out-${j}.jsonl`); fs.writeFileSync(inFile, JSON.stringify(list));
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--worker', inFile, outFile, dir], {encoding: 'utf8', maxBuffer: 1 << 28});
    if (r.status !== 0) console.error(`分片 ${j} 失败：${r.stderr.slice(-400)}`);
    return fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  });
  console.log(`选出：${all.length} 个产物，${((Date.now() - t0) / 1000).toFixed(0)} 秒`);
  return all;
}

for (const row of rows) {
  const {char} = row;
  if (row.error) { skip(char, '读不出：' + row.error); continue; }
  if (char === '珌') { skip(char, '部件模板的来源产物'); continue; }
  if (fs.existsSync(path.join(dir, 'bridges', `wenjin-${hexOf(char)}.json`))) { skip(char, '有修桥草稿'); continue; }
  const strong = row.hits?.length;
  if (row.decision === 'automatic_pass' && !row.confirmed) { if (strong || row.mismatch) groups.A.push(row); else skip(char, '自动通过、没人工确认，但强判据不命中、记录与候选一致'); continue; }
  if (row.decision === 'reviewed_pass' || row.confirmed) {
    if (strong) groups.B.push(row); else if (row.mismatch) groups.C.push(row); else skip(char, '人工确认过，强判据不命中、记录与候选一致'); continue;
  }
  if (row.decision === 'needs_review' && !row.confirmed) { groups.D.push(row); continue; }
  skip(char, `记录是 ${row.decision}${row.confirmed ? '（人工确认）' : ''}`);
}
if (args.includes('--sample')) { const n = +opt('--sample', '20'); for (const g of Object.keys(groups)) groups[g] = groups[g].slice(0, n); }
const chosen = Object.values(groups).flat();
console.log(`分组：A 自动通过未确认 ${groups.A.length}（强判据 ${groups.A.filter(r => r.hits.length).length}、对不上 ${groups.A.filter(r => r.mismatch).length}）；B 人工确认且强判据 ${groups.B.length}；C 人工确认且对不上 ${groups.C.length}；D needs_review 有产物 ${groups.D.length}`);
for (const [why, list] of Object.entries(skipped)) console.log(`不选（${why}）${list.length}` + (list.length <= 12 ? `：${list.join('')}` : ''));
const count = g => g.reduce((acc, r) => { for (const h of r.hits) { const k = h.replace(/^\d+/, ''); acc[k] = (acc[k] || 0) + 1; } return acc; }, {});
console.log('强判据命中（按笔）：A ' + JSON.stringify(count(groups.A)) + '；B ' + JSON.stringify(count(groups.B)) + '；D ' + JSON.stringify(count(groups.D)));
fs.writeFileSync(path.join(root, 'data', 'tmp', `retract-${stamp}${apply ? '' : '-dry'}.charList.txt`), chosen.map(r => r.char).join('\n') + '\n');
console.log(`共 ${chosen.length} 字；字表 data/tmp/retract-${stamp}${apply ? '' : '-dry'}.charList.txt` + (chosen.length ? `：${chosen.slice(0, 60).map(r => r.char).join('')}${chosen.length > 60 ? '…' : ''}` : ''));
if (jsonFile) fs.writeFileSync(path.resolve(root, jsonFile), JSON.stringify({at: new Date().toISOString(), apply, groups, skipped}, null, 1));
if (!apply) process.exit(0);

// 2. 撤回
fs.mkdirSync(path.join(backup, 'reviewed'), {recursive: true}); fs.mkdirSync(path.join(backup, 'reviews'), {recursive: true});
fs.mkdirSync(path.dirname(logFile), {recursive: true});
const now = new Date().toISOString();
const groupOf = row => ['A', 'B', 'C', 'D'].find(g => groups[g].includes(row));
let done = 0;
for (const row of chosen) {
  const {char} = row, g = groupOf(row), hex = hexOf(char);
  const review = read(files(char, 'reviews')), product = path.join(dir, 'reviewed', char + '.json');
  fs.copyFileSync(product, path.join(backup, 'reviewed', char + '.json'));
  fs.copyFileSync(files(char, 'reviews'), path.join(backup, 'reviews', hex + '.json'));
  const next = {char, glyph_sha256: review.glyph_sha256, product_sha256: review.product_sha256, revision: review.revision, confirmed_warnings: [],
    decision: 'needs_review', confirmed: false,
    reason: `撤回旧产物、按现在的生成器重新生成后重判（${now.slice(0, 10)}）：${groupText[g]}${row.hits.length ? `；命中 ${row.hits.join('、')}` : ''}${row.mismatch ? `；记录与${row.mismatch}对不上` : ''}${g === 'B' || g === 'C' ? '；原先人工确认过，新候选要人按 y 才重新验收' : '；新候选全过则重新自动落盘'}`,
    updated_at: now,
    rejudged: {criterion: null, verdict: null, suspect_strokes: [], stroke_checks: [], blocking: [], missing_evidence: [], source: g === 'B' || g === 'C' ? 'retract' : 'regenerate', group: g, hits: row.hits, mismatch: row.mismatch, applied_at: now},
    previous: {decision: review.decision, reason: review.reason || '', revision: review.revision, confirmed: review.confirmed === true, updated_at: review.updated_at}};
  const t = files(char, 'reviews') + '.' + process.pid + '.tmp'; fs.writeFileSync(t, JSON.stringify(next, null, 2)); fs.renameSync(t, files(char, 'reviews'));
  fs.rmSync(product);
  const candFile = files(char, 'auto');
  if (fs.existsSync(candFile)) {
    const cand = JSON.parse(fs.readFileSync(candFile, 'utf8'));
    cand.status = 'stale'; cand.reasons = [...new Set([...(cand.reasons ?? []), 'candidate_outdated'])];
    const tc = candFile + '.' + process.pid + '.tmp'; fs.writeFileSync(tc, JSON.stringify(cand)); fs.renameSync(tc, candFile);
  }
  fs.appendFileSync(logFile, JSON.stringify({char, group: g, action: 'retracted', previous_review: review, applied_review: next, at: now}) + '\n');
  done++;
}
console.log(`撤回 ${done} 字：备份在 ${path.relative(root, backup)}，日志 ${path.relative(root, logFile)}；存档候选已标过期。接着跑：node scripts/production/drive.mjs --port <端口> --file data/tmp/retract-${stamp}.charList.txt --retry${dir !== path.join(root, 'data') ? `（带 DATA_DIR=${dir}）` : ''}`);

// 3. 重建（生产同一条路：drive.mjs 在浏览器里量几何、判定，服务端自动落盘）
if (drive) {
  const port = opt('--port', '4410');
  const r = spawnSync(process.execPath, [path.join(root, 'scripts/production/drive.mjs'), '--port', port, '--file', path.join('data', 'tmp', `retract-${stamp}.charList.txt`), '--retry'], {cwd: root, env: {...process.env, ...(dir !== path.join(root, 'data') ? {DATA_DIR: dir} : {}), PORT: port}, stdio: 'inherit', maxBuffer: 1 << 28});
  console.log(`drive 退出码 ${r.status}`);
  // 撤回、重建改了产物的去留和记录的结论：先验索引重建
  if (r.status === 0) { const p2 = spawnSync(process.execPath, [path.join(root, 'scripts/production/build-stroke-priors.mjs'), '--root', root, '--data', dir, '--quiet'], {stdio: ['ignore', 'ignore', 'inherit']}); console.log(p2.status ? `先验索引重建失败（退出码 ${p2.status}）` : '先验索引已重建'); }
  console.log(`出结果：node scripts/production/retract-regenerate-rejudge.mjs --report data/tmp/retract-${stamp}-report.json --backup ${path.relative(root, backup)} --log ${path.relative(root, logFile)} --file data/tmp/retract-${stamp}.charList.txt${dir !== path.join(root, 'data') ? ` --data-dir ${dir}` : ''}`);
}
process.exit(0);
