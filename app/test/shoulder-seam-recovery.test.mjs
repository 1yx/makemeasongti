// 缺轮廓证据的撇竖接缝（OpenSpec recover-supported-ren-shoulder-seams）：僎 的亻槽位两笔不像撇竖（撇头连到右部、撇尾并进竖），
// 在槽位轮廓上枚举接点对与错刀组合重提后，按「其余笔旧中线 ≥60% 落在同一新区、剩下两区 medianShape 认撇竖」接受；
// 修后 shoulder_checks 为 ok，候选记 shoulder_seam 的加删桥；正常亻字不受影响；无可行组合时保留 insufficient 并给出证据。
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {generate} from '../lib/production-core.mjs';
import {recoverShoulderSeam} from '../lib/bridges/ren-shoulder-apply.mjs';
import {looksLikePieShu} from '../lib/bridges/ren-shoulder-apply.mjs';
import {contains} from '../../scripts/stroke-junction-validation/lib.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url)),dir=path.join(root,'data');
const ctx=createContext(root,dir),read=ctx.read;
ctx.read=file=>file.startsWith(path.join(dir,'reviews')+path.sep)?null:read(file);
const candidates=createCandidates(ctx,{});
const build=async(char,flags={deep_recovery:true})=>generate({...await candidates.inputFor(char),...flags},candidates.entry(char),ctx.catalog.models,null,null,candidates.referenceFor(char),[]);

test('僎：亻的接缝补回——删掉把撇头连到右部的刀、补竖左缘的接缝刀；两笔像撇竖，其余笔按旧中线认领，shoulder_checks 转为 ok',async()=>{
  const out=await build('僎');
  assert.equal(out.raw.length,14);
  const check=out.shoulder_checks.find(c=>c.kind==='亻');
  assert.equal(check.status,'ok','修复前：insufficient（槽位两笔不像撇、竖）');
  assert.ok(out.shoulder_seam&&out.shoulder_seam.edits,'应记下加删的桥');
  assert.equal(out.shoulder_seam.edits.removed.length,1);assert.equal(out.shoulder_seam.edits.added.length,1);
  assert.ok(looksLikePieShu(out.glyph.medians[0],out.glyph.medians[1]),'第 1、2 笔应像撇、竖');
  const [pie,shu]=[out.glyph.medians[0],out.glyph.medians[1]];
  assert.ok(Math.min(...pie.map(p=>p[0]))<Math.min(...shu.map(p=>p[0]))+60&&Math.max(...pie.map(p=>p[1]))>Math.max(...shu.map(p=>p[1]))-120,'撇在竖左上、竖贯穿上下');
  // 其余十二笔的中线两端都落在自己区域里（按旧中线认领的结果）。
  for(const k of out.sequence.keys()){if(k<2)continue;const line=out.glyph.medians[k];assert.ok(line.every(p=>contains(out.raw[out.order[k]],p)),`第 ${k+1} 笔中线应全程在自己的区域`);}
  assert.ok(!out.reasons.includes('shoulder_insufficient'));
  // 默认路径同样修好。
  const plain=await build('僎',{});
  assert.equal(plain.shoulder_checks.find(c=>c.kind==='亻').status,'ok');
});

test('正常的亻字不受影响；没有可行组合时保留 insufficient 并给出证据（哪几刀可删、几条候选、失败分类）',async()=>{
  // 亿（深度路径本就 insufficient，人工验收的是默认路径）：唯一能认撇竖的组合会把接缝变成 sharp_fold，不接受，候选保持原样。
  const yi=await build('亿');
  assert.equal(yi.shoulder_checks.find(c=>c.kind==='亻').status,'insufficient','修不好的实例不被改成别的状态');
  assert.ok(yi.shoulder_seam&&yi.shoulder_seam.reason==='no_seam_restores_pie_shu','应记证据');
  const plainYi=await build('亿',{});
  assert.ok(plainYi.shoulder_seam===undefined||plainYi.shoulder_seam.reason,'默认路径：要么本就 ok 不搜，要么搜不到只记证据');
  assert.ok(!['sharp_fold','insufficient'].includes(plainYi.shoulder_checks.find(c=>c.kind==='亻')?.status)||plainYi.shoulder_seam?.reason,'不把 insufficient 改成别的坏状态');
  const shi=await build('十');
  const bogus=recoverShoulderSeam({...await candidates.inputFor('十')},candidates.entry('十'),{bridges:shi.bridges,result:{raw:shi.raw,strokes:shi.glyph.strokes,medians:shi.glyph.medians,preserve_bridges:shi.preserve_bridges},order:shi.order.map((_,k)=>k),reversed:[false,false]},{kind:'亻',slot:0,strokes:[1,2]},shi.guide);
  assert.equal(bogus.resolved,false);
  assert.equal(bogus.reason,'no_seam_restores_pie_shu');
  assert.ok(typeof bogus.candidate_cuts==='number'&&typeof bogus.removable==='number'&&bogus.failures,'应给出证据');
});

