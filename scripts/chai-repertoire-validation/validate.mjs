import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {parseArgs} from 'node:util';
import {Repertoire} from '../../app/lib/repertoire.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const sha = value => createHash('sha256').update(value).digest('hex');
const {values} = parseArgs({options: {input: {type: 'string'}}});
const input = values.input ? path.resolve(values.input) : path.join(root, 'vendor/hanzi-chai-repertoire/repertoire.json.deflate');
const packed = fs.readFileSync(input);
const repertoire = new Repertoire(packed);
const {db} = repertoire;
const tiers = [1, 2, 3].map(n => read(`vendor/gsc/gsc_tier_${n}.txt`).trim().split(/\r?\n/).filter(line => line.trim()).map(line => line.trim().split(/\s+/).at(-1)));
const gsc = tiers.flat();
assert.equal(gsc.length, 8105);
assert.equal(new Set(gsc).size, 8105);
const classifierText = read('vendor/hanzi-chai/packages/hanzi-chai/src/classifier.ts');
const block = classifierText.match(/const 默认分类器 = \{([\s\S]*?)\n\};/)[1];
const classifier = new Map([...block.matchAll(/^\s*(\S+):\s*([1-5]),/gm)].map(([, feature, code]) => [feature, code]));
assert.equal(classifier.size, 41);
const [header, ...lines] = read('vendor/tsv/汉字笔顺表_通用规范汉字8105.tsv').replace(/^\ufeff/, '').trimEnd().split(/\r?\n/);
const columns = header.split('\t');
const tsv = new Map(lines.map(line => {
  const cells = line.split('\t');
  return [cells[columns.indexOf('汉字')], {count: Number(cells[columns.indexOf('笔画数')]), code: cells[columns.findIndex(k => k.startsWith('笔顺码'))]}];
}));
const strokeCode = strokes => strokes.map(([feature]) => {
  assert.ok(classifier.has(feature), `未知笔画类型 ${feature}`);
  return classifier.get(feature);
}).join('');
const failures = [], mismatches = [], countMatches = new Set(), sequenceMatches = new Set(), used = new Set();
for (const char of gsc) {
  try {
    const strokes = repertoire.expand(char);
    const code = strokeCode(strokes);
    const expected = tsv.get(char);
    if (strokes.length === expected.count) countMatches.add(char);
    if (code === expected.code) sequenceMatches.add(char);
    else mismatches.push({char, chai_count: strokes.length, tsv_count: expected.count, chai_code: code,
      tsv_code: expected.code, features: strokes.map(s => s[0]), glyph: repertoire.selected(char)[1]});
  } catch (error) {
    failures.push({char, error: error.message});
  }
  try { repertoire.closure(char, used); } catch {}
}
const validUsed = [];
for (const char of used) {
  try { validUsed.push(repertoire.selected(char)[1]); } catch {}
}
const targets = JSON.parse(read('scripts/radical-transfer-validation/inputs.json')).targets.map(t => t.char);
const samples = {};
for (const char of new Set(['珌', '必', '心', '王', '国', '建', ...targets])) {
  try {
    const strokes = repertoire.expand(char);
    samples[char] = {glyph: repertoire.selected(char)[1], features: strokes.map(s => s[0]), code: strokeCode(strokes),
      origins: strokes.map(([, source, index]) => ({char: source, stroke_index: index})), depends_on_bi: repertoire.closure(char).has('必')};
  } catch (error) { samples[char] = {error: error.message}; }
}
assert.equal(samples.珌.code, '112145434');
assert.equal(samples.国.code, '25112141');
assert.equal(samples.建.code, '51111254');
assert.deepEqual(samples.必.origins, ['心', '心', '心', '必', '心'].map((char, i) => ({char, stroke_index: Math.min(i, 3)})));
const countTypes = glyphs => glyphs.reduce((counts, {type}) => {
  counts[type] = (counts[type] || 0) + 1;
  return counts;
}, {});
const missingMedians = gsc.filter(char => !fs.existsSync(path.join(root, 'vendor/makemeahanzi-medians', char + '.json')));
const tierSummary = chars => ({total: chars.length, present: chars.filter(ch => db.has(ch)).length,
  count_matches: chars.filter(ch => countMatches.has(ch)).length, sequence_matches: chars.filter(ch => sequenceMatches.has(ch)).length});
const report = {
  source: {url: 'https://chaifen.app/data/0.4.0/repertoire.json.deflate', file: input.startsWith(root) ? path.relative(root, input) : input,
    sha256: sha(packed), bytes: packed.length, classifier_sha256: sha(classifierText),
    code_commit: execFileSync('git', ['-C', path.join(root, 'vendor/hanzi-chai'), 'rev-parse', 'HEAD'], {encoding: 'utf8'}).trim()},
  selection: 'First G-compatible glyph; upstream tag-priority fallback for dependencies; upstream skips out-of-range stroke references, recorded below; strict order consumption checks; no geometric transformations.',
  records: db.size, glyph_types: countTypes([...db.values()].flatMap(r => r.glyphs)),
  gsc: {...tierSummary(gsc), tiers: Object.fromEntries(tiers.map((chars, i) => [i + 1, tierSummary(chars)])),
    expanded: gsc.length - failures.length, missing_upstream_medians: missingMedians.length,
    missing_medians_expandable: missingMedians.filter(ch => sequenceMatches.has(ch)).length,
    non_bmp: gsc.filter(ch => ch.codePointAt(0) > 0xffff).length, failures, mismatches},
  used_records: validUsed.length, used_types: countTypes(validUsed),
  dependency_tag_fallbacks: repertoire.fallbackTags, skipped_references: repertoire.skippedReferences,
  bi_targets: {total: targets.length, expanded: targets.filter(ch => !samples[ch].error).length,
    depends_on_bi: targets.filter(ch => samples[ch].depends_on_bi).length,
    direct_right_bi: targets.filter(ch => samples[ch].glyph?.operator === '⿰' && samples[ch].glyph.operandList.at(-1) === '必').length},
  samples,
};
const sorted = (_, value) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value;
fs.writeFileSync(new URL('report.json', import.meta.url), JSON.stringify(report, sorted, 2) + '\n');
fs.writeFileSync(new URL('mismatches.txt', import.meta.url), mismatches.map(r => r.char).join('') + '\n');
console.log(JSON.stringify({records: report.records, ...tierSummary(gsc), failures: failures.length, mismatches: mismatches.length}));
if (failures.length || mismatches.length || countMatches.size !== gsc.length) process.exitCode = 1;
