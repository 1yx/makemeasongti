// 按审查页同样的流程重建并检查一个字：/api/generate（默认路径）→ 页面同款栅格测量 → /api/check → 自动贴边 /api/repair →
// 原始轮廓复测 → 需要时 /api/generate retry（deep+semantic）→ 再测。等同用户在页面上打开这个字，但不按 y／n。
//   node scripts/candidate-inspection/regen.mjs 字 [字…] [--force] [--retry] [--template 来源:来源槽:目标槽]
// 已验收的字不带 --force 时原样返回；--force 只对未验收字强制重建（已验收字服务端仍会原样返回）。
// --retry：首次生成就走深度＋语义路径（同页面「深度重试」），用于默认路径只剩软原因、不会自动升级的字；
// --template：指定部件来源（来源字:来源槽:目标槽，槽为 null 表示整字），只带这一条模板、不带自动模板；有草稿时服务端跳过。
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {chromium} from 'playwright';
import {root, parseArgs, API, api} from './lib.mjs';
import {automaticRepairBody} from '../../scripts/technical-validation/automatic-repair.js';

const require = createRequire(path.join(root, 'app/web/package.json'));
const STRUCTURAL = ['stroke_count_mismatch', 'extraction_error', 'crossing_misassigned', 'composite_difference', 'fragmented_strokes', 'median_points_outside'];
const {chars, options} = parseArgs(process.argv.slice(2), {flagOptions: ['--force', '--retry'], valueOptions: ['--template']});
if (!chars.length) throw Error('用法：node scripts/candidate-inspection/regen.mjs 字 [字…] [--force] [--retry] [--template 来源:来源槽:目标槽]');
const template = options.template ? (([source, slot, targetSlot]) => ({componentSource: source, componentSlot: slot === 'null' || slot === undefined ? null : Number(slot), targetSlot: targetSlot === 'null' || targetSlot === undefined ? null : Number(targetSlot)}))(options.template.split(':')) : null;
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route('http://geometry.test/**', route => {
    const name = new URL(route.request().url()).pathname;
    const file = name === '/' ? null : path.join(root, 'scripts/technical-validation', name);
    if (!file) return route.fulfill({contentType: 'text/html', body: '<!doctype html><title>geometry</title>'});
    try { return route.fulfill({path: file, contentType: 'text/javascript'}); } catch { return route.fulfill({status: 404}); }
  });
  await page.goto('http://geometry.test/');
  const measure = candidate => page.evaluate(async candidate => {
    const geometry = await import('/geometry.js');
    const original = geometry.rasterize([candidate.path], 1024);
    const medians = candidate.glyph.medians.map(m => m || []);
    const metrics = geometry.measure(candidate.glyph.strokes, original, medians, 1024);
    const boundary = geometry.transferBoundary(candidate, original, metrics);
    const restored = metrics.missing_px > 3 || metrics.overflow_px > 3 ? geometry.measure(candidate.order.map(i => candidate.raw[i]), original, medians, 1024) : null;
    return {metrics, boundary, restored};
  }, candidate);
  for (const char of chars) {
    let c = await api('/api/generate', {char, force: options.force === true, ...(options.retry ? {retry: true} : {}), ...(template || {})});
    const steps = [];
    for (let round = 0; round < 3 && c.status !== 'failed' && !c.accepted; round++) {
      if (c.geometry && c.status !== 'awaiting_geometry') break;
      const {metrics, boundary, restored} = await measure(c);
      const measuredRevision = c.revision;
      c = await api('/api/check', {char, revision: measuredRevision, metrics});
      if (c.revision !== measuredRevision) { round--; continue; }
      steps.push(`check:${c.status}`);
      if (boundary) {
        try { c = await api('/api/repair', {char, revision: c.revision, metrics: boundary.metrics, patches: boundary.patches, medians: boundary.medians, automaticBoundary: true}); steps.push('repair:boundary'); } catch (error) { steps.push('repair:跳过'); }
      }
      const current = c.geometry ?? metrics;
      if (restored && restored.missing_px <= current.missing_px && restored.overflow_px <= current.overflow_px && restored.missing_px + restored.overflow_px < current.missing_px + current.overflow_px
        && restored.missing_px <= 3 && restored.overflow_px <= 3 && !restored.empty_strokes.length && !restored.fragmented_strokes.length && restored.strokes.every(s => !s.median_points_outside)) {
        // 与页面同款：自动修正不落草稿（automaticRepairBody），免得重建脚本把候选固定成 saved_bridges。
        try { c = await api('/api/repair', automaticRepairBody(c, {metrics: restored})); steps.push('repair:raw'); } catch {}
      }
      const retryTails = c.deep_recovery && !c.raster_verify_tails && c.reasons.some(r => r === 'fragmented_strokes' || r === 'stroke_count_mismatch');
      if ((!c.deep_recovery || retryTails) && c.reasons.some(r => STRUCTURAL.includes(r))) {
        // 与页面同一套升级语义：服务端只认请求里的 retry／verifyTails，不读已存候选的标志（重复重建收敛）。
        const rebuilt = await api('/api/generate', {char, previousRevision: c.revision, retry: true, verifyTails: retryTails});
        if (!rebuilt.accepted && rebuilt.deep_recovery) { c = rebuilt; steps.push('retry:deep'); continue; }
        c = rebuilt;
      }
      break;
    }
    console.log(`${char} rev ${c.revision?.slice(0, 8)} ${c.status} acc=${!!c.accepted} deep=${!!c.deep_recovery} semantic=${!!c.semantic_recovery} 模板 ${c.component_template ? c.component_template.char + '→' + c.component_template.component + '@' + c.component_template.slot : '-'} 几何 ${c.geometry ? c.geometry.missing_px + '/' + c.geometry.overflow_px : '-'} reasons ${c.reasons?.join('|') || '-'} 步骤 ${steps.join('>') || '沿用'}`);
  }
} finally { await browser.close(); }
