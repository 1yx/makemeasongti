import assert from 'node:assert/strict';
import fs from 'node:fs';
import {extractGlyph,loadFonts} from './font-extract.mjs';
import {fixStrokes} from '../../scripts/upstream-vector-validation/tool.mjs';
import {extract,endpointsFor,validateBridges,mergePieces} from './bridge-core.mjs';
const input=JSON.parse(fs.readFileSync(new URL('../../scripts/upstream-vector-validation/inputs.json',import.meta.url))).find(x=>x.char==='十'&&x.font==='WenJin');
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
const bi=JSON.parse(fs.readFileSync(new URL('../../scripts/upstream-vector-validation/inputs.json',import.meta.url))).find(x=>x.char==='珌'&&x.font==='WenJin');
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
// A user-confirmed horizontal cut must not grow a rounded start on the vertical stroke.
const tee={path:'M 0 100 L 20 100 L 20 20 L 30 20 L 30 100 L 50 100 L 50 120 L 0 120 L 0 100 Z'};
const cut=[[[20,100],[30,100]]],normal=extract({...tee,cut_style:'rounded'},cut),preserved=extract({...tee,preserve_bridges:cut},cut);
assert.equal(normal.raw.length,2);
assert.ok(normal.strokes.some((p,i)=>p!==normal.raw[i]&&p.includes(' C ')),'Default caps remain available');
assert.equal(JSON.stringify(extract(tee,cut).strokes),JSON.stringify(preserved.raw),'Default bridge cuts stay straight');
assert.equal(JSON.stringify(preserved.strokes),JSON.stringify(preserved.raw),'Explicit cut preserves native coordinates and its flat boundary');
assert.deepEqual(normal.strokes,fixStrokes(normal.raw,{preservePrecision:true}),'Unprotected strokes retain caps without rounding native coordinates');
assert.deepEqual(preserved.medians,normal.medians,'Cut preservation must not change middle-line ordering');
console.log('Explicit bridge cut: native flat start preserved; default caps and medians unchanged.');

// 嚭: the cap of the vertical and its stem meet at a single point.
{
 const input=extractGlyph(loadFonts('vendor/wenjin/ttf'),'嚭');
 const path=input.contours.find(p=>p.includes('814.08 632.832'));
 const local={path};
 const key=b=>b.map(p=>p.join(',')).sort().join('|');
 const chord=[[718.848,540.672],[792.576,641.024]];
 const cuts=endpointsFor(local).bridges.filter(b=>key(b)!==key(chord));
 const pieces=extract(local,cuts).raw;
 const selected=['814.08 632.832','783.36 319.488'].map(vertex=>pieces.findIndex(p=>p.includes(vertex)));
 const merged=mergePieces(local,cuts,selected);
 assert.equal(merged.removed.length,2);
 assert.deepEqual(merged.added.map(key),[key(chord)]);
 const result=extract(local,merged.bridges);
 assert.equal(result.raw.length,pieces.length-1);
 assert.ok(result.raw.some(p=>p.includes('814.08 632.832')&&p.includes('783.36 319.488')));
 assert.ok(result.medians.every(Boolean));
}
