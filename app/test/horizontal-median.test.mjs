import assert from 'node:assert/strict';
import {horizontalMedian} from '../lib/bridges/horizontal-median.mjs';

// Short 横 with a triangular right serif, as in 鹿 on the left of 麟.
const path='M 0 0 L 80 0 L 100 15 L 55 68 L 30 30 L 0 30 L 0 0 Z';
const line=[[6,8],[15,15],[35,16],[55,28],[52,60]];
const fixed=horizontalMedian('横',path,line);
assert.deepEqual(fixed.slice(0,3),line.slice(0,3));
assert.ok(fixed.at(-1)[0]>85 && fixed.at(-1)[1]>16 && fixed.at(-1)[1]<22);
assert.deepEqual(horizontalMedian('横',path,[...line].reverse()),[...fixed].reverse());
assert.equal(horizontalMedian('横',path,fixed),fixed);
for(const name of ['提','横折','横钩'])assert.equal(horizontalMedian(name,path,line),line);
const sloping=[[4,8],[24,12],[46,17],[64,21]];
assert.equal(horizontalMedian('横',path,sloping),sloping);

// Native outlines and extracted skeletons of 麟, strokes 8 and 10.
for (const {path, old, fixed} of [
  {"path":"M 299.008 275.456 L 274.432 233.472 L 244.736 233.472 L 244.736 202.752 L 320.512 202.752 Q 340.992 202.752 344.064 219.136 Q 336.896 231.424 326.144 244.224 Q 315.392 257.024 307.2 266.24 L 299.008 275.456 Z","old":[[252,210],[260,218],[283,218],[303,230],[300,268]],"fixed":[[252,210],[260,218],[283,218],[340,218]]},
  {"path":"M 452.608 276.48 L 427.008 234.496 L 400.384 234.496 L 400.384 203.776 L 473.088 203.776 Q 493.568 203.776 496.64 220.16 Q 489.472 232.448 478.72 245.248 Q 467.968 258.048 460.288 267.264 L 452.608 276.48 Z","old":[[407,227],[416,219],[437,220],[456,231],[453,269]],"fixed":[[407,227],[416,219],[437,220],[491,223]]}
]) assert.deepEqual(horizontalMedian('横', path, old), fixed);
