import assert from 'node:assert/strict';
import fs from 'node:fs';
import {extract,endpointsFor,validateBridges,mergePieces} from './bridge-core.mjs';
const input=JSON.parse(fs.readFileSync(new URL('../scripts/upstream-vector-validation/inputs.json',import.meta.url))).find(x=>x.char==='十'&&x.font==='WenJin');
const {bridges,endpoints}=endpointsFor(input),before=extract(input,bridges);
assert.equal(before.raw.length,3);
assert.throws(()=>validateBridges([[[0,0],[1,1]]],endpoints));
let success;
for(let i=0;i<3;i++)for(let j=i+1;j<3;j++)try{const result=mergePieces(input,bridges,[i,j]);success={...result,selected:[i,j]};break;}catch{}
assert.ok(success,'A real split stroke must be mergeable');
validateBridges(success.bridges,endpoints);
const after=extract(input,success.bridges);assert.equal(after.raw.length,2);assert.ok(after.medians.every(Boolean));
assert.equal(extract(input,bridges).raw.length,3,'Undo must restore the original extraction');
assert.throws(()=>mergePieces(input,bridges,[0]));
console.log(JSON.stringify({before:3,after:2,selected:success.selected,removed:success.removed,medians:after.medians.map(m=>m.length),undo:true}));
// Regression: 珌's slant stroke is separated by another stroke; deleting bridges alone cannot merge it.
const bi=JSON.parse(fs.readFileSync(new URL('../scripts/upstream-vector-validation/inputs.json',import.meta.url))).find(x=>x.char==='珌'&&x.font==='WenJin');
const bb=endpointsFor(bi).bridges,original=JSON.stringify(bb),crossingMerge=mergePieces(bi,bb,[9,10]);
// Regression: unrounded samples made Voronoi.closeCells() fail for region 8.
const biBefore=extract(bi,bb),median8=biBefore.medians[7];
assert.ok(median8?.length>=2,'珌 region 8 must have a median');
assert.ok(median8.every(p=>p.length===2&&p.every(Number.isFinite)));
assert.deepEqual(extract(bi,bb).medians[7],median8,'Repeated extraction must be stable');
assert.equal(crossingMerge.added.length,2);assert.equal(crossingMerge.removed.length,0);
assert.equal(extract(bi,crossingMerge.bridges).raw.length,10);assert.equal(JSON.stringify(bb),original,'Search must not mutate the original bridges');
assert.throws(()=>mergePieces(bi,bb,[0,10]),e=>e.code==='MERGE_UNAVAILABLE');
console.log('珌 regions 10+11: 11→10, two crossing bridges added; unrelated selection refused safely.');
