import assert from 'node:assert/strict';
import test from 'node:test';
import {strokeReview} from '../geometry/stroke-review.mjs';

const line = [[0,0],[360,180]];
const taper = 'M 0 -50 L 360 172 L 360 188 L 0 50 Z';
function check(path, median=line, name='横', guide=median) {
  return strokeReview({strokes:[path],medians:[median]},[[name]],null,[guide]).suspect_strokes;
}

test('右上收细的横画按成稿识别，不依赖部件或五维标签',()=>{
  assert.deepEqual(check(taper),[]);
  assert.deepEqual(check('M 0 10 L 320 10 L 320 -10 L 0 -10 Z',[[0,0],[320,0]]),[]);
  assert.deepEqual(check(taper,line,'横',[...line].reverse()),[1]);
});

test('缺少轮廓、等宽、断面分离、异常缺口及中线偏离仍复核',()=>{
  for(const path of [
    null, 'M 0 -30 L 360 150 L 360 210 L 0 30 Z',
    taper+' M 80 40 L 80 45 L 90 45 Z',
    'M 0 -50 L 360 172 L 360 188 L 200 127 L 180 91 L 160 111 L 0 50 Z',
    'M 0 -50 L 360 172 L 360 188 L 0 50 L 200 108 L 200 103 Z'
  ]) assert.deepEqual(check(path),[1],path);
  assert.deepEqual(check(taper,[[0,0],[200,170],[360,180]]),[1]);
  assert.deepEqual(check(taper,[[0,20],[360,200]]),[1]);
  assert.deepEqual(check(taper,[[0,180],[360,0]]),[1]);
  assert.deepEqual(check(taper,line,'竖'),[1]);
});
