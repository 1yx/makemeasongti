import assert from 'node:assert/strict';
import fs from 'node:fs';
import {extract} from '../lib/bridge-core.mjs';
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';

const input=JSON.parse(fs.readFileSync(new URL('../../data/font-inputs/8fa3.json',import.meta.url)));
const cuts=[
 [[659.456,346.112],[720.896,346.112]], [[623.616,315.392],[737.28,315.392]],
 [[720.896,346.112],[720.896,290.816]], [[659.456,230.4],[659.456,346.112]],
];
const original=tool.stroke_extractor.getStrokes(input.path,cuts);
assert.ok(original.log.some(e=>e.message==='Stroke extraction missed some path segments.'));
const repaired=extract(input,cuts);
assert.equal(repaired.log.length,0);
assert.deepEqual([...repaired.raw.slice(0,-1)],[...original.strokes]);
const falling=repaired.raw.at(-1);
assert.ok(falling.includes('720.896 315.392')); // Real intersection of the two cuts.
assert.ok(falling.includes('1005.568 54.272')); // Native tip of the right-falling stroke.
assert.ok(repaired.medians.at(-1).length>=2);
