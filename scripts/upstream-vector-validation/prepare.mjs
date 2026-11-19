import fs from 'node:fs';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {loadFonts, extractGlyph} from '../../app/lib/font-extract.mjs';
import {root, json} from '../validation-inputs.mjs';
const destination = new URL('inputs.json', import.meta.url);
// Keep the checked-in, original-coordinate Arphic controls as fixed fixtures.
const controls = JSON.parse(fs.readFileSync(new URL('arphic-controls.json', import.meta.url)));
assert.deepEqual(controls.map(row => row.char), ['十', '木']);
const fonts = loadFonts(fileURLToPath(new URL('vendor/wenjin/ttf/', root))).filter(font => font.name.includes('P0-'));
const {samples} = json('scripts/technical-validation/samples.json');
const cases = [...'珌𫘜十木'].map(char => ({
  font: 'WenJin', char, expected_count: samples.find(sample => sample.char === char).count,
  path: extractGlyph(fonts, char).path,
}));
fs.writeFileSync(destination, JSON.stringify([...cases, ...controls], null, 2));
console.log('Prepared four WenJin outlines and reused two fixed Arphic controls');
