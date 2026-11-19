// Rebuild the preview from the fixed 128-character experiment baseline.
import assert from 'node:assert/strict';
import {bytes, json, read, sha, tsvRows, codeKey} from '../validation-inputs.mjs';
import {geometry, inlineModule, preview} from '../validation-preview.mjs';

const data = json('scripts/technical-validation/samples.json');
assert.equal(data.samples.length, 128);
assert.equal(new Set(data.samples.map(sample => sample.char)).size, 128);
assert.equal(sha(bytes('vendor/wenjin/ttf/WenJinMinchoP0-Regular.ttf')), data.font_sha256);
const rows = new Map(tsvRows().map(row => [row.汉字, row]));
for (const sample of data.samples) {
  const row = rows.get(sample.char);
  assert.equal(sample.count, Number(row.笔画数));
  assert.equal(sample.sequence, row[codeKey]);
}
preview(new URL('./', import.meta.url), data, geometry() + '\n' + inlineModule(read('scripts/technical-validation/experiment.js')));
console.log('Prepared 128 fixed samples. Open scripts/technical-validation/preview.html');
