// 已登记逐笔先验的前向抽样评估（评估集＝当前积压，标签＝人在快速审查页按的 y／n）。
//   node scripts/production/sample-stroke-priors.mjs --run @字表 [--shard i/n --out 结果.jsonl]   对字表逐字核对（只读 data/，已验收的跳过）
//   node scripts/production/sample-stroke-priors.mjs --sample [--results 结果.jsonl …] [--sizes 300,300,100] [--seed 20261205]
//       按结论分层等距抽样（只抽未过期的候选），写字清单与 sampling.md（快速审查页链接）
//   node scripts/production/sample-stroke-priors.mjs --images   给抽样里需要新判的字出审图页到 data/ai-screen；已有判断仍对得上图的沿用
//   node scripts/production/sample-stroke-priors.mjs --score    按「人判的图＝现在的图」绑定，算放行精度、各层错字率与拦下召回，写 evaluation.md
// 人工判定只认 human-review.json 里图片哈希与当前 PNG 一致的记录；从不改人工字段。
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {charlist, read, autoFile, fontFile, codeOf, catalog} from '../candidate-inspection/lib.mjs';
import {loadStrokePriors, verifyStrokePrior} from '../../app/lib/stroke-prior.mjs';
import {reviewPageHtml, reviewPagePng, junctionWindows} from '../candidate-inspection/review-page.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args[i + 1]; };
const mode = ['--run', '--sample', '--images', '--score'].find(name => args.includes(name));
if (!mode) throw Error('用法见文件头：--run／--sample／--images／--score');
const sha = value => createHash('sha256').update(value).digest('hex');
const code = char => char.codePointAt(0).toString(16);
const changeDir = path.join(root, 'openspec/changes/verify-strokes-against-registered-priors');
const sampleFile = path.join(root, 'data/tmp/prior-sample.json');
const humanFile = path.join(root, 'data/ai-screen/human-review.json');
const imageFile = char => path.join(root, 'data/ai-screen', code(char) + '.png');
const priors = loadStrokePriors(path.join(root, 'data'), {root, rebuild: false});

if (mode === '--run') {
  const {chars} = charlist(args.filter(a => a.startsWith('@') || (!a.startsWith('--') && !['--shard', '--out'].includes(args[args.indexOf(a) - 1]))));
  const [shard, count] = (option('--shard', '0/1')).split('/').map(Number);
  const outFile = path.resolve(root, option('--out', `data/tmp/prior-run-${Date.now()}.jsonl`));
  if (!priors) throw Error('先验索引缺失：先运行 node scripts/production/build-stroke-priors.mjs');
  fs.writeFileSync(outFile, '');
  let done = 0;
  chars.forEach((char, i) => {
    if (i % count !== shard) return;
    const review = read(`data/reviews/${code(char)}.json`);
    if (review && ['reviewed_pass', 'automatic_pass'].includes(review.decision)) return;
    const candidate = read(autoFile(char));
    const input = read(fontFile(char));
    if (!candidate?.glyph?.strokes?.length || !input?.path) { fs.appendFileSync(outFile, JSON.stringify({char, verdict: 'error', error: '没有候选或原生轮廓'}) + '\n'); return; }
    const result = verifyStrokePrior({char, glyph: candidate.glyph, sequence: candidate.sequence ?? catalog.characters[char].sequence, catalog, outline: input.path, priors, guide: candidate.guide ?? null});
    fs.appendFileSync(outFile, JSON.stringify({char, tier: catalog.characters[char].tier, stale: (candidate.reasons || []).includes('candidate_outdated'), status: candidate.status, msecs: result.msecs,
      verdict: result.verdict, index_sha256: result.index_sha256, params_sha256: result.params_sha256, glyph_sha256: result.glyph_sha256,
      strokes: result.strokes.filter(s => s.verdict !== 'ok').map(s => ({stroke: s.stroke, feature: s.feature, verdict: s.verdict, component: s.component, missing: s.missing, foreign: s.foreign, median: s.median, raw: s.raw})),
      groups: result.groups.map(g => ({component: g.component, depth: g.depth, strokes: g.strokes, instance: g.instance ? {char: g.instance.char, strokes: g.instance.strokes} : null, quality: g.quality, trusted: g.trusted, source: g.source, transform: g.transform}))}) + '\n');
    done++;
  });
  console.log(`shard ${shard}/${count}：${done} 字 → ${path.relative(root, outFile)}`);
}

