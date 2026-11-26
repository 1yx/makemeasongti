// 字表揭示单调性预检（同 check-stroke-reveal.mjs）：每笔按 0,.2,…,1 揭示，统计 alpha 回落像素。只读，不是裁决。
//   node scripts/candidate-inspection/prescreen.mjs chars.txt [out.json]
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {chromium} from 'playwright';
import {root, read, autoFile, readChars} from './lib.mjs';

const require = createRequire(path.join(root, 'app/web/package.json'));
const ts = require('typescript');
const shared = ts.transpileModule(fs.readFileSync(path.join(root, 'app/web/src/shared.ts'), 'utf8'), {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022}}).outputText;
const argv = process.argv.slice(2);
const file = argv.find(a => !a.startsWith('--') && argv[argv.indexOf(a) - 1] !== '--out');
const options = {out: argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : undefined};
if (!file) throw Error('用法：node scripts/candidate-inspection/prescreen.mjs chars.txt [--out 结果.json]');
const chars = readChars(file);
const samples = chars.map(char => ({char, ...read(autoFile(char))})).filter(s => s.glyph);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><title>揭示预检</title>');
  const rows = await page.evaluate(async ({shared, samples}) => {
    const url = URL.createObjectURL(new Blob([shared], {type: 'text/javascript'}));
    const {revealMask} = await import(url);
    URL.revokeObjectURL(url);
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
    const out = [];
    for (const sample of samples) {
      const bad = [];
      for (const [i, median] of sample.glyph.medians.entries()) {
        let previous = null, regress = 0;
        for (const progress of [0, .2, .4, .6, .8, 1]) {
          const pixels = await render(median, sample.glyph.strokes[i], progress);
          if (previous) for (let j = 3; j < pixels.length; j += 4) if (pixels[j] < previous[j]) regress++;
          previous = pixels;
        }
        if (regress) bad.push(`${i + 1}(${sample.sequence[i]?.[0]},倒退${regress}px)`);
      }
      out.push({char: sample.char, strokes: sample.glyph.strokes.length, bad});
    }
    return out;
  }, {shared, samples});
  for (const r of rows) console.log(r.char, r.bad.length ? '倒退: ' + r.bad.join(' ') : '揭示单调 ✓');
  if (options.out) fs.writeFileSync(path.resolve(options.out), JSON.stringify({generated_at: new Date().toISOString(), method: '同 check-stroke-reveal.mjs：progress 0,.2,.4,.6,.8,1，alpha 回落像素计为倒退', rows}, null, 1));
} finally { await browser.close(); }
