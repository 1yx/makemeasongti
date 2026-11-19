import fs from 'node:fs';
import assert from 'node:assert/strict';
import {json, read, sha} from '../../validation-inputs.mjs';
import {geometry, inlineModule, preview} from '../../validation-preview.mjs';

const directory = new URL('./', import.meta.url), base = 'scripts/technical-validation/';
const data = json(base + 'samples.json');
const reports = new Map(json('scripts/alignment-validation/report-1024.json').results.map(row => [row.char, row]));
function choose(pool) {
  pool.sort((a, b) => a.count - b.count || a.char.codePointAt(0) - b.char.codePointAt(0));
  assert.ok(pool.length >= 8);
  return Array.from({length: 8}, (_, i) => pool[Math.floor((i + 0.5) * pool.length / 8)]);
}
const groups = {
  missing: choose(data.samples.filter(s => s.medians == null)),
  crossing: choose(data.samples.filter(s => s.count <= 14 && s.char !== '十' && reports.get(s.char)?.overlap?.crossings?.length)),
  complex: choose(data.samples.filter(s => s.count >= 15 && reports.get(s.char)?.overlap)),
};
const samples = Object.entries(groups).flatMap(([cost_group, rows]) => rows.map(row => ({...row, cost_group})));
assert.equal(new Set(samples.map(row => row.char)).size, 24);
const baseGeometry = geometry(), alignment = inlineModule(read('scripts/alignment-validation/alignment.js'));
const pipeline_sha256 = sha(baseGeometry + alignment);
Object.assign(data, {samples, pipeline_sha256, storage_key: 'makemeasongti-cost-' + pipeline_sha256.slice(0, 16)});
fs.writeFileSync(new URL('samples.json', directory), JSON.stringify(data, null, 2));
const page = read(base + 'index.html').replace('<title>笔画技术验证</title>', '<title>人工成本验证</title>')
  .replace('<h1>笔画技术验证</h1>', () => '<h1>人工成本验证</h1>' + fs.readFileSync(new URL('panel.html', directory), 'utf8'))
  .replace('最近中心线切分基线。', '自动候选采用边界框对齐与交叉重叠恢复。');
preview(directory, data, [baseGeometry, alignment, inlineModule(read(base + 'experiment.js')), fs.readFileSync(new URL('cost.js', directory), 'utf8')].join('\n'), page);
const records = new URL('records.json', directory);
if (!fs.existsSync(records)) fs.writeFileSync(records, JSON.stringify({pipeline_sha256, measurement_status: 'not_started',
  records: samples.map(s => ({char: s.char, group: s.cost_group, outcome: 'pending', seconds: {}, machine_ms: 0, note: '', human_confirmed: false, revisions: 0}))}, null, 2));
console.log('Prepared 24 tasks');
