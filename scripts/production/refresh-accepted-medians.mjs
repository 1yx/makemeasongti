// 已验收产物只换中线（OpenSpec recompute-medians-from-outline，能力 accepted-median-refresh）：
// 对字表里每个已验收的字，按笔画轮廓与笔名用新规则重算每一笔的中线（outlineMedianForStroke：横竖贴正、按腿量截面中点、拐角与接头按并笔几何、
// 钩沿自身中心线、圆头尾巴弯到尖），过门禁后写回 data/reviewed（只改 medians），同步验收记录的产物哈希与来源、候选的中线／几何／判定／版本；
// 切分桥、逐笔轮廓、笔序不动。任一门禁不通过的字保留原中线并列入清单；写回前把三份记录备份到可回查的目录；预演只报告不写入。
//   node scripts/production/refresh-accepted-medians.mjs --file 字表 [--apply] [--backup data/tmp/目录] [--json 报告.json]
// 字表：一行一组、连写或一字一行都收。门禁：新中线每个点所在像素覆盖达标、无空笔、长度是原中线的 0.7–1.3 倍（以上在 outlineMedianForStroke 内）、
// 整字栅格测得的缺失／溢出不变、无中线越界点、长度与原中线相差不超过 30%（短笔另许 40 单位）；
// 播放覆盖面积只记在报告里，不再是门禁（OpenSpec median-bridge-witness：并集覆盖对归属错不敏感）；每笔的区域鼓包见证（stroke_witness）按当前轮廓重算并记入报告，
// 只报告、不据此保留——刷新只换中线、不动桥与区域，鼓包是刷新前就有的；
// 自动落盘且未经人工确认的字，重判后不得要求复看或带阻断原因。只读 data/catalog.json 与字体输入，不联网、不起浏览器。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {canApprove} from '../../app/lib/review-policy.mjs';
import {outlineMedianForStroke, OUTLINE_MEDIAN_VERSION, polylineLength, strokeWitnessFor} from '../../app/lib/bridges/outline-median.mjs';
import {resample, distance} from '../../app/lib/bridges/shared.mjs';
import {createBridgeStore} from '../../app/server/bridge-store.mjs';
import {syncRegionDirections} from '../../app/server/candidate-directions.mjs';
import {generate} from '../../app/lib/production-core.mjs';
import {extract, endpointsFor, validateBridges, mergePieces} from '../../app/lib/bridge-core.mjs';
import {measure, rasterize} from '../technical-validation/raster-node.mjs';
import {productSha256} from '../../app/lib/ai-prescreen.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url)), dir = path.join(root, 'data');
const args = process.argv.slice(2);
const opt = (name, d) => args.includes(name) ? args[args.indexOf(name) + 1] : d;
const file = opt('--file', null), apply = args.includes('--apply'), backup = opt('--backup', apply ? path.join('data', 'tmp', 'refresh-medians-' + new Date().toISOString().slice(0, 10).replace(/-/g, '')) : null), jsonOut = opt('--json', null);
if (args.includes('--help') || !file) { console.error('用法：node scripts/production/refresh-accepted-medians.mjs --file 字表 [--apply] [--backup 目录] [--json 报告.json]'); process.exit(2); }
const ctx = createContext(root, dir), candidates = createCandidates(ctx, {canApprove}), bridge = createBridgeStore(ctx, {generate, extract, endpointsFor, validateBridges, mergePieces});
const templateSource = JSON.parse(fs.readFileSync(path.join(root, 'scripts/radical-transfer-validation/inputs.json'), 'utf8')).source.char;
const chars = [...new Set(Array.from(fs.readFileSync(path.resolve(root, file), 'utf8').split(/\s+/).filter(Boolean).join('')))]; // Array.from 按码点取：增补平面的字（𫄨 一类）不能按 UTF-16 码元拆成两半
const report = {version: OUTLINE_MEDIAN_VERSION, at: new Date().toISOString(), apply, backup, file, updated: [], kept: [], skipped: [], strokes: {}};

