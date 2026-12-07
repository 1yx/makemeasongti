// 状态索引工具：从原始 JSON 文件重建 data/auto-status.json（schema 2），
// 或校验现有索引与文件是否一致。索引是 /api/catalog 的派生视图，
// 事实源仍是 data／auto／reviews／reviewed 文件。
// 重建与校验都走服务端同一套 app/server/status-index.mjs（rowFor／writeStatusIndex），
// 写出的文件与服务端在每次判定后重写的格式、键集完全一致（ctx.write：缩进 2），
// 按分级与失败原因的统计只打印到终端、不落盘。
//   重建：node scripts/production/status.mjs
//   校验：node scripts/production/status.mjs --check
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {createStatusIndex} from '../../app/server/status-index.mjs';
import {canApprove} from '../../app/lib/review-policy.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = path.join(root, 'data');
const ctx = createContext(root, dir);
const {catalog, files} = ctx;
const {stored, summary, confirmedLeftRen} = createCandidates(ctx, {canApprove});
const statusIndex = createStatusIndex(ctx, {stored, summary, confirmedLeftRen, canApprove});
const indexPath = path.join(dir, 'auto-status.json');
const hasCandidate = char => fs.existsSync(files(char, 'auto'));

// 终端统计：与服务端 countsOf 同口径的 statuses／reviews／accepted，另按分级与失败原因细分。
function report(rows) {
  const statuses = {}, reviews = {}, by_tier = {}, reasons = {}; let accepted = 0;
  for (const [char, row] of Object.entries(rows)) {
    statuses[row.s] = (statuses[row.s] || 0) + 1;
    reviews[row.v] = (reviews[row.v] || 0) + 1;
    if (row.a) accepted++;
    const tier = catalog.characters[char].tier || 0;
    by_tier[tier] = by_tier[tier] || {total: 0, accepted: 0};
    by_tier[tier].total++; if (row.a) by_tier[tier].accepted++;
    for (const reason of row.r) reasons[reason] = (reasons[reason] || 0) + 1;
    if (row.meth) reasons['method:' + row.meth] = (reasons['method:' + row.meth] || 0) + 1;
  }
  return {statuses, reviews, accepted, by_tier, failure_reasons: reasons};
}

if (process.argv.includes('--check')) {
  const existing = ctx.read(indexPath);
  const rows = {};
  for (const char of Object.keys(catalog.characters)) if (hasCandidate(char)) rows[char] = statusIndex.rowFor(char);
  let mismatched = 0;
  for (const [char, row] of Object.entries(rows)) if (JSON.stringify(existing.rows?.[char]) !== JSON.stringify(row)) mismatched++;
  const extra = Object.keys(existing.rows || {}).filter(c => !rows[c]).length;
  console.log(JSON.stringify({chars_in_files: Object.keys(rows).length, chars_in_index: Object.keys(existing.rows || {}).length, mismatched, extra, consistent: !mismatched && !extra}));
  if (mismatched || extra) process.exitCode = 1;
} else {
  // loadStatusIndex(true)：忽略现有文件，按全部有候选的字重算每一行，再用服务端的 writeStatusIndex 写出。
  const index = statusIndex.loadStatusIndex(true);
  console.log(JSON.stringify({written: 'data/auto-status.json', chars: Object.keys(index.rows).length, ...report(index.rows)}));
}