if (mode === '--sample') {
  const files = (option('--results', '') || '').split(',').map(f => f.trim()).filter(Boolean);
  if (!files.length) throw Error('需要 --results 结果.jsonl（可逗号分隔）');
  const rows = files.flatMap(file => fs.readFileSync(path.resolve(root, file), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)));
  const usable = rows.filter(row => row.verdict !== 'error' && !row.stale && row.status !== 'failed');
  const sizes = (option('--sizes', '300,300,100')).split(',').map(Number);
  let seed = Number(option('--seed', 20261205));
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const strata = {};
  for (const [verdict, size] of [['pass', sizes[0]], ['fail', sizes[1]], ['partial', sizes[2]]]) {
    const pool = usable.filter(row => row.verdict === verdict);
    const picked = [], target = Math.min(size, pool.length);
    while (picked.length < target) picked.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
    strata[verdict] = {population: pool.length + picked.length, sample: picked.map(row => row.char)};
  }
  const byTier = {};
  for (const row of usable) { const key = `${row.verdict}${row.tier}`; byTier[key] = (byTier[key] || 0) + 1; }
  fs.mkdirSync(path.join(root, 'data/tmp'), {recursive: true});
  for (const [verdict, {sample}] of Object.entries(strata)) fs.writeFileSync(path.join(root, `data/tmp/prior-sample-${verdict}.charList.txt`), sample.join(''));
  fs.writeFileSync(sampleFile, JSON.stringify({seed: Number(option('--seed', 20261205)), generated_at: new Date().toISOString(), results: files, index_sha256: rows[0]?.index_sha256, params_sha256: rows[0]?.params_sha256,
    strata: Object.fromEntries(Object.entries(strata).map(([verdict, {population, sample}]) => [verdict, {population, sample}])),
    verdicts: Object.fromEntries(usable.map(row => [row.char, row.verdict]))}, null, 1));
  const link = chars => `http://127.0.0.1:4410/#/quick-review?charList=${encodeURIComponent(chars.join(''))}`;
  const lines = ['# 先验前向抽样', '', `索引 ${(rows[0]?.index_sha256 || '').slice(0, 12)}，参数 ${(rows[0]?.params_sha256 || '').slice(0, 12)}；核对了 ${rows.length} 字（过期 ${rows.filter(r => r.stale).length} 字不进抽样）。`, '',
    '| 结论 | 积压字数 | 抽样 |', '|---|---|---|',
    ...Object.entries(strata).map(([verdict, {population, sample}]) => `| ${verdict} | ${population} | ${sample.length} |`), '',
    '## 快速审查页链接（每 100 字一段，按 pass／fail／partial 顺序）', ''];
  for (const [verdict, {sample}] of Object.entries(strata)) for (let i = 0; i < sample.length; i += 100) lines.push(`- ${verdict} ${i + 1}–${Math.min(i + 100, sample.length)}：${link(sample.slice(i, i + 100))}`);
  lines.push('', '清单：`data/tmp/prior-sample-{pass,fail,partial}.charList.txt`，抽样记录 `data/tmp/prior-sample.json`。出图：`node scripts/production/sample-stroke-priors.mjs --images`。', '');
  fs.mkdirSync(changeDir, {recursive: true});
  fs.writeFileSync(path.join(changeDir, 'sampling.md'), lines.join('\n'));
  console.log(lines.slice(0, 12).join('\n'));
}

if (mode === '--images') {
  const sample = JSON.parse(fs.readFileSync(sampleFile, 'utf8'));
  const human = read('data/ai-screen/human-review.json')?.reviews || {};
  const {chromium} = await import('playwright');
  const browser = await chromium.launch();
  const made = [], kept = [], skipped = [];
  try {
    const page = await browser.newPage();
    for (const {sample: chars} of Object.values(sample.strata)) for (const char of chars) {
      const candidate = read(autoFile(char)), input = read(fontFile(char));
      if (!candidate?.glyph?.strokes?.length || !input?.path || (candidate.reasons || []).includes('candidate_outdated')) { skipped.push(char); continue; }
      const entry = human[char], existing = imageFile(char);
      // 已有判断且图没变（记录的图片哈希＝现在的 PNG；候选文件在那次判定之后没再写过）就沿用。
      if (entry?.decision && fs.existsSync(existing) && entry.image_sha256 === sha(fs.readFileSync(existing)) && fs.statSync(path.join(root, autoFile(char))).mtimeMs <= Date.parse(entry.at) + 1000) { kept.push(char); continue; }
      const windows = junctionWindows(candidate, input);
      await reviewPagePng(page, reviewPageHtml(candidate, input, windows), existing);
      made.push(char);
    }
  } finally { await browser.close(); }
  sample.images = {made, kept, skipped, at: new Date().toISOString()};
  fs.writeFileSync(sampleFile, JSON.stringify(sample, null, 1));
  console.log(`出图 ${made.length} 字，沿用已有判断 ${kept.length} 字，跳过（过期或缺候选）${skipped.length} 字`);
  if (skipped.length) console.log('跳过：' + skipped.join(''));
}