const gap = (a, b) => { const x = resample(a), y = resample(b); return Math.max(...x.map(p => Math.min(...y.map(q => distance(p, q)))), ...y.map(p => Math.min(...x.map(q => distance(p, q))))); };
for (const char of chars) {
  const hex = char.codePointAt(0).toString(16);
  const reviewed = ctx.read(path.join(dir, 'reviewed', char + '.json')), review = ctx.read(ctx.files(char, 'reviews')), cand = ctx.read(ctx.files(char, 'auto'));
  if (!reviewed || !review || !['reviewed_pass', 'automatic_pass'].includes(review.decision)) { report.skipped.push({char, reason: '没有已验收产物（不在本批处理范围）'}); continue; }
  if (!cand?.glyph || !cand.path) { report.skipped.push({char, reason: '没有存档候选，无法同步'}); continue; }
  // 部件模板的来源产物（必 ← 珌）被移植输入按哈希钉住（scripts/radical-transfer-validation/inputs.json、data/components/必.json、context 启动校验）：
  // 刷新它会改哈希，服务端与脚本一起报「部件模板未准备或来源已变化」。要换它的中线，须重新生成并复核移植输入后再单独处理。
  if (char === templateSource) { report.skipped.push({char, reason: '部件模板的来源产物（移植输入钉住了这一版的哈希），须重新生成并复核移植输入后再刷新'}); continue; }
  const entry = candidates.entry(char);
  if (reviewed.strokes?.length !== entry.count || reviewed.medians?.length !== entry.count) { report.skipped.push({char, reason: `产物笔数 ${reviewed.strokes?.length}／${reviewed.medians?.length} 与目录 ${entry.count} 不符`}); continue; }
  if (JSON.stringify(reviewed) !== JSON.stringify(cand.glyph)) { report.skipped.push({char, reason: '存档候选与冻结产物不一致（先核对再刷新）'}); continue; }
  const features = entry.sequence.map(s => s[0]), strokes = reviewed.strokes, old = reviewed.medians;
  const next = old.slice(), replaced = [], keptStrokes = {}, deviations = {};
  features.forEach((feature, i) => {
    const r = outlineMedianForStroke(strokes[i], feature, old[i]);
    if (r.line) { next[i] = r.line; replaced.push(i + 1); deviations[i + 1] = +gap(old[i], r.line).toFixed(1); }
    else keptStrokes[i + 1] = r.reason;
  });
  const keep = reason => report.kept.push({char, reason, replaced, keptStrokes, deviations});
  if (keptStrokes && Object.keys(keptStrokes).length) { keep(`第 ${Object.keys(keptStrokes).join('、')} 笔新中线未通过：${Object.values(keptStrokes).join('；')}`); continue; }
  const original = rasterize([cand.path], 1024);
  const mOld = measure(strokes, original, old, 1024), mNew = measure(strokes, original, next, 1024);
  if (mNew.missing_px !== mOld.missing_px || mNew.overflow_px !== mOld.overflow_px) { keep(`缺失／溢出变了 ${mOld.missing_px}/${mOld.overflow_px} → ${mNew.missing_px}/${mNew.overflow_px}`); continue; }
  const outside = mNew.strokes.filter(s => s.median_points_outside).length;
  if (outside) { keep(`${outside} 笔新中线有越界点`); continue; }
  const reference = candidates.referenceFor(char)?.medians ?? null;
  // 区域鼓包见证：按当前轮廓重算（桥与区域没变，鼓包是刷新前就有的），只报告不据此保留
  const witness = strokeWitnessFor(strokes, next, entry.sequence);
  const bulges = witness.flatMap((w, i) => (w?.bulges ?? []).map(b => ({stroke: i + 1, ...b})));
  // 同步候选：中线、区域中线下标、区域方向标记、几何里与中线有关的项、来源与版本。
  // 方向标记 reversed[区域] 是修桥区的约定——相对「按当前切分桥重新提取的追踪中线」要不要反转（修桥区每次重新提取后套它定播放方向），
  // 不能按新产物中线算（产物中线已是书写方向，算出来全 false，追踪中线与书写方向相反的笔就都倒着画）：按重新提取的追踪中线取，再把产物中线反着存回区域中线。
  const glyph = {char, strokes, medians: next};
  const candidate = {...cand, glyph};
  const state = bridge.bridgeState(bridge.bridgeInput(char), candidate);
  const synced = syncRegionDirections(candidate, state, reference);
  if (synced.mismatches.length) { keep(`修桥区展示方向与产物中线不一致：第 ${synced.mismatches.join('、')} 笔`); continue; }
  candidate.geometry = {...cand.geometry, median_uncovered_px: mNew.median_uncovered_px, strokes: (cand.geometry.strokes ?? []).map((s, i) => ({...s, median_points: next[i].length, median_points_outside: mNew.strokes[i].median_points_outside}))};
  candidate.median_source = OUTLINE_MEDIAN_VERSION;
  candidate.median_replaced = replaced;
  candidate.median_notes = {};
  candidate.stroke_witness = witness;
  candidate.median_refresh = {version: OUTLINE_MEDIAN_VERSION, at: report.at, strokes: replaced, uncovered: [mOld.median_uncovered_px, mNew.median_uncovered_px], bulges: bulges.length};
  candidate.revision = ctx.revisionFor(candidate);
  // 自动落盘且未经人工确认的字：按当前判据重判，重判后要求复看或带阻断原因的不刷新
  const unconfirmedAuto = review.decision === 'automatic_pass' && !review.confirmed;
  if (unconfirmedAuto || cand.automatic_review) {
    const measurementSource = candidate.measurement_source;
    candidate.measurement_source = 'browser';
    try { candidates.applyReviewGate(candidate); } finally { candidate.measurement_source = measurementSource; }
    if (unconfirmedAuto && (candidate.status !== 'machine_pass' || candidate.automatic_review?.requires_review || candidate.automatic_review?.blocking?.length)) {
      keep(`重判后不再自动通过：${candidate.status}${candidate.automatic_review?.blocking?.length ? ' 阻断 ' + candidate.automatic_review.blocking.join(',') : ''}${candidate.automatic_review?.reasons?.length ? ' 原因 ' + candidate.automatic_review.reasons.join(',') : ''}`);
      continue;
    }
  }
  const row = {char, replaced, deviations, uncovered: [mOld.median_uncovered_px, mNew.median_uncovered_px], bulges, directionsResynced: synced.changed, points: next.map(m => m.length)};
  report.strokes[char] = row;
  if (!apply) { report.updated.push(char); continue; }
  const backupDir = path.resolve(root, backup ?? '');
  for (const [folder, name] of [['reviewed', char + '.json'], ['reviews', hex + '.json'], ['auto', hex + '.json']]) {
    const from = path.join(dir, folder, name); if (!fs.existsSync(from)) continue;
    const to = path.join(backupDir, folder, name); fs.mkdirSync(path.dirname(to), {recursive: true}); fs.copyFileSync(from, to);
  }
  ctx.write(path.join(dir, 'reviewed', char + '.json'), glyph);
  ctx.write(ctx.files(char, 'reviews'), {...review, revision: candidate.revision, glyph_sha256: ctx.hash(JSON.stringify(glyph)), product_sha256: productSha256(candidate), median_refresh: candidate.median_refresh, updated_at: report.at});
  ctx.write(ctx.files(char, 'auto'), candidate);
  report.updated.push(char);
}
report.summary = {chars: chars.length, updated: report.updated.length, kept: report.kept.length, skipped: report.skipped.length};
for (const k of ['updated', 'kept', 'skipped']) for (const r of report[k]) console.log(`${k === 'updated' ? '可更新' : k === 'kept' ? '保留' : '跳过'}\t${typeof r === 'string' ? r : r.char}\t${typeof r === 'string' ? (report.strokes[r] ? `换 ${report.strokes[r].replaced.length} 笔，覆盖 ${report.strokes[r].uncovered.join('→')}，鼓包 ${report.strokes[r].bulges.length}` : '') : r.reason}`);
console.log(JSON.stringify(report.summary), apply ? `已写入；备份在 ${path.resolve(root, backup)}` : '（预演，未写入）');
if (jsonOut) { fs.mkdirSync(path.dirname(path.resolve(root, jsonOut)), {recursive: true}); fs.writeFileSync(path.resolve(root, jsonOut), JSON.stringify(report, null, 1)); console.log('报告已写入', jsonOut); }

