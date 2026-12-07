// 状态索引：派生视图，/api/catalog 读此索引而非 8,131 个完整候选。
// 写路径（generate/check/repair/review）同步维护对应行；外部重写后按 mtime 重载。
import fs from 'node:fs';
import path from 'node:path';
import {aiPrescreenVerdict} from '../lib/ai-prescreen.mjs';

export function createStatusIndex(ctx, {stored, summary, confirmedLeftRen, canApprove}) {
  const {dir, catalog, algorithmHash, catalogHash, read, write, files} = ctx;
  const statusIndexPath = path.join(dir, 'auto-status.json');
  let statusIndex = null, statusIndexMtime = 0;

  function rowFor(char) {
    const s = summary(char);
    const c = stored(char);
    return {s: s.status, r: c?.reasons || [], v: s.review, a: s.accepted, c: s.confirmed, ok: canApprove(c),
      n: c?.glyph?.strokes?.length ?? null, e: c?.expected_count ?? null,
      m: c?.geometry ? [c.geometry.missing_px, c.geometry.overflow_px] : null, meth: c?.method || null,
      ai: aiPrescreenVerdict(c, read(files(char, 'reviews'))), prior: c?.prior?.verdict ?? null};
  }
  function countsOf(rows) {
    const statuses = {}, reviews = {}; let accepted = 0;
    for (const row of Object.values(rows)) {
      statuses[row.s] = (statuses[row.s] || 0) + 1;
      reviews[row.v] = (reviews[row.v] || 0) + 1;
      if (row.a) accepted++;
    }
    return {statuses, reviews, accepted};
  }
  const templateVersion = () => confirmedLeftRen()?.sha256 ?? null;
  function writeStatusIndex(rows) {
    statusIndex = {schema: 2, algorithm_hash: algorithmHash, catalog_hash: catalogHash, left_ren_template: templateVersion(), generated_at: new Date().toISOString(), counts: countsOf(rows), rows};
    write(statusIndexPath, statusIndex);
    statusIndexMtime = fs.statSync(statusIndexPath).mtimeMs;
  }
  function loadStatusIndex(force = false) {
    if (!force && statusIndex && (statusIndex.left_ren_template ?? null) === templateVersion()) {
      try { if (fs.statSync(statusIndexPath).mtimeMs === statusIndexMtime) return statusIndex; } catch {}
    }
    const raw = read(statusIndexPath);
    if (raw && raw.schema === 2 && raw.algorithm_hash === algorithmHash && raw.catalog_hash === catalogHash && (raw.left_ren_template ?? null) === templateVersion()) {
      statusIndex = raw; statusIndexMtime = fs.statSync(statusIndexPath).mtimeMs; return statusIndex;
    }
    const rows = {};
    for (const char of Object.keys(catalog.characters)) {
      if (fs.existsSync(files(char, 'auto'))) rows[char] = rowFor(char);
    }
    writeStatusIndex(rows);
    return statusIndex;
  }
  function updateStatusIndex(char) {
    const index = loadStatusIndex();
    const rows = {...index.rows};
    rows[char] = rowFor(char);
    writeStatusIndex(rows);
  }
  // rowFor 也交给 scripts/production/status.mjs --check 用，校验与写出同一口径。
  return {loadStatusIndex, updateStatusIndex, rowFor};
}
