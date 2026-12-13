// 已验收产物只换中线（OpenSpec recompute-medians-from-outline，能力 accepted-median-refresh）：
// 对字表里每个已验收的字，按笔画轮廓与笔名用新规则重算每一笔的中线（outlineMedianForStroke：横竖贴正、按腿量截面中点、拐角与接头按并笔几何、
// 钩沿自身中心线、圆头尾巴弯到尖），过门禁后写回 data/reviewed（只改 medians），同步验收记录的产物哈希与来源、候选的中线／几何／判定／版本；
// 切分桥、逐笔轮廓、笔序不动。任一门禁不通过的字保留原中线并列入清单；写回前把三份记录备份到可回查的目录；预演只报告不写入。
// 逐字的逻辑在 app/server/median-refresh.mjs（审查页加载时按需刷新走同一个函数）；这里只管字表、备份目录与报告。
//   node scripts/production/refresh-accepted-medians.mjs --file 字表 [--apply] [--backup data/tmp/目录] [--json 报告.json] [--force] [--data-dir 目录]
// 字表：一行一组、连写或一字一行都收。门禁：新中线每个点所在像素覆盖达标、无空笔、长度是原中线的 0.7–1.3 倍（以上在 outlineMedianForStroke 内）、
// 整字栅格测得的缺失／溢出不变、无中线越界点、长度与原中线相差不超过 30%（短笔另许 40 单位）；
// 播放覆盖面积只记在报告里，不再是门禁（OpenSpec median-bridge-witness：并集覆盖对归属错不敏感）；每笔的区域鼓包见证（stroke_witness）按当前轮廓重算并记入报告，
// 只报告、不据此保留——刷新只换中线、不动桥与区域，鼓包是刷新前就有的；
// 自动落盘且未经人工确认的字，重判后不得要求复看或带阻断原因。只读 data/catalog.json 与字体输入，不联网、不起浏览器。
// 候选的 median_refresh 记着规则指纹（中线模块与像素覆盖模块的源码哈希）：指纹相同的字不再重算（已是新中线或上次判为保留），--force 全部重算。
// 珌（部件模板「必」的来源产物）默认跳过：它的哈希被 scripts/radical-transfer-validation/inputs.json 与 data/components/必.json 钉住，刷新后服务端启动校验会报
// 「部件模板未准备或来源已变化」。要刷须加 --template-source，并在同一次改动里重新生成并复核移植输入（prepare → run → 浏览器报告 → check）、更新 必.json 的哈希。
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {canApprove} from '../../app/lib/review-policy.mjs';
import {OUTLINE_MEDIAN_VERSION} from '../../app/lib/bridges/outline-median.mjs';
import {createBridgeStore} from '../../app/server/bridge-store.mjs';
import {generate} from '../../app/lib/production-core.mjs';
import {extract, endpointsFor, validateBridges, mergePieces} from '../../app/lib/bridge-core.mjs';
import {createMedianRefresh} from '../../app/server/median-refresh.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
const opt = (name, d) => args.includes(name) ? args[args.indexOf(name) + 1] : d;
const dir = path.resolve(root, process.env.DATA_DIR ?? opt('--data-dir', 'data')); // --data-dir：在副本上演练写入与回滚（服务端同一约定 DATA_DIR）
const file = opt('--file', null), apply = args.includes('--apply'), force = args.includes('--force'), allowTemplateSource = args.includes('--template-source'), backup = opt('--backup', apply ? path.join('data', 'tmp', 'refresh-medians-' + new Date().toISOString().slice(0, 10).replace(/-/g, '')) : null), jsonOut = opt('--json', null);
if (args.includes('--help') || !file) { console.error('用法：node scripts/production/refresh-accepted-medians.mjs --file 字表 [--apply] [--backup 目录] [--json 报告.json] [--force]'); process.exit(2); }
const ctx = createContext(root, dir), candidates = createCandidates(ctx, {canApprove}), bridge = createBridgeStore(ctx, {generate, extract, endpointsFor, validateBridges, mergePieces});
const refresh = createMedianRefresh({ctx, candidates, bridge, root});
const chars = [...new Set(Array.from(fs.readFileSync(path.resolve(root, file), 'utf8').split(/\s+/).filter(Boolean).join('')))]; // Array.from 按码点取：增补平面的字（𫄨 一类）不能按 UTF-16 码元拆成两半
const report = {version: OUTLINE_MEDIAN_VERSION, rules: refresh.rules, at: new Date().toISOString(), apply, backup, file, force, updated: [], queued: [], kept: [], skipped: [], current: [], strokes: {}};
const backupDir = apply ? path.resolve(root, backup ?? '') : null;
for (const [index, char] of chars.entries()) {
  const row = refresh.refreshChar(char, {apply, at: report.at, backupDir, force, acceptedOnly: true, allowTemplateSource});
  if (row.status === 'updated') { report.updated.push(char); report.strokes[char] = row; }
  else if (row.status === 'queued') { report.queued.push(row); report.strokes[char] = row; }
  else if (row.status === 'kept') report.kept.push(row);
  else if (row.status === 'current') report.current.push(char);
  else report.skipped.push(row);
  // 结果统一在最后打印；处理过程中每 100 字往 stderr 报一次进度，长字表跑起来才看得出在走
  if ((index + 1) % 100 === 0 || index + 1 === chars.length) console.error(`进度 ${index + 1}/${chars.length}`);
}
report.summary = {chars: chars.length, updated: report.updated.length, queued: report.queued.length, kept: report.kept.length, skipped: report.skipped.length, current: report.current.length};
const label = {updated: '可更新', queued: '进复看', kept: '保留', skipped: '跳过', current: '已是新中线'};
for (const k of ['updated', 'queued', 'kept', 'skipped', 'current']) for (const r of report[k]) console.log(`${label[k]}\t${typeof r === 'string' ? r : r.char}\t${typeof r === 'string' ? (report.strokes[r] ? `换 ${report.strokes[r].replaced.length} 笔，覆盖 ${report.strokes[r].uncovered.join('→')}，鼓包 ${report.strokes[r].bulges.length}` : '') : r.reason ?? ''}`);
console.log(JSON.stringify(report.summary), apply ? `已写入；备份在 ${backupDir}` : '（预演，未写入）');
if (jsonOut) { fs.mkdirSync(path.dirname(path.resolve(root, jsonOut)), {recursive: true}); fs.writeFileSync(path.resolve(root, jsonOut), JSON.stringify(report, null, 1)); console.log('报告已写入', jsonOut);
// 产物或记录变了（换了中线、进了复看），先验索引就旧了：重建（loadStrokePriors 缺省不重建，SCRIPT-ISSUES B20261213-先验）。没有变动不重建。
if (apply && (report.updated.length || report.queued.length)) {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts/production/build-stroke-priors.mjs'), '--root', root, '--data', dir, '--quiet'], {stdio: ['ignore', 'ignore', 'inherit']});
  console.log(r.status ? '先验索引重建失败（退出码 ' + r.status + '）' : '先验索引已重建');
} }
