// 旧修桥草稿的分类与迁移：2026-12-01 之前自动抹平（/api/repair 的 pixel_boundary_correction／preserve_native_cuts）会落修桥草稿，
// 草稿一在，候选就固定为 saved_bridges，饥→饣 这类部件来源更新被挡住（SCRIPT-ISSUES「审查页『抹平合成差异』脚本版会生成草稿」）。
// 现在自动修正走 scripts/technical-validation/automatic-repair.js 的 automaticRepairBody，不再写草稿；这里只处理历史草稿。
//   node scripts/production/automatic-repair-drafts.mjs            # 只读：按字列出三类与待核清单，不改任何文件
//   node scripts/production/automatic-repair-drafts.mjs --apply    # 把「纯自动来源」草稿转成派生产物：整份追加到 wenjin-<hex>-discarded.jsonl（action=automatic_draft_converted）后删除；候选文件不动
// 分类只认证据，不猜：repair.method 在自动方法列表里、没有 extra_endpoints／median_overrides、整份指纹与已核对的自动抹平快照一致且没有编辑记录，才算纯自动；
// 页面保存（bridgeWrite）不带 repair 字段，所以 repair 还在本身就说明之后没有再经页面保存。来源不明的旧草稿（没有 repair）一律保留并列出待核。
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {AUTOMATIC_REPAIR_METHODS} from '../technical-validation/automatic-repair.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

const provenance = JSON.parse(fs.readFileSync(new URL('./automatic-repair-provenance.json',import.meta.url),'utf8'));

export function classifyDraft(draft, {logEntries = []} = {}) {
  if (!draft || typeof draft !== 'object') return {kind: 'unknown', reasons: ['草稿为空']};
  const reasons = [];
  if (!draft.repair || !AUTOMATIC_REPAIR_METHODS.includes(draft.repair.method)) return {kind: 'unknown', reasons: ['没有自动修正记录（repair.method），来源不明']};
  if (Array.isArray(draft.extra_endpoints) && draft.extra_endpoints.length) reasons.push('有构造端点 extra_endpoints（人工）');
  if (draft.median_overrides && Object.keys(draft.median_overrides).length) reasons.push('有整笔中线覆盖 median_overrides（人工）');
  if (logEntries.length) reasons.push('有编辑历史，自动抹平可能继承人工桥或笔序');
  if (reasons.length) return {kind: 'manual', reasons};
  // The batch receipt and the archived full snapshot together establish provenance.
  const digest = createHash('sha256').update(JSON.stringify(draft)).digest('hex');
  const batch = provenance.find(record => record.snapshots[draft.char] === digest);
  if (batch) return {kind:'automatic', reasons:[batch.source]};
  return {kind: 'unknown', reasons: ['缺少整份草稿自动生成的来源证据']};
}

export function listDrafts(dir = process.env.DATA_DIR || path.join(root, 'data')) {
  const folder = path.join(dir, 'bridges');
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder).filter(f => /^wenjin-[0-9a-f]+\.json$/.test(f)).sort().map(file => {
    const code = file.slice(7, -5);
    let draft = null, error = null;
    try {draft = JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8'));} catch (e) {error = e.message;}
    const logFile = path.join(folder, `wenjin-${code}-log.jsonl`);
    const logEntries = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).flatMap(line => {try {return [JSON.parse(line)];} catch {return [{action: 'unreadable'}];}}) : [];
    const char = draft?.char ?? String.fromCodePoint(parseInt(code, 16));
    return {char, code, file: path.join(folder, file), draft, error, classification: classifyDraft(draft, {logEntries})};
  });
}

// 迁移一份「纯自动来源」草稿：先整份追加到 -discarded.jsonl（需要时可找回），再删文件。分类不是 automatic 时抛错，不动文件。
export function convertDraft(dir, item, now = new Date().toISOString()) {
  if (item.classification.kind !== 'automatic') throw Error(`${item.char} 不是纯自动来源草稿（${item.classification.reasons.join('；')}），保留`);
  const current = JSON.parse(fs.readFileSync(item.file, 'utf8'));
  if (JSON.stringify(current) !== JSON.stringify(item.draft)) throw Error('草稿已变化，请重新分类');
  const discarded = path.join(dir, 'bridges', `wenjin-${item.code}-discarded.jsonl`);
  fs.appendFileSync(discarded, JSON.stringify({ts: now, action: 'automatic_draft_converted', draft: item.draft, reasons: item.classification.reasons}) + '\n');
  fs.unlinkSync(item.file);
  return discarded;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const apply = process.argv.includes('--apply');
  const items = listDrafts();
  const groups = {automatic: [], manual: [], unknown: []};
  for (const item of items) groups[item.classification.kind].push(item);
  for (const [kind, label] of [['automatic', '纯自动来源（可转为派生产物）'], ['manual', '人工改过（保留）'], ['unknown', '来源不明（保留，待核）']])
    console.log(`${label} ${groups[kind].length} 字：${groups[kind].map(i => i.char).join('')}`);
  for (const item of [...groups.manual, ...groups.unknown]) console.log(`  ${item.char}\t${item.classification.kind}\t${item.classification.reasons.join('；')}`);
  if (apply) {
    const converted = [], failed = [];
    for (const item of groups.automatic) {try {convertDraft(process.env.DATA_DIR || path.join(root, 'data'), item); converted.push(item.char);} catch (e) {failed.push(`${item.char}: ${e.message}`);}}
    console.log(`已转换 ${converted.length} 字：${converted.join('')}${failed.length ? `\n失败 ${failed.length}：${failed.join('｜')}` : ''}`);
  } else if (groups.automatic.length) console.log('（只读；加 --apply 才转换纯自动来源草稿）');
}
