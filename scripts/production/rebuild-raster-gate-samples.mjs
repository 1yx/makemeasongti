// 在隔离 DATA_DIR 上按正式路径（草稿／深度／语义标记与落盘候选一致）重建冻结样本，用审查页同一栅格器复测，
// 输出逐字报告。口径变更前跑一次得基线（任务 1.2），变更后再跑一次核对（任务 3.3／3.4）。
// 用法：node scripts/production/rebuild-raster-gate-samples.mjs [--samples app/test/fixtures/raster-gates-samples-20261128.json]
//       [--out scripts/production/raster-gates-rebuild-YYYYMMDD.json] [--only outside|noise_fragments|real_fragments|samples]
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {launchBrowser} from '../validation-browser.mjs';
import {strokeCoverage, MEDIAN_PIXEL_COVERAGE} from '../../app/lib/bridges/median-coverage.mjs';
import {tool} from '../upstream-vector-validation/tool.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const date = new Date().toISOString().slice(0, 10).replaceAll('-', '');
const SAMPLES = args.includes('--samples') ? args[args.indexOf('--samples') + 1] : path.join(ROOT, `app/test/fixtures/raster-gates-samples-${date}.json`);
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : path.join(ROOT, `scripts/production/raster-gates-rebuild-${date}.json`);
const ONLY = args.includes('--only') ? new Set(args[args.indexOf('--only') + 1].split(',')) : null;
const fixture = JSON.parse(fs.readFileSync(SAMPLES, 'utf8'));
const codeOf = char => char.codePointAt(0).toString(16);
const freePort = () => new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject).listen(0, '127.0.0.1', () => { const port = probe.address().port; probe.close(() => resolve(port)); }); });

// 隔离数据目录：带上样本字的草稿与落盘候选，服务端据此走与正式数据相同的生成路径。
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'raster-gates-'));
fs.mkdirSync(path.join(dataDir, 'bridges'), {recursive: true}); fs.mkdirSync(path.join(dataDir, 'auto'), {recursive: true});
const entries = Object.fromEntries(Object.entries(fixture.sets).filter(([k]) => !ONLY || ONLY.has(k)));
const wanted = [...Object.values(entries).flat(), ...(fixture.samples ?? []).map(s => ({char: s.char, strip_median_overrides: s.strip_median_overrides}))];
for (const e of wanted) {
  const c = codeOf(e.char);
  const draft = path.join(ROOT, 'data/bridges', `wenjin-${c}.json`);
  if (fs.existsSync(draft)) {
    const parsed = JSON.parse(fs.readFileSync(draft, 'utf8'));
    if (e.strip_median_overrides) delete parsed.median_overrides;
    fs.writeFileSync(path.join(dataDir, 'bridges', `wenjin-${c}.json`), JSON.stringify(parsed));
  }
  const stored = path.join(ROOT, 'data/auto', `${c}.json`);
  if (fs.existsSync(stored)) fs.copyFileSync(stored, path.join(dataDir, 'auto', `${c}.json`));
}
const port = await freePort();
const server = spawn(process.execPath, ['app/server/index.mjs'], {cwd: ROOT, env: {...process.env, PORT: String(port), DATA_DIR: dataDir}, stdio: ['ignore', 'ignore', 'pipe']});
server.stderr.on('data', d => process.stderr.write('[server] ' + d));
const up = () => fetch(`http://127.0.0.1:${port}/geometry.js`).then(r => r.ok).catch(() => false);
for (let i = 0; i < 100 && !(await up()); i++) await new Promise(r => setTimeout(r, 200));
if (!(await up())) { server.kill(); throw Error('隔离服务未启动'); }

