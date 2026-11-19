import fs from 'node:fs';
import assert from 'node:assert/strict';

const phases = new Set(['medians', 'outline', 'review', 'rework', 'reference']);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const samples = read(new URL('samples.json', import.meta.url));
const data = read(process.argv[2] || new URL('records.json', import.meta.url));
assert.equal(data.pipeline_sha256, samples.pipeline_sha256, 'Different pipeline version');
assert.equal(data.records.length, 24);
assert.equal(samples.samples.length, data.records.length);
const validTime = value => Number.isFinite(value) && value >= 0;
const sum = values => values.reduce((a, b) => a + b, 0);
const total = row => sum(Object.values(row.seconds));
const round = value => Number(value.toFixed(2));
for (const [i, row] of data.records.entries()) {
  const sample = samples.samples[i];
  assert.equal(row.char, sample.char);
  assert.equal(row.group, sample.cost_group);
  assert.ok(['pending', 'complete', 'blocked'].includes(row.outcome));
  assert.ok(row.seconds && typeof row.seconds === 'object' && !Array.isArray(row.seconds));
  assert.ok(Object.entries(row.seconds).every(([key, value]) => phases.has(key) && validTime(value)));
  assert.ok(validTime(row.machine_ms));
  if (row.outcome === 'complete') assert.ok(row.human_confirmed && row.glyph && row.seconds.review > 0);
}
const groups = {};
for (const group of ['missing', 'crossing', 'complex']) {
  const pool = data.records.filter(row => row.group === group);
  const completed = pool.filter(row => row.outcome === 'complete').map(total).sort((a, b) => a - b);
  const n = completed.length, spent = sum(pool.map(total));
  const blocked = pool.filter(row => row.outcome === 'blocked');
  groups[group] = {
    tasks: pool.length, completed: n, blocked: blocked.length, measured: pool.filter(row => total(row) > 0).length,
    human_seconds_including_unfinished: round(spent), machine_seconds: round(sum(pool.map(row => row.machine_ms)) / 1000),
    completed_median_seconds: n ? round((completed[Math.floor((n - 1) / 2)] + completed[Math.floor(n / 2)]) / 2) : null,
    completed_mean_seconds: n ? round(sum(completed) / n) : null,
    spent_seconds_per_completed_including_unfinished: n ? round(spent / n) : null,
    rework_seconds: round(sum(pool.map(row => row.seconds.rework || 0))),
    blocked_reasons: blocked.map(row => ({char: row.char, reason: row.note})),
  };
}
console.log(JSON.stringify({measurement_status: data.records.some(row => total(row) > 0) ? 'measured' : 'not_started', full_dataset_estimate: null, groups}, null, 2));
