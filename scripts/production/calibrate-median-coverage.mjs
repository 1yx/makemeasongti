// 校准像素覆盖估计：对冻结的 113 个越界点与随机抽取的 200 个非越界采样点，比较估计覆盖（median-coverage.mjs）与
// 审查页 Canvas 反走样的 alpha/255。输出 scripts/production/raster-gates-coverage-calibration-YYYYMMDD.json。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {launchBrowser, withStaticServer} from '../validation-browser.mjs';
import {strokeCoverage} from '../../app/lib/bridges/median-coverage.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const date = new Date().toISOString().slice(0, 10).replaceAll('-', '');
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : path.join(ROOT, `scripts/production/raster-gates-coverage-calibration-${date}.json`);
const SAMPLE = path.join(ROOT, 'app/test/fixtures/raster-gates-samples-20261128.json');
const fixture = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));

// 随机非越界点：从 data/auto 抽字与采样点，浏览器按 alpha≥128 筛出非越界者，取前 200 个。
const dir = path.join(ROOT, 'data/auto');
const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
let seed = 20261128; const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const random = [];
const outsideKeys = new Set(fixture.sets.outside.flatMap(e => e.outside_points.map(p => `${e.char}:${p.stroke}:${p.k}`)));
while (random.length < 400) {
  const f = files[Math.floor(rand() * files.length)];
  let c; try { c = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
  const i = Math.floor(rand() * (c.glyph?.strokes?.length || 0)), m = c.glyph?.medians?.[i];
  if (!m?.length || outsideKeys.has(`${c.char}:${i + 1}:0`)) continue;
  const k = Math.floor(rand() * m.length);
  if (outsideKeys.has(`${c.char}:${i + 1}:${k}`)) continue;
  random.push({char: c.char, stroke: i + 1, k, endpoint: k === 0 || k === m.length - 1, path: c.glyph.strokes[i], point: m[k]});
}

const outsideItems = fixture.sets.outside.flatMap(e => e.outside_points.map(p => ({char: e.char, stroke: p.stroke, k: p.k, endpoint: p.endpoint, path: p.path, point: p.point})));

const browser = await launchBrowser();
let canvas;
try {
  const page = await browser.newPage();
  await page.goto('about:blank');
  canvas = await page.evaluate(async items => {
    const size = 1024, out = [];
    for (const it of items) {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d', {willReadFrequently: true});
      ctx.setTransform(1, 0, 0, -1, 0, 900); ctx.fillStyle = 'black'; ctx.fill(new Path2D(it.path), 'evenodd');
      const px = Math.floor(it.point[0]), py = Math.floor(900 - it.point[1]);
      out.push({alpha: ctx.getImageData(px, py, 1, 1).data[3]});
    }
    return out;
  }, [...outsideItems, ...random]);
} finally { await browser.close(); }

// 上游不支持的路径（含三次曲线）估计不可用，单列跳过。
const est = it => { try { return +strokeCoverage(it.path)(it.point[0], it.point[1]).toFixed(4); } catch { return null; } };
const rows = [...outsideItems, ...random].map((it, i) => ({...it, canvas: canvas[i].alpha / 255, est: est(it)}));
const skipped = rows.filter(r => r.est === null).length;
const usable = rows.filter(r => r.est !== null);
const nonOutside = usable.slice(usable.length - random.length).filter(r => r.canvas >= 0.5).slice(0, 200);
const summarize = rs => {
  const errs = rs.map(r => Math.abs(r.est - r.canvas)).sort((a, b) => a - b), q = f => errs[Math.min(errs.length - 1, Math.floor(f * errs.length))];
  return {n: rs.length, abs_err_median: +q(0.5).toFixed(4), abs_err_p90: +q(0.9).toFixed(4), abs_err_p99: +q(0.99).toFixed(4), abs_err_max: +errs.at(-1).toFixed(4),
    share_within_0p03: +(errs.filter(e => e <= 0.03).length / rs.length).toFixed(3), share_within_0p10: +(errs.filter(e => e <= 0.10).length / rs.length).toFixed(3),
    est_ge_threshold_but_canvas_below_half: rs.filter(r => r.est >= 0.6 && r.canvas < 0.5).map(r => `${r.char}${r.stroke}.${r.k}${r.endpoint ? 'E' : ''} est=${r.est} canvas=${r.canvas}`),
    canvas_ge_half_but_est_below_threshold: rs.filter(r => r.canvas >= 0.5 && r.est < 0.6).map(r => `${r.char}${r.stroke}.${r.k}${r.endpoint ? 'E' : ''} est=${r.est} canvas=${r.canvas}`)};
};
const report = {generated_at: new Date().toISOString(), estimator: 'app/lib/bridges/median-coverage.mjs（弦长 0.25 多边形，64 条扫描线）', canvas: 'Chromium 2D canvas evenodd 填充 alpha/255',
  outside_points: summarize(usable.filter(r => outsideKeys.has(`${r.char}:${r.stroke}:${r.k}`))), random_non_outside_points: summarize(nonOutside), skipped_unsupported_paths: skipped,
  worst_outside: usable.filter(r => outsideKeys.has(`${r.char}:${r.stroke}:${r.k}`)).sort((a, b) => Math.abs(b.est - b.canvas) - Math.abs(a.est - a.canvas)).slice(0, 10).map(r => ({char: r.char, stroke: r.stroke, k: r.k, endpoint: r.endpoint, est: r.est, canvas: r.canvas}))};
fs.writeFileSync(OUT, JSON.stringify(report, null, 1));
console.log(JSON.stringify({outside_points: report.outside_points, random_non_outside_points: report.random_non_outside_points}, null, 1));
console.log('→', path.relative(ROOT, OUT));
