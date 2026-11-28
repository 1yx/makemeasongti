// 冻结栅格几何门禁口径变更前的样本（中线越界字／噪声碎片字／真碎片字）到 app/test/fixtures/，
// 供 raster-geometry-gates 测试与隔离重建脚本复用。只读 data/auto、data/bridges，不写候选。
// 用法：node scripts/production/freeze-raster-gate-samples.mjs [--out app/test/fixtures/raster-gates-samples-YYYYMMDD.json]
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {launchBrowser, withStaticServer} from '../validation-browser.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const date = new Date().toISOString().slice(0, 10).replaceAll('-', '');
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : path.join(ROOT, `app/test/fixtures/raster-gates-samples-${date}.json`);
const AUTO = path.join(ROOT, 'data/auto'), BRIDGES = path.join(ROOT, 'data/bridges');
// 单元测试用的具名样本：焚 的草稿带 median_overrides（收点前 [533,308] 的中线只能去掉覆盖重新生成），由隔离重建脚本补入 medians。
// 具名样本同时冻结字体输入与草稿（去掉 median_overrides），测试可直接调用 generate() 而不依赖服务与当前草稿内容。
const NAMED = ['焚'].map(char => {
  const code = char.codePointAt(0).toString(16);
  const draft = JSON.parse(fs.readFileSync(path.join(BRIDGES, `wenjin-${code}.json`), 'utf8'));
  delete draft.median_overrides;
  return {char, strip_median_overrides: true, font_input: JSON.parse(fs.readFileSync(path.join(ROOT, 'data/font-inputs', `${code}.json`), 'utf8')), draft};
});

const code = char => char.codePointAt(0).toString(16);
const candidates = fs.readdirSync(AUTO).filter(f => f.endsWith('.json')).map(f => {
  try { return JSON.parse(fs.readFileSync(path.join(AUTO, f), 'utf8')); } catch { return null; }
}).filter(c => c?.geometry?.strokes && c.glyph?.strokes?.length && c.glyph?.medians?.length === c.glyph.strokes.length);

const sets = {outside: [], noise_fragments: [], real_fragments: []};
const base = c => ({char: c.char, code: code(c.char), revision: c.revision, status: c.status, method: c.method,
  has_draft: fs.existsSync(path.join(BRIDGES, `wenjin-${code(c.char)}.json`)),
  missing_px: c.geometry.missing_px, overflow_px: c.geometry.overflow_px});
for (const c of candidates) {
  const frag = c.geometry.strokes.filter(s => s.components_4 > 1);
  if (frag.length) {
    const entry = {...base(c), fragmented: frag.map(s => ({stroke: s.stroke, components_4: s.components_4, small_components: s.small_components,
      path: c.glyph.strokes[s.stroke - 1]}))};
    (frag.every(s => s.small_components === s.components_4 - 1) ? sets.noise_fragments : sets.real_fragments).push(entry);
  }
  if (c.geometry.strokes.some(s => s.median_points_outside > 0)) sets.outside.push({...base(c), medians: c.glyph.medians});
}

// 越界点逐个分类：端点还是中间点、所在像素覆盖率（与审查端同一栅格器）；连同该点坐标与所在笔画路径冻结，
// 测试据此在冻结数据上复现「旧中线被栅格判越界」与「生成端收点后不再越界」，不依赖重新生成（模板集会变）。
await withStaticServer(0, async origin => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.goto(origin + '/scripts/technical-validation/geometry.js');
    await page.evaluate(() => import('/scripts/technical-validation/geometry.js'));
    for (const entry of sets.outside) {
      const strokes = candidates.find(c => c.char === entry.char).glyph.strokes;
      entry.outside_points = await page.evaluate(async ({strokes, medians}) => {
        const {rasterize} = await import('/scripts/technical-validation/geometry.js');
        const size = 1024, out = [];
        strokes.forEach((stroke, i) => {
          const m = medians[i]; if (!m) return;
          const mask = rasterize([stroke], size);
          const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
          const ctx = canvas.getContext('2d', {willReadFrequently: true});
          ctx.setTransform(1, 0, 0, -1, 0, 900); ctx.fillStyle = 'black'; ctx.fill(new Path2D(stroke), 'evenodd');
          const data = ctx.getImageData(0, 0, size, size).data;
          m.forEach(([x, y], k) => { const px = Math.floor(x), py = Math.floor(900 - y);
            if (px < 0 || py < 0 || px >= size || py >= size || !mask[py * size + px]) out.push({stroke: i + 1, k, endpoint: k === 0 || k === m.length - 1, coverage: +(data[4 * (py * size + px) + 3] / 255).toFixed(3), point: [x, y], path: stroke});
        });
        });
        return out;
      }, {strokes, medians: entry.medians});
      entry.kind = entry.outside_points.every(p => p.endpoint) ? 'endpoint_only' : 'interior';
    }
  } finally { await browser.close(); }
});

const fixture = {
  generated_at: new Date().toISOString(),
  source: {candidates_with_geometry: candidates.length, auto_dir: 'data/auto', note: '口径变更前（measure 碎片取 components_4>1；生成端收点按多边形判定、边距 0）的落盘候选'},
  counts: {outside: sets.outside.length, outside_endpoint_only: sets.outside.filter(e => e.kind === 'endpoint_only').length,
    outside_interior: sets.outside.filter(e => e.kind === 'interior').length, noise_fragments: sets.noise_fragments.length, real_fragments: sets.real_fragments.length},
  sets, samples: NAMED,
};
fs.mkdirSync(path.dirname(OUT), {recursive: true});
fs.writeFileSync(OUT, JSON.stringify(fixture));
console.log(JSON.stringify(fixture.counts), '→', path.relative(ROOT, OUT), (fs.statSync(OUT).size / 1024).toFixed(0) + ' KB');
