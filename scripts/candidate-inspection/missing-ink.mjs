// 无主像素：候选里没被任何笔画覆盖、但原图有墨的像素（missing），以及笔画盖到原图无墨处的像素（overflow），
// 按四连通块列出包围盒与像素数（坐标系同 1024 渲染图，左上为原点），用页面同款 geometry.js。
//   node scripts/candidate-inspection/missing-ink.mjs 那鳞
//   node scripts/candidate-inspection/missing-ink.mjs @/tmp/gsc/recheck.txt
import path from 'node:path';
import {chromium} from 'playwright';
import {charlist, read, autoFile, fontFile, root} from './lib.mjs';

const {chars, missing} = charlist(process.argv.slice(2));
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
    const r = await page.evaluate(async ({strokes, path}) => {
      const g = await import('/geometry.js'), W = 1024;
      const full = g.rasterize(strokes, W), orig = g.rasterize([path], W);
      const comps = (mask, pred) => {
        const seen = new Uint8Array(mask.length), out = [];
        for (let i = 0; i < mask.length; i++) {
          if (!pred(mask[i]) || seen[i]) continue;
          const q = [i]; seen[i] = 1; let n = 0, minx = W, maxx = 0, miny = W, maxy = 0;
          for (let h = 0; h < q.length; h++) {
            const p = q[h]; n++; const x = p % W, y = (p / W) | 0;
            minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y);
            for (const d of [-1, 1, -W, W]) { const t = p + d; if (t < 0 || t >= mask.length) continue; if (pred(mask[t]) && !seen[t]) { seen[t] = 1; q.push(t); } }
          }
          out.push({n, box: [minx, maxx, miny, maxy]});
        }
        return out.sort((a, b) => b.n - a.n);
      };
      const missMask = orig.map((v, i) => v === 1 && full[i] !== 1 ? 1 : 0), overMask = orig.map((v, i) => v !== 1 && full[i] === 1 ? 1 : 0);
      const count = m => m.reduce((s, v) => s + v, 0);
      return {missingCount: count(missMask), missing: comps(missMask, v => v === 1).slice(0, 8), overflowCount: count(overMask), overflow: comps(overMask, v => v === 1).slice(0, 8)};
    }, {strokes: cand.glyph.strokes, path: input.path});
    console.log(char, JSON.stringify(r));
  }
} finally { await browser.close(); }
