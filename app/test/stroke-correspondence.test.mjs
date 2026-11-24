import assert from 'node:assert/strict';
import {refineCorrespondence} from '../lib/bridges/stroke-correspondence.mjs';

const lines=[[[0,0],[90,0]],[[0,120],[90,120]],[[20,60],[20,0]]];
const guide=[lines[0],lines[1],[[800,900],[800,400]]];
const sequence=[['横'],['横'],['竖']];
// An unrelated bad vertical must neither veto the swap nor be reversed.
const swapped=refineCorrespondence([1,0,2],[true,true,true],lines,guide,sequence);
assert.deepEqual(swapped,{order:[0,1,2],reversed:[false,false,true]});
// Ambiguous near-coincident strokes keep their existing correspondence.
const near=lines.map((line,i)=>i!==1?line:line.map(([x,y])=>[x,y-115]));
assert.deepEqual(refineCorrespondence([1,0,2],[false,false,true],near,near,sequence),
 {order:[1,0,2],reversed:[false,false,true]});
