import assert from 'node:assert/strict';
import {json, read} from '../validation-inputs.mjs';
import {geometry, inlineModule, preview} from '../validation-preview.mjs';

const samples = json('scripts/technical-validation/samples.json');
assert.equal(samples.samples.length, 128);
const code = [geometry(), ...['alignment.js', 'experiment.js'].map(file => inlineModule(read('scripts/alignment-validation/' + file)))].join('\n');
preview(new URL('./', import.meta.url), samples, code);
console.log('Open scripts/alignment-validation/preview.html');
