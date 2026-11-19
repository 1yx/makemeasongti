import fs from 'node:fs';
import {json, read, sha} from '../validation-inputs.mjs';
import {geometry, inlineModule, preview} from '../validation-preview.mjs';

const directory = new URL('./', import.meta.url);
const data = json('scripts/technical-validation/samples.json');
data.samples = [...'珌𫘜十木'].flatMap(char => {
  const sample = data.samples.find(s => s.char === char);
  if (!sample) throw Error(`Missing sample ${char}`);
  if (!'珌𫘜'.includes(char)) return [sample];
  const file = new URL(`inputs/${char}.json`, directory);
  if (!fs.existsSync(file)) { console.log(`Pending manual input: ${file.pathname}`); return []; }
  const input = fs.readFileSync(file);
  return [{...sample, input_glyph: JSON.parse(input), input_sha256: sha(input)}];
});
fs.writeFileSync(new URL('samples.json', directory), JSON.stringify(data));
preview(directory, data, [geometry(), ...['alignment-validation/alignment.js', 'stroke-cap-validation/caps.js', 'stroke-cap-validation/experiment.js']
  .map(file => inlineModule(read('scripts/' + file)))].join('\n'));
console.log(`Prepared ${data.samples.length} cases`);