if (mode === '--score') {
  const sample = JSON.parse(fs.readFileSync(sampleFile, 'utf8'));
  const human = read('data/ai-screen/human-review.json')?.reviews || {};
  const wilson = (k, n, z = 1.96) => { if (!n) return [null, null]; const p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d; return [Math.max(0, c - h), Math.min(1, c + h)]; };
  const pct = v => v === null ? '-' : (100 * v).toFixed(1) + '%';
  // 人在审查页按的 y／n 也算（reviewed_pass＝y；人工写入的 needs_review＝n），条件是验收记录绑的中线哈希等于核对时的产物哈希。
  const judged = {};
  for (const file of (sample.results || [])) for (const line of fs.readFileSync(path.resolve(root, file), 'utf8').split('\n').filter(Boolean)) { const r = JSON.parse(line); if (r.glyph_sha256) judged[r.char] = r.glyph_sha256; }
  const humanVerdict = char => {
    const entry = human[char];
    if (entry?.decision && fs.existsSync(imageFile(char)) && entry.image_sha256 === sha(fs.readFileSync(imageFile(char)))) return entry.decision === 'pass' ? 'y' : 'n';
    const review = read(`data/reviews/${code(char)}.json`);
    if (!review?.decision || review.rejudged || /^历史复判/.test(review.reason || '') || review.glyph_sha256 !== judged[char]) return null;
    if (review.decision === 'reviewed_pass') return 'y';
    if (review.decision === 'needs_review') return 'n';
    return null;
  };
  const table = {};
  for (const [verdict, {population, sample: chars}] of Object.entries(sample.strata)) {
    const row = {population, sampled: chars.length, judged: 0, y: 0, n: 0, pending: []};
    for (const char of chars) {
      const verdict = humanVerdict(char);
      if (!verdict) { row.pending.push(char); continue; }
      row.judged++; if (verdict === 'y') row.y++; else row.n++;
    }
    table[verdict] = row;
  }
  // 放行精度＝pass 层里人按 y 的比例；各层错字率＝人按 n 的比例；拦下召回＝没被放行的错字／全部错字（按各层字数加权）。
  const wrongRate = verdict => table[verdict].judged ? table[verdict].n / table[verdict].judged : null;
  const wrongOf = verdict => (wrongRate(verdict) ?? 0) * table[verdict].population;
  const caught = wrongOf('fail') + wrongOf('partial'), totalWrong = caught + wrongOf('pass');
  const recall = totalWrong ? caught / totalWrong : null;
  const precision = table.pass.judged ? table.pass.y / table.pass.judged : null;
  const [plo, phi] = wilson(table.pass.y, table.pass.judged), [rlo, rhi] = wilson(Math.round(caught), Math.round(totalWrong));
  const lines = ['# 先验前向抽样结果', '', `抽样 ${new Date(sample.generated_at).toISOString().slice(0, 16)}，索引 ${(sample.index_sha256 || '').slice(0, 12)}；出图 ${(sample.images?.made || []).length}、沿用 ${(sample.images?.kept || []).length}。只统计人判的图与现在的 PNG 一致的记录。`, '',
    '| 层 | 积压 | 抽样 | 已判 | y | n | 人判错字率 |', '|---|---|---|---|---|---|---|',
    ...Object.entries(table).map(([verdict, row]) => `| ${verdict} | ${row.population} | ${row.sampled} | ${row.judged} | ${row.y} | ${row.n} | ${pct(wrongRate(verdict))} |`), '',
    `放行精度（pass 层人按 y）${pct(precision)}，95% 区间 ${pct(plo)}–${pct(phi)}；拦下召回 ${pct(recall)}，95% 区间 ${pct(rlo)}–${pct(rhi)}（按各层积压字数加权估算）。`, '',
    `门槛：精度 ≥99% 且召回 ≥80%。${precision !== null && recall !== null && precision >= 0.99 && recall >= 0.8 ? '达标，可切 enforce。' : '未达标（或样本未判完）：保持 off／report。'}`, '',
    `未判完：${Object.values(table).reduce((sum, row) => sum + row.pending.length, 0)} 字。`, '',
    '顺序判 pass 层即可：前 N 个里出现 n 就停——n＝1 时精度的 95% 上界约 3／N（40 张里 1 个 n 约 7%），不到 99% 就不必再判。', ''];
  fs.mkdirSync(changeDir, {recursive: true});
  fs.writeFileSync(path.join(changeDir, 'evaluation.md'), lines.join('\n'));
  console.log(lines.slice(0, 12).join('\n'));
}
