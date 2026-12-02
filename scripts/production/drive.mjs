// 无头批量驱动：生成 → 浏览器几何检查 → 安全抹平，镜像 production.js check()。
// 用法：node scripts/production/drive.mjs --gsc | --chars 一二三 | --file chars.txt | --all
// 选项：--port 4410 | --limit N | --retry（重跑已检查但未验收的字）
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LOG = path.join(ROOT, 'data/run-log.jsonl');

// 自动查找可用的 Chromium（Python playwright 缓存 → 系统 Chrome）
function findChromium() {
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (fs.existsSync(cache)) {
    for (const dir of fs.readdirSync(cache).filter(d => d.startsWith('chromium-')).sort((a, b) => b.localeCompare(a, undefined, {numeric: true}))) {
      for (const sub of ['chrome-mac-arm64', 'chrome-mac', '']) {
        for (const exe of ['Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'Chromium.app/Contents/MacOS/Chromium', 'chrome']) {
          const p = path.join(cache, dir, sub, exe);
          if (fs.existsSync(p)) return p;
        }
      }
    }
  }
  return undefined;
}

const CHECK_JS = `
async ({chars,retry}) => {
  const {rasterize, measure, transferBoundary} = await import('/geometry.js');
  const request = async (route, body) => {
    const r = await fetch(route, body === undefined ? undefined : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    const value = await r.json();
    if (!r.ok || value?.ok === false) throw new Error(value?.error || ('HTTP ' + r.status));
    return value;
  };
  async function checkCandidate(candidate){
    const {char}=candidate;
    const original = rasterize([candidate.path], 1024);
    const medians = candidate.glyph.medians.map(m => m || []);
    const metrics = measure(candidate.glyph.strokes, original, medians, 1024);
    let checked = await request('/api/check', {char, revision: candidate.revision, metrics});
    if (checked.revision !== candidate.revision) return checkCandidate(checked);
    const boundary=transferBoundary(candidate,original,metrics);
    if(boundary){
      checked=await request('/api/repair',{char,revision:candidate.revision,metrics:boundary.metrics,
        patches:boundary.patches,medians:boundary.medians,automaticBoundary:true});
    }else if ((metrics.missing_px > 3 || metrics.overflow_px > 3) && candidate.raw?.length === candidate.expected_count && candidate.bridges.length) {
      const restored = measure(candidate.order.map(i => candidate.raw[i]), original, medians, 1024);
      const improved = restored.missing_px <= metrics.missing_px && restored.overflow_px <= metrics.overflow_px
        && restored.missing_px + restored.overflow_px < metrics.missing_px + metrics.overflow_px;
      if (improved && restored.missing_px <= 3 && restored.overflow_px <= 3 && !restored.empty_strokes.length
          && !restored.fragmented_strokes.length && restored.strokes.every(s => !s.median_points_outside)) {
        try { checked = await request('/api/repair', {char, revision: candidate.revision, metrics: restored}); } catch (e) {}
      }
    }
    return checked;
  }
  const out = [];
  for (const char of chars) {
    const t0 = performance.now();
    let before;
    try { before = await (await fetch('/api/character?char=' + encodeURIComponent(char))).json(); }
    catch (e) { out.push({char, error: 'load: ' + e.message}); continue; }
    if (before.accepted) { out.push({char, skipped: 'accepted'}); continue; }
    const prior = before.candidate;
    if (!retry && prior && prior.geometry && !['stale', 'failed', 'awaiting_geometry'].includes(prior.status)) {
      out.push({char, skipped: 'already_checked', status: prior.status, reasons: prior.reasons,
        count: prior.glyph.strokes.length, expected: prior.expected_count,
        missing_px: prior.geometry.missing_px, overflow_px: prior.geometry.overflow_px}); continue;
    }
    let candidate;
    try { candidate = await request('/api/generate', {char,retry}); }
    catch (e) { out.push({char, error: 'generate: ' + e.message}); continue; }
    if (candidate.accepted) { out.push({char, skipped: 'accepted'}); continue; }
    if (candidate.status === 'failed') { out.push({char, status: 'failed', reasons: candidate.reasons, error: candidate.error}); continue; }
    try {
      let checked=await checkCandidate(candidate);
      for(let attempt=0;attempt<2;attempt++){
        const retryTails=checked.deep_recovery&&!checked.raster_verify_tails&&
          checked.reasons.some(r=>r==='fragmented_strokes'||r==='stroke_count_mismatch');
        if((checked.deep_recovery&&!retryTails)||!checked.reasons.some(reason=>
        ['stroke_count_mismatch','extraction_error','crossing_misassigned','composite_difference','fragmented_strokes','median_points_outside'].includes(reason)))break;
        // 与页面同一套升级语义：服务端只认请求里的 retry／verifyTails，不读已存候选的标志（重复重建收敛）。
        const rebuilt=await request('/api/generate',{char,previousRevision:checked.revision,retry:true,verifyTails:retryTails});
        if(rebuilt.accepted||!rebuilt.deep_recovery)break;
        checked=await checkCandidate(rebuilt);
      }
      out.push({char, status: checked.status, reasons: checked.reasons, count: checked.glyph.strokes.length,
        expected: checked.expected_count, missing_px: checked.geometry.missing_px, overflow_px: checked.geometry.overflow_px,
        method: checked.method, ms: Math.round(performance.now() - t0)});
    } catch (e) { out.push({char, error: 'check: ' + e.message}); }
  }
  return out;
}
`;

const LIST_JS = `
async (query) => {
  const chars = [], tiers = [];
  const fetchAll = async q => {
    for (let offset = 0; ; offset += 20) {
      const r = await fetch('/api/catalog?' + q + '&offset=' + offset);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      for (const row of data.rows) { chars.push(row.char); tiers.push(row.tier); }
      if (chars.length >= data.total) break;
    }
  };
  await fetchAll(query);
  if (!query) { const before = chars.length; await fetchAll('batch=bi31'); }
  return [chars, tiers];
}
`;

function up(port) {
  return fetch(`http://127.0.0.1:${port}/geometry.js`).then(r => r.ok).catch(() => false);
}

async function main() {
  const args = process.argv.slice(2);
  const port = Number(args.find((a, i) => args[i - 1] === '--port') || 4410);
  const limit = Number(args.find((a, i) => args[i - 1] === '--limit') || 0);

  let server = null;
  if (!(await up(port))) {
    server = spawn('node', ['app/server/index.mjs'], {cwd: ROOT, env: {...process.env, PORT: String(port)}, stdio: 'ignore'});
    for (let i = 0; i < 60; i++) { if (await up(port)) break; await new Promise(r => setTimeout(r, 500)); }
    if (!(await up(port))) { server.kill(); throw new Error('server did not start'); }
  }

  const exe = process.env.PLAYWRIGHT_CHROMIUM || findChromium();
  const launchOpts = {headless: true};
  if (exe) launchOpts.executablePath = exe;
  const browser = await chromium.launch(launchOpts);
  const page = await browser.newPage();
  page.setDefaultTimeout(900_000);
  await page.goto(`http://localhost:${port}/`);

  let chars;
  const charsArg = args.find((a, i) => args[i - 1] === '--chars');
  const fileArg = args.find((a, i) => args[i - 1] === '--file');
  if (charsArg) chars = [...charsArg];
  else if (fileArg) chars = fs.readFileSync(path.join(ROOT, fileArg), 'utf8').split(/\s+/).filter(Boolean);
  else {
    const query = args.includes('--batch') ? 'batch=' + args[args.indexOf('--batch') + 1] : '';
    const [all, tiers] = await page.evaluate(`(${LIST_JS})('')`);
    chars = args.includes('--gsc') ? all.filter((_, i) => tiers[i] > 0) : all;
  }
  if (limit) chars = chars.slice(0, limit);
  console.log(`driving ${chars.length} chars on :${port}`);

  const started = Date.now();
  for (let i = 0; i < chars.length; i += 5) {
    const batch = chars.slice(i, i + 5);
    const input={chars:batch,retry:args.includes('--retry')};
    let rows;
    try { rows = await page.evaluate(`(${CHECK_JS})(${JSON.stringify(input)})`); }
    catch (e) { try { rows = await page.evaluate(`(${CHECK_JS})(${JSON.stringify(input)})`); } catch (e2) { rows = batch.map(c => ({char: c, error: `batch: ${e2.message}`})); } }
    for (const row of rows) {
      row.ts = new Date().toISOString();
      fs.appendFileSync(LOG, JSON.stringify(row) + '\n');
      const label = row.error ? `ERR ${row.error}` : `${row.status || row.skipped} ${row.count ?? '?'}/${row.expected ?? '?'} ${row.missing_px ?? '-'}/${row.overflow_px ?? '-'}`;
      console.log(`[${Math.min(i + batch.length, chars.length)}/${chars.length}] ${row.char} ${label}`);
    }
  }
  console.log(`done in ${((Date.now() - started) / 1000).toFixed(0)}s`);
  await browser.close();
  if (server) server.kill();
}

main().catch(e => { console.error(e.message); process.exit(1); });
