import assert from 'node:assert/strict';
import fs from 'node:fs';
import {applyExtraEndpoints,bridgeAbove,extract} from '../lib/bridge-core.mjs';

const input=JSON.parse(fs.readFileSync(new URL('../../data/font-inputs/77dc.json',import.meta.url)));
const support=[[307.2,473.088],[225.28,473.088]],source=[242.688,329.728];
const cuts=[[[718.848,771.072],[733.184,807.936]],support,[[299.008,611.328],[282.624,626.688]]];
const hit=bridgeAbove(source, cuts);
assert.deepEqual(hit,{point:[242.688,473.088],bridge:support});
const withPoint=applyExtraEndpoints(input,[{...hit,projection:'up'}]);
const before=extract(input,cuts);
const after=extract(withPoint,[...cuts,[source,hit.point]]);
assert.equal(before.raw.length,8);
assert.equal(after.raw.length,9);
assert.equal(before.raw.filter(p=>after.raw.includes(p)).length,7);
assert.ok(after.medians.every(Boolean));
assert.equal(after.log.length,0);
assert.deepEqual(extract(withPoint,cuts).raw,before.raw);
assert.throws(()=>bridgeAbove([242.688,850],cuts),/正上方没有/);
