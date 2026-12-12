// 按新候选重判（用户 2026-12-13 定）：已验收字是 automatic_pass 且没有人工确认、存档候选在那之后被重建过（修订号或产物哈希与验收记录对不上）的，
// 以存档候选为准重判——验收记录改成 needs_review（confirmed=false，带新候选的修订号、产物哈希、原因与可疑笔号，rejudged 记来源是候选），
// 旧的自动通过整份留在应用日志里（previous_review）；data/reviewed 里的旧产物移到备份目录（accepted() 早已不认它，只是文件还在）。
// 之后这些字与普通未验收字一样：页面按新候选审查，通过了按 y 即重新验收。
//   node scripts/production/requeue-by-candidate.mjs --file 字表 [--apply] [--backup 目录] [--log 日志.jsonl]
//   字表：一行一组、连写或一字一行都收。预演只报告不写入。
// 不碰：人工确认过的（reviewed_pass 或 confirmed）、记录与候选本来就一致的、没有存档候选的。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {productSha256} from '../../app/lib/ai-prescreen.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
const opt = (name, d) => args.includes(name) ? args[args.indexOf(name) + 1] : d;
const dir = path.resolve(root, process.env.DATA_DIR ?? opt('--data-dir', 'data'));
const apply = args.includes('--apply');
const file = opt('--file', null);
if (!file) { console.error('用法：node scripts/production/requeue-by-candidate.mjs --file 字表 [--apply] [--backup 目录] [--log 日志.jsonl]'); process.exit(2); }
const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const backup = apply ? path.resolve(root, opt('--backup', path.join('data', 'tmp', `requeue-by-candidate-${stamp}`))) : null;
const logFile = path.resolve(root, opt('--log', `data/tmp/requeue-by-candidate-${stamp}.jsonl`));
if (apply && !logFile.startsWith(path.join(root, 'data') + path.sep) && !logFile.startsWith(path.join(root, 'scripts') + path.sep)) throw Error('日志须写在 data/ 或 scripts/ 内');

const ctx = createContext(root, dir);
const {catalog, hash, read, files} = ctx;
const chars = [...new Set(fs.readFileSync(path.resolve(root, file), 'utf8').split(/\s+/).filter(Boolean).join(''))];
const now = new Date().toISOString();
const counts = {requeued: 0, skipped: 0}, reasons = {};
const skip = (char, reason) => { counts.skipped++; reasons[reason] = (reasons[reason] || 0) + 1; console.log(`跳过\t${char}\t${reason}`); };
if (apply) { fs.mkdirSync(path.dirname(logFile), {recursive: true}); fs.mkdirSync(path.join(backup, 'reviewed'), {recursive: true}); fs.mkdirSync(path.join(backup, 'reviews'), {recursive: true}); }
for (const char of chars) {
  if (!catalog.characters[char]) { skip(char, '目录里没有这个字'); continue; }
  const hex = char.codePointAt(0).toString(16);
  const review = read(files(char, 'reviews'));
  if (!review) { skip(char, '没有验收记录'); continue; }
  if (review.decision !== 'automatic_pass') { skip(char, `验收记录是 ${review.decision}`); continue; }
  if (review.confirmed === true) { skip(char, '人工确认过'); continue; }
  const candFile = path.join(ctx.candidateDir, hex + '.json');
  const cand = fs.existsSync(candFile) ? JSON.parse(fs.readFileSync(candFile, 'utf8')) : null;
  if (!cand?.glyph?.strokes?.length) { skip(char, '没有存档候选'); continue; }
  if (review.revision === cand.revision && review.glyph_sha256 === hash(JSON.stringify(cand.glyph)) && (!review.product_sha256 || review.product_sha256 === productSha256(cand))) { skip(char, '记录与候选一致'); continue; }
  const judgment = cand.automatic_review ?? {};
  const signals = [...(cand.reasons ?? [])];
  if ((judgment.suspect_strokes ?? cand.suspect_strokes ?? []).length) signals.push(`可疑笔号 ${(judgment.suspect_strokes ?? cand.suspect_strokes).join('、')}`);
  const checks = (judgment.stroke_checks ?? []).filter(c => c.confidence !== 'insufficient');
  if (checks.length) signals.push(`逐笔检查：${checks.map(c => `第 ${c.stroke} 笔${c.rule}`).join('；')}`);
  const status = cand.status ?? 'needs_review';
  console.log(`${apply ? '重判' : '可重判'}\t${char}\t记录 ${String(review.revision).slice(0, 8)} → 候选 ${String(cand.revision).slice(0, 8)}（${status}）：${signals.join('；') || '—'}`);
  if (!apply) { counts.requeued++; continue; }
  const next = {char, glyph_sha256: hash(JSON.stringify(cand.glyph)), product_sha256: productSha256(cand), confirmed_warnings: [], revision: cand.revision,
    decision: 'needs_review', reason: `按新候选重判（${now.slice(0, 10)}）：存档候选 ${status}${signals.length ? '：' + signals.join('；') : ''}`, confirmed: false, updated_at: now,
    rejudged: {criterion: judgment.criterion ?? null, verdict: status, suspect_strokes: judgment.suspect_strokes ?? cand.suspect_strokes ?? [], stroke_checks: judgment.stroke_checks ?? [], blocking: cand.reasons ?? [], missing_evidence: [], source: 'candidate', applied_at: now},
    previous: {decision: review.decision, revision: review.revision, glyph_sha256: review.glyph_sha256, updated_at: review.updated_at}};
  const t = files(char, 'reviews') + '.' + process.pid + '.tmp';
  fs.writeFileSync(t, JSON.stringify(next, null, 2)); fs.renameSync(t, files(char, 'reviews'));
  fs.copyFileSync(files(char, 'reviews'), path.join(backup, 'reviews', hex + '.json'));
  const product = path.join(dir, 'reviewed', char + '.json');
  let moved = false;
  if (fs.existsSync(product)) { fs.copyFileSync(product, path.join(backup, 'reviewed', char + '.json')); fs.rmSync(product); moved = true; }
  fs.appendFileSync(logFile, JSON.stringify({char, action: 'requeued', previous_review: review, applied_review: next, product_removed: moved, at: now}) + '\n');
  counts.requeued++;
}
console.log(`${apply ? '应用' : '预演'}：${chars.length} 字，重判 ${counts.requeued}、跳过 ${counts.skipped} ${JSON.stringify(reasons)}。${apply ? `备份在 ${path.relative(root, backup)}，日志 ${path.relative(root, logFile)}；请运行 node scripts/production/status.mjs 重建状态索引，走势索引按这份字表增量更新。` : ''}`);
