// Manual-record validation and glyph export (Phase 2.3 path).
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {validateManual,manualGlyph} from './manual-core.mjs';

const input={char:'厂',hash:'abc'};
const base={char:'厂',hash:'abc',note:'',strokes:['M 0 0 L 10 0 L 10 10 L 0 10 L 0 0 Z'],medians:[[[0,0],[10,10]]]};

test('accepts a well-formed record and exports an exact glyph',()=>{
 assert.equal(validateManual(base,input),true);
 const glyph=manualGlyph(base);
 assert.deepEqual(Object.keys(glyph).sort(),['char','medians','strokes']);
 assert.equal(glyph.char,'厂');assert.deepEqual(glyph.medians[[0]][0],[0,0]);
});

test('rejects char or outline mismatches',()=>{
 assert.throws(()=>validateManual({...base,char:'三'},input),/字符不匹配/);
 assert.throws(()=>validateManual({...base,hash:'different'},input),/轮廓来源已变化/);
});

test('rejects malformed strokes and medians',()=>{
 assert.throws(()=>validateManual({...base,strokes:['L 0 0']},input),/必须以 M 开始/);
 assert.throws(()=>validateManual({...base,strokes:['M netherlands']},input),/无法解析/);
 assert.throws(()=>validateManual({...base,strokes:['M 0 0 L 10 0 L 10 10 L 0 10 Z']},input),/无法解析/);
 assert.throws(()=>validateManual({...base,medians:[[[0,0]]]},input),/两个有限坐标点/);
 assert.throws(()=>validateManual({...base,medians:[[[0,Number.NaN]]]},input),/两个有限坐标点/);
 assert.throws(()=>validateManual({...base,medians:[]},input),/数量须一致/);
 assert.throws(()=>validateManual({...base,note:'x'.repeat(501)},input),/备注无效/);
});
