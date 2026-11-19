import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {loadFonts, extractGlyph} from '../../app/lib/font-extract.mjs';
import {canApprove} from '../../app/lib/review-policy.mjs';
import {root, gscTiers, tsvRows, json} from '../validation-inputs.mjs';
import {launchBrowser, withStaticServer} from '../validation-browser.mjs';
const {values} = parseArgs({options: {
  rate: {type: 'string', default: '0.02'}, min: {type: 'string', default: '30'}, seed: {type: 'string', default: '20261116'},
  port: {type: 'string', default: '0'}, output: {type: 'string'},
}});
const rate = Number(values.rate), minimum = Number(values.min), seed = Number(values.seed), port = Number(values.port);
if (!(rate > 0 && rate <= 1) || !Number.isInteger(minimum) || minimum < 0 || !Number.isSafeInteger(seed) ||
    !Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid sampling options');
const tiers = gscTiers().map(chars => new Set(chars));
const byTier = [[], [], [], []], problems = [];
for (const filename of fs.readdirSync(new URL('data/reviewed/', root)).filter(f => f.endsWith('.json')).sort()) {
  const glyph = json('data/reviewed/' + filename);
  const char = filename.slice(0, -5);
  byTier[tiers.findIndex(chars => chars.has(char)) + 1].push({char, glyph});
}
let state = seed >>> 0;
const random = () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 2 ** 32);
const sample = byTier.flatMap((entries, tier) => {
  const count = Math.min(entries.length, Math.max(tier ? minimum : 0, Math.round(entries.length * rate)));
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(random() * (entries.length - i));
    [entries[i], entries[j]] = [entries[j], entries[i]];
  }
  return entries.slice(0, count);
});
if (!sample.length) throw Error('No glyphs sampled');
const counts = new Map(tsvRows().map(row => [row.汉字, Number(row.笔画数)]));
const fonts = loadFonts(fileURLToPath(new URL('vendor/wenjin/ttf/', root)));
const valid = sample.flatMap(entry => {
  const {char, glyph} = entry;
  const expected = counts.get(char) ?? glyph.strokes?.length;
  if (Object.keys(glyph).sort().join(',') !== 'char,medians,strokes' || glyph.char !== char || !Array.isArray(glyph.strokes) ||
      !glyph.strokes.length || glyph.strokes.length !== expected || !Array.isArray(glyph.medians) || glyph.medians.length !== expected ||
      !glyph.medians.every(m => Array.isArray(m) && m.length >= 2 && m.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)))) {
    problems.push({char, issue: 'fields, stroke count or medians'});
    return [];
  }
  try { return [{...entry, path: extractGlyph(fonts, char).path, expected}]; }
  catch (error) { problems.push({char, issue: error.message}); return []; }
});
let checked = 0;
await withStaticServer(port, async origin => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.route(origin + '/__validation__', route => route.fulfill({contentType: 'text/html', body: '<!doctype html>'}));
    await page.goto(origin + '/__validation__');
    for (let i = 0; i < valid.length; i += 8) {
      const batch = valid.slice(i, i + 8);
      const metrics = await page.evaluate(async entries => {
        const {measure, rasterize} = await import('/scripts/technical-validation/geometry.js');
        return entries.map(({glyph, path}) => measure(glyph.strokes, rasterize([path], 1024), glyph.medians, 1024));
      }, batch);
      checked += metrics.length;
      for (const [j, geometry] of metrics.entries()) {
        const {char, glyph, expected} = batch[j];
        if (!canApprove({glyph, expected_count: expected, geometry, reasons: [], status: 'machine_pass'})) {
          problems.push({char, issue: `geometry ${geometry.missing_px}/${geometry.overflow_px} empty=${geometry.empty_strokes.length} fragmented=${geometry.fragmented_strokes.length} outside=${geometry.strokes.filter(s => s.median_points_outside).length}`});
        }
      }
    }
  } finally { await browser.close(); }
});
const report = {generated_at: new Date().toISOString(), seed, rate, sampled: sample.length, geometry_remeasured: checked,
  accepted_by_tier: Object.fromEntries(byTier.map((entries, tier) => [tier, entries.length])),
  problems, verdict: problems.length ? `FAIL (${problems.length} problems)` : 'PASS'};
const output = values.output || new URL('spot-check-report.json', import.meta.url);
fs.writeFileSync(output, JSON.stringify(report, null, 1) + '\n');
console.log(JSON.stringify(report, null, 1));
if (problems.length) process.exitCode = 1;
