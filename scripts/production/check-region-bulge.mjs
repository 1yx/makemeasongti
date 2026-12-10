// 区域鼓包见证的标定报告（只读）：对刷新过中线的已验收字（data/reviews 带 median_refresh）与 data/auto 里抽样的候选，
// 逐笔跑 outlineMedianForStroke，统计模块算不出中线的比例与原因、短腿原因、单腿／折笔腿的鼓包命中与分布，给阈值与留边定标。
//   node scripts/production/check-region-bulge.mjs [--sample 300] [--skip-auto] [--skip-reviewed] [--out data/tmp/region-bulge-<date>.json]
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {outlineMedianForStroke} from '../../app/lib/bridges/outline-median.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
const opt = (name, dflt) => args.includes(name) ? args[args.indexOf(name) + 1] : dflt;
const sample = +opt('--sample', '300');
const out = args.includes('--out') ? path.resolve(root, args[args.indexOf('--out') + 1]) : path.join(root, 'data', 'tmp', `region-bulge-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.json`);
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json'), 'utf8')).characters;
const singleLeg = feature => !/[折钩弯]|横撇|撇点/.test(feature);
const count = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);

function run(label, glyphs) {
  const r = {label, glyphs: glyphs.length, strokes: 0, noProfile: 0, noProfileReasons: new Map(), short: new Map(), bulges: {single: 0, fold: 0}, byFeature: new Map(), glyphsWithSingle: new Set(), glyphsWithFold: new Set(), hits: []};
  const t0 = Date.now();
  for (const {char, strokes, medians} of glyphs) {
    strokes.forEach((p, k) => {
      const feature = catalog[char]?.sequence?.[k]?.[0] ?? null;
      r.strokes++;
      const res = outlineMedianForStroke(p, feature, medians[k]);
      if (!res.line) { r.noProfile++; count(r.noProfileReasons, (res.reason ?? '').replace(/[\d.]+/g, '#')); return; }
      for (const s of res.witness.short) count(r.short, s.reason);
      for (const b of res.witness.bulges) {
        const kind = singleLeg(feature ?? '') ? 'single' : 'fold';
        r.bulges[kind]++;
        count(r.byFeature, `${feature}(${kind})`);
        (kind === 'single' ? r.glyphsWithSingle : r.glyphsWithFold).add(char);
        r.hits.push({char, k: k + 1, feature, kind, ...b});
      }
    });
  }
  r.seconds = +((Date.now() - t0) / 1000).toFixed(1);
  r.noProfileReasons = Object.fromEntries(r.noProfileReasons);
  r.short = Object.fromEntries(r.short);
  r.byFeature = Object.fromEntries([...r.byFeature].sort((a, b) => b[1] - a[1]));
  r.glyphsWithSingle = [...r.glyphsWithSingle];
  r.glyphsWithFold = [...r.glyphsWithFold];
  r.hits.sort((a, b) => b.area - a.area);
  return r;
}

const report = {at: new Date().toISOString(), sample, sets: []};
if (!args.includes('--skip-reviewed')) {
  const reviews = path.join(root, 'data/reviews');
  const chars = fs.existsSync(reviews) ? fs.readdirSync(reviews).filter(f => f.endsWith('.json') && fs.readFileSync(path.join(reviews, f), 'utf8').includes('"median_refresh"')).map(f => String.fromCodePoint(parseInt(f, 16))) : [];
  const glyphs = chars.map(char => ({char, ...JSON.parse(fs.readFileSync(path.join(root, 'data/reviewed', `${char}.json`), 'utf8'))})).filter(g => g.strokes);
  report.sets.push(run('刷新过中线的已验收字', glyphs));
}
if (!args.includes('--skip-auto')) {
  const dir = path.join(root, 'data/auto');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
  const step = Math.max(1, Math.floor(files.length / sample));
  const picked = files.filter((_, i) => i % step === 0).slice(0, sample);
  const glyphs = picked.map(f => { const c = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); return {char: c.char, strokes: c.glyph?.strokes ?? [], medians: c.glyph?.medians ?? []}; }).filter(g => g.strokes.length && g.medians.length === g.strokes.length);
  report.sets.push(run(`data/auto 抽样（每 ${step} 个取 1）`, glyphs));
}
fs.mkdirSync(path.dirname(out), {recursive: true});
fs.writeFileSync(out, JSON.stringify(report, null, 1));
for (const r of report.sets) {
  console.log(`\n== ${r.label}：${r.glyphs} 字 ${r.strokes} 笔，${r.seconds}s`);
  console.log(`  模块算不出中线：${r.noProfile}（${(r.noProfile / r.strokes * 100).toFixed(2)}%）`, JSON.stringify(r.noProfileReasons));
  console.log(`  短腿：`, JSON.stringify(r.short));
  console.log(`  鼓包：单腿 ${r.bulges.single}（${r.glyphsWithSingle.length} 字）  折笔腿 ${r.bulges.fold}（${r.glyphsWithFold.length} 字）`);
  console.log(`  按笔名：`, JSON.stringify(r.byFeature));
  for (const h of r.hits.slice(0, 12)) console.log(`    ${h.char} 第${h.k}笔 ${h.feature} ${h.kind} 腿${h.leg} s=${h.s}% ${h.side} h=${h.h} 笔身=${h.base} 面积=${h.area}`);
}
console.log(`\n报告：${path.relative(root, out)}`);