const report = {generated_at: new Date().toISOString(), samples: path.relative(ROOT, SAMPLES), data_dir: 'temp', rows: {}, samples_out: {}};
const browser = await launchBrowser();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(600_000);
  await page.goto(`http://127.0.0.1:${port}/`);
  for (const [name, list] of Object.entries(entries)) {
    report.rows[name] = [];
    for (const e of list) {
      const row = await page.evaluate(async ({char, oldMedians}) => {
        const {rasterize, measure} = await import('/geometry.js');
        const request = async (route, body) => { const r = await fetch(route, body === undefined ? undefined : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}); const v = await r.json(); if (!r.ok || v?.ok === false) throw Error(v?.error || ('HTTP ' + r.status)); return v; };
        const t0 = performance.now();
        const candidate = await request('/api/generate', {char, force: true});
        const ms = Math.round(performance.now() - t0);
        if (candidate.status === 'failed') return {char, status: 'failed', error: candidate.error, ms};
        const original = rasterize([candidate.path], 1024), medians = candidate.glyph.medians.map(m => m || []);
        const metrics = measure(candidate.glyph.strokes, original, medians, 1024);
        const checked = await request('/api/check', {char, revision: candidate.revision, metrics});
        const row = {char, revision: candidate.revision.slice(0, 12), method: candidate.method, deep: !!candidate.deep_recovery, semantic: !!candidate.semantic_recovery,
          status: checked.status, reasons: checked.reasons, ms, count: candidate.glyph.strokes.length,
          missing_px: metrics.missing_px, overflow_px: metrics.overflow_px,
          outside: metrics.strokes.filter(s => s.median_points_outside > 0).map(s => s.stroke),
          fragmented_old: metrics.strokes.filter(s => s.components_4 > 1).map(s => s.stroke),
          fragmented_new: metrics.strokes.filter(s => s.components_4 - s.small_components > 1).map(s => s.stroke)};
        if (oldMedians && oldMedians.length === medians.length) {
          const m0 = measure(candidate.glyph.strokes, original, oldMedians, 1024);
          row.outside_with_old_medians = m0.strokes.filter(s => s.median_points_outside > 0).map(s => s.stroke);
        }
        return row;
      }, {char: e.char, oldMedians: name === 'outside' ? e.medians : null});
      report.rows[name].push(row);
      process.stderr.write(`${name} ${e.char} ${row.status} outside=${JSON.stringify(row.outside)} fragNew=${JSON.stringify(row.fragmented_new)} ${row.ms}ms\n`);
    }
  }
  // 具名样本（焚：草稿去掉 median_overrides 后重建，得到收点前的追踪中线）
  for (const s of fixture.samples ?? []) {
    const generated = await page.evaluate(async char => {
      const request = async (route, body) => { const r = await fetch(route, body === undefined ? undefined : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}); const v = await r.json(); if (!r.ok || v?.ok === false) throw Error(v?.error || ('HTTP ' + r.status)); return v; };
      const t0 = performance.now();
      const candidate = await request('/api/generate', {char, force: true});
      if (candidate.status === 'failed') return {status: 'failed', error: candidate.error};
      const {rasterize, measure} = await import('/geometry.js');
      const metrics = measure(candidate.glyph.strokes, rasterize([candidate.path], 1024), candidate.glyph.medians.map(m => m || []), 1024);
      const checked = await request('/api/check', {char, revision: candidate.revision, metrics});
      return {revision: candidate.revision.slice(0, 12), ms: Math.round(performance.now() - t0), status: checked.status, reasons: checked.reasons,
        strokes: candidate.glyph.strokes, medians: candidate.glyph.medians, order: candidate.order,
        outside: metrics.strokes.filter(s => s.median_points_outside > 0).map(s => s.stroke)};
    }, s.char);
    report.samples_out[s.char] = generated;
    process.stderr.write(`sample ${s.char} ${generated.status} outside=${JSON.stringify(generated.outside)} ${generated.ms}ms\n`);
  }
} finally { await browser.close(); server.kill(); await new Promise(r => setTimeout(r, 300)); fs.rmSync(dataDir, {recursive: true, force: true}); }

// 阈值影响面：全库候选里贴边（多边形判定距边界 <1.5px）的中间点与抽样端点的估计覆盖分布——落在 [0.5,0.6) 的点现在能过审查、变更后会被收。
report.threshold_churn = await (async () => {
  const dir = path.join(ROOT, 'data/auto'), files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
  const polygonsOf = p => tool.svg.convertSVGPathToPaths(p).map(x => tool.svg.getPolygonApproximation(x, 4));
  const outsidePoly = (polys, pt) => polys.filter(poly => tool.svg.polygonContainsPoint(poly, pt)).length % 2 !== 1;
  const near = (polys, pt) => [[1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]].some(d => outsidePoly(polys, [pt[0] + d[0], pt[1] + d[1]]));
  const bucket = v => v < 0.5 ? '<0.5' : v < MEDIAN_PIXEL_COVERAGE ? '[0.5,0.6)' : v < 0.7 ? '[0.6,0.7)' : v < 0.8 ? '[0.7,0.8)' : '>=0.8';
  const hist = {interior_near_edge: {}, endpoint_sampled: {}}, chars = new Set(), step = Math.max(1, Math.floor(files.length / 1200));
  let sampled = 0;
  for (const [fi, f] of files.entries()) {
    let c; try { c = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    if (!c.glyph?.strokes) continue;
    if (fi % step === 0) sampled++;
    for (const [i, line] of c.glyph.medians.entries()) {
      if (!line || line.length < 2 || !c.glyph.strokes[i]) continue;
      let polys; try { polys = polygonsOf(c.glyph.strokes[i]); } catch { continue; }
      const interiorNear = line.some((pt, k) => k > 0 && k < line.length - 1 && near(polys, pt));
      if (!interiorNear && fi % step !== 0) continue;
      const cov = strokeCoverage(c.glyph.strokes[i]);
      line.forEach((pt, k) => {
        const endpoint = k === 0 || k === line.length - 1;
        if (endpoint ? fi % step !== 0 : !interiorNear) return;
        const v = cov(pt[0], pt[1]), b = bucket(v), key = endpoint ? 'endpoint_sampled' : 'interior_near_edge';
        hist[key][b] = (hist[key][b] || 0) + 1;
        if (v < MEDIAN_PIXEL_COVERAGE) chars.add(c.char);
      });
    }
  }
  return {threshold: MEDIAN_PIXEL_COVERAGE, chars_sampled_for_endpoints: sampled, histogram: hist, chars_with_points_below_threshold: chars.size};
})();

report.summary = Object.fromEntries(Object.entries(report.rows).map(([name, rows]) => [name, {
  chars: rows.length, failed: rows.filter(r => r.status === 'failed').length,
  outside_chars: rows.filter(r => r.outside?.length).length, outside_with_old_medians_chars: rows.filter(r => r.outside_with_old_medians?.length).length,
  fragmented_old_chars: rows.filter(r => r.fragmented_old?.length).length, fragmented_new_chars: rows.filter(r => r.fragmented_new?.length).length,
  ms_total: rows.reduce((a, r) => a + (r.ms || 0), 0), ms_max: Math.max(0, ...rows.map(r => r.ms || 0)),
}]));
fs.writeFileSync(OUT, JSON.stringify(report));
console.log(JSON.stringify(report.summary));
console.log('→', path.relative(ROOT, OUT));
