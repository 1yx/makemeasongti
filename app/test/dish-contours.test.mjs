// The first vertex of the 皿 in 蠲 lies inside the falling stroke above it.
// Its five cut regions must have the same outlines in isolation and in situ.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';

const input=JSON.parse(fs.readFileSync(new URL('../../data/font-inputs/8832.json',import.meta.url)));
const cuts=[
 [[183.296,315.392],[231.424,315.392]], [[275.456,315.392],[323.584,315.392]],
 [[183.296,56.32],[231.424,64.512]], [[275.456,71.68],[323.584,79.872]],
 [[136.192,49.152],[83.968,40.96]], [[369.664,88.064],[421.888,97.28]],
 [[136.192,315.392],[149.504,345.088]],
];
const contours=tool.svg.convertSVGPathToPaths(input.path);
const dish=contours.filter(path=>path.every(s=>s.start[0]<500&&s.start[1]<380));
assert.equal(dish.length,4);
const local=tool.stroke_extractor.getStrokes(tool.svg.convertPathsToSVGPath(dish),cuts);
const whole=tool.stroke_extractor.getStrokes(input.path,cuts);
assert.equal(local.strokes.length,5);
assert.equal(whole.log.length,0);
assert.ok(local.strokes.every(s=>whole.strokes.includes(s)));
