// 逐笔几何复核：按笔名的中线形状与重复部件检查。冻结样本来自 scripts/production/miscut-samples-20261124.json，
// 独立样本取未参与标定的 automatic_pass 产物。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {test} from 'node:test';
import {skeleton} from '../lib/bridges/skeleton.mjs';
import {strokeGeometryReview,repeatComponentChecks,repeatedOperandAtoms} from '../lib/bridges/stroke-geometry.mjs';

const root=new URL('../../',import.meta.url).pathname;
const read=file=>JSON.parse(fs.readFileSync(root+file,'utf8'));
const catalog=read('data/catalog.json');
const frozen=read('scripts/production/miscut-samples-20261124.json');
const sample=char=>frozen.types.flatMap(t=>t.samples).find(s=>s.char===char);
const review=(char,glyph)=>strokeGeometryReview(glyph,catalog.characters[char].sequence,{atoms:skeleton(char,catalog.models)}).hits;
const gitShow=spec=>JSON.parse(execFileSync('git',['show',spec],{cwd:root,encoding:'utf8'}));
const strokes=hits=>hits.map(h=>h.stroke);

test('冻结的退回版本在人工指出的笔画上命中',()=>{
 const expected={辉:[12],肆:[10],赜:[4],群:[5,7],牁:[5,9],艴:[2],魏:[2,10,13],馧:[6,8],𬌗:[2],彟:[1,3,7,8,14]};
 for(const [char,human] of Object.entries(expected)){
  const s=sample(char);
  assert.ok(s?.before_glyph,char+' 的修前版本可复现');
  const hits=strokes(review(char,s.before_glyph));
  assert.ok(human.some(n=>hits.includes(n)),`${char} 修前应命中 ${human} 之一，实际 ${hits}`);
 }
});

test('人工修正后的产物上对应告警全部解除',()=>{
 for(const type of frozen.types)for(const s of type.samples){
  if(!s.before_glyph)continue;
  const before=strokes(review(s.char,s.before_glyph)),after=strokes(review(s.char,read('data/reviewed/'+s.char+'.json')));
  for(const n of before)assert.ok(!after.includes(n)||!(s.human_suspect||[]).includes(n),`${s.char} 修后第 ${n} 笔仍命中`);
 }
});

test('27 个已确认版本不误拦',()=>{
 for(const char of '所斜斟斯新棘歧氓瓴瓻甑甗甥疏皕胡虤融谿豨赧赫靛韧韫韬鸵')assert.deepEqual(review(char,gitShow(`d48c31b9:data/reviewed/${char}.json`)),[],char);
});

test('未参与标定的自动产物：并入相邻笔画的横、竖被定位（冻结于 f48a2dae 的旧产物）',()=>{
 // 这些字在 2026-11-25 的全量清扫中被重新生成并自动验收，旧错例不再落盘，故冻结为固定样本。
 const frozen=read('app/test/fixtures/independent-merges-20261125.json');
 for(const [char,expected] of Object.entries(frozen.expected)){
  const sample=frozen.glyphs[char];
  const hits=strokeGeometryReview({strokes:sample.strokes,medians:sample.medians},sample.sequence.map(f=>[f]),{atoms:skeleton(char,catalog.models)}).hits.map(h=>h.stroke);
  for(const n of expected)assert.ok(hits.includes(n),`${char} 第 ${n} 笔应命中，实际 ${hits}`);
 }
});

test('重复部件：左右捺变点不比较，其余同名笔画对齐后须一致',()=>{
 for(const char of '从双林朋羽弱兢皕'){
  const atoms=skeleton(char,catalog.models);
  assert.ok(repeatedOperandAtoms(atoms),char+' 应识别为重复部件');
  assert.deepEqual(review(char,read('data/reviewed/'+char+'.json')),[],char);
 }
 const atoms=skeleton('朋',catalog.models),glyph=read('data/reviewed/朋.json');
 const slots=repeatedOperandAtoms(atoms);
 const moved={...glyph,medians:glyph.medians.map((m,i)=>i===slots[1][2]?m.map(([x,y])=>[x-180,y+90]):m)};
 const hits=repeatComponentChecks(moved,catalog.characters['朋'].sequence,atoms);
 assert.deepEqual(hits.map(h=>h.stroke),[slots[1][2]+1]);
 assert.deepEqual(strokeGeometryReview(glyph,catalog.characters['朋'].sequence,{atoms:null}).missing,['skeleton']);
});

test('没有骨架时只做形状检查并标记缺证据',()=>{
 const glyph=read('data/reviewed/朋.json');
 const {hits,missing}=strokeGeometryReview(glyph,catalog.characters['朋'].sequence,{});
 assert.deepEqual(hits,[]);
 assert.deepEqual(missing,['skeleton']);
});
