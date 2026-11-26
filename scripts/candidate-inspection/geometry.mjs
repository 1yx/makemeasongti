// 用审查页同一栅格器（scripts/technical-validation/geometry.js）测量候选：缺失／溢出、空笔、碎片、中线越界，
// 并核对所有折／钩／撇笔的揭示单调性（同 check-stroke-reveal.mjs）。不写 data/。
//   node scripts/candidate-inspection/geometry.mjs 字 候选.json [候选2.json …]
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {chromium} from 'playwright';
import {root, read, fontFile} from './lib.mjs';

const require = createRequire(path.join(root, 'app/web/package.json'));
const ts = require('typescript');
const shared = ts.transpileModule(fs.readFileSync(path.join(root, 'app/web/src/shared.ts'), 'utf8'), {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022}}).outputText;
const [char, ...files] = process.argv.slice(2);
if (!char || !files.length) throw Error('用法：node scripts/candidate-inspection/geometry.mjs 字 候选.json […]');
const input = read(fontFile(char));
const candidates = files.map(file => ({label: file, candidate: JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'))}));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  // 以路由方式提供 geometry.js 及其依赖，避免直接 import 文件协议。
  await page.route('http://geometry.test/**', route => {
    const name = new URL(route.request().url()).pathname;
    const file = name === '/' ? null : path.join(root, 'scripts/technical-validation', name);
    if (!file) return route.fulfill({contentType: 'text/html', body: '<!doctype html><title>geometry</title>'});
    try { return route.fulfill({path: file, contentType: 'text/javascript'}); } catch { return route.fulfill({status: 404}); }
  });
  await page.goto('http://geometry.test/');
  const results = await page.evaluate(async ({shared, input, candidates}) => {
    const url = URL.createObjectURL(new Blob([shared], {type: 'text/javascript'}));
    const {revealMask} = await import(url);
    URL.revokeObjectURL(url);
    const geometry = await import('/geometry.js');
    const original = geometry.rasterize([input.path], 1024);
    const render = async (median, path, progress) => {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><g transform="translate(0 900) scale(1 -1)"><defs>${revealMask(median, progress)}</defs><path d="${path}" mask="url(#reveal)"/></g></svg>`;
      const image = new Image();
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1024;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, 1024, 1024).data;
    };
    const results = [];
    for (const {label, candidate} of candidates) {
      const metrics = geometry.measure(candidate.glyph.strokes, original, candidate.glyph.medians.map(m => m || []), 1024);
      const reveal = [];
      for (const [i, [feature]] of candidate.sequence.entries()) {
        if (!/折|钩|撇/.test(feature)) continue;
        let previous = null, regress = 0;
        for (const progress of [0, .2, .4, .6, .8, 1]) {
          const pixels = await render(candidate.glyph.medians[i], candidate.glyph.strokes[i], progress);
          if (previous) for (let j = 3; j < pixels.length; j += 4) if (pixels[j] < previous[j]) regress++;
          previous = pixels;
        }
        reveal.push(`${i + 1}${feature}:${regress ? '倒退' + regress : '✓'}`);
      }
      results.push({label, missing: metrics.missing_px, overflow: metrics.overflow_px, empty: metrics.empty_strokes, fragmented: metrics.fragmented_strokes,
        outside: metrics.strokes.filter(s => s.median_points_outside).map(s => `${s.stroke}:${s.median_points_outside}`), reveal});
    }
    return results;
  }, {shared, input, candidates});
  for (const r of results) console.log(JSON.stringify(r));
} finally { await browser.close(); }
