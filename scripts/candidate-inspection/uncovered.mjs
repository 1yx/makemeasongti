// 加粗中线未覆盖像素：逐笔统计并出图（原图灰、未覆盖红），用页面同款 geometry.js。
//   node scripts/candidate-inspection/uncovered.mjs 那鳞 [--out 目录]      默认 /tmp/ci
//   node scripts/candidate-inspection/uncovered.mjs @/tmp/gsc/recheck.txt
import fs from 'node:fs';
import path from 'node:path';
import {chromium} from 'playwright';
import {charlist, read, autoFile, fontFile, root} from './lib.mjs';

const argv = process.argv.slice(2);
const outIndex = argv.indexOf('--out');
const outDir = outIndex >= 0 ? argv[outIndex + 1] : '/tmp/ci';
const tokens = argv.filter((a, i) => a !== '--out' && i !== outIndex + 1);
const {chars, missing} = charlist(tokens);
fs.mkdirSync(outDir, {recursive: true});
for (const char of missing) console.log(char, '目录外');
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route('http://geometry.test/**', route => {
    const name = new URL(route.request().url()).pathname;
    const file = name === '/' ? null : path.join(root, 'scripts/technical-validation', name);
    if (!file) return route.fulfill({contentType: 'text/html', body: '<!doctype html>'});
    try { return route.fulfill({path: file, contentType: 'text/javascript'}); } catch { return route.fulfill({status: 404}); }
  });
  await page.goto('http://geometry.test/');
  for (const char of chars) {
    const cand = read(autoFile(char)), input = read(fontFile(char));
    if (!cand) { console.log(char, '没有候选'); continue; }
    const result = await page.evaluate(async ({path, strokePaths, medians}) => {
      const g = await import('/geometry.js');
      const original = g.rasterize([path], 1024), size = 1024;
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d');
      const draw = lines => {
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, size, size);
        ctx.setTransform(size / 1024, 0, 0, -size / 1024, 0, 900 * size / 1024); ctx.lineWidth = 80; ctx.lineCap = 'butt'; ctx.lineJoin = 'miter'; ctx.strokeStyle = '#000';
        for (const line of lines) { ctx.beginPath(); ctx.moveTo(line[0][0], line[0][1]); for (const p of line.slice(1)) ctx.lineTo(p[0], p[1]); ctx.stroke(); }
        return ctx.getImageData(0, 0, size, size).data;
      };
      const per = [];
      for (const [k, sp] of strokePaths.entries()) {
        const mask = g.rasterize([sp], size), px = draw([medians[k]]); let unc = 0;
        for (let i = 0; i < mask.length; i++) if (mask[i] === 1 && px[4 * i + 3] < 128) unc++;
        per.push(unc);
      }
      const out = document.createElement('canvas'); out.width = out.height = size;
      const o = out.getContext('2d'), img = o.createImageData(size, size), all = draw(medians);
      for (let i = 0; i < original.length; i++) {
        const covered = all[4 * i + 3] >= 128;
        img.data[4 * i] = original[i] && !covered ? 220 : original[i] ? 190 : 255;
        img.data[4 * i + 1] = original[i] && !covered ? 40 : original[i] ? 190 : 255;
        img.data[4 * i + 2] = original[i] && !covered ? 40 : original[i] ? 190 : 255;
        img.data[4 * i + 3] = 255;
      }
      o.putImageData(img, 0, 0);
      return {per, total: g.uncoveredByMedians(original, medians, size), png: out.toDataURL('image/png')};
    }, {path: input.path, strokePaths: cand.glyph.strokes, medians: cand.glyph.medians});
    const file = path.join(outDir, `${char}-uncovered.png`);
    fs.writeFileSync(file, Buffer.from(result.png.split(',')[1], 'base64'));
    console.log(char, 'total', result.total, 'per-stroke', result.per.map((v, k) => `${k + 1}${cand.sequence[k][0]}:${v}`).join(' '), file);
  }
} finally { await browser.close(); }
