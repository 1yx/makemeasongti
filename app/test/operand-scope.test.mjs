// 嵌套操作数的范围取法（OpenSpec nested-operand-templates 2.1–2.3）：按引导线归属选区域 → 带接缝的范围；⿰ 的原取法收不全时先试另一槽位的补集、
// 再试引导线；原取法完整的 ⿰ 字不变；范围一致性校验用的「操作数引导点落在哪些区域」。
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {endpointsFor, extract} from '../lib/bridge-core.mjs';
import {skeleton} from '../lib/production-core.mjs';
import {bounds, fit} from '../lib/bridges/shared.mjs';
import {operandScopeByGuide, selectOperandRegions, operandStrokes, operandRegions, resolveOperandPath, scopeIncomplete, GUIDE_MIN} from '../lib/bridges/operand-scope.mjs';
import {applyComponentBridge} from '../lib/bridges/left-ren-template.mjs';
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const ctx=createContext(root,root+'data');
const candidates=createCandidates(ctx,{});
const models=ctx.catalog.models;

// 原生切分的结果与各笔引导线（同 generate.mjs 的贴附：纵轴翻转）。
async function fixture(char){
  const input=await candidates.inputFor(char);
  const nativeInput={...input,cap_precision:'native',cut_style:'straight'};
  const bridges=endpointsFor(nativeInput).bridges;
  const atoms=skeleton(char,models);
  const target=bounds(tool.svg.convertSVGPathToPaths(input.path).flat().flatMap(s=>[s.start,s.end]));
  const guide=atoms.map(a=>fit(a.points,bounds(atoms.flatMap(x=>x.points)),[target[0],target[3],target[2],target[1]]));
  return {input:nativeInput,bridges,result:extract({...input,cut_style:'straight'},bridges),atoms,guide};
}
const strokesOf=(char,atoms,path)=>operandStrokes(atoms,char,{path,...resolveOperandPath(models,char,path)});

test('骨架路径取笔：森 顶上的木是 1–4、底下的林是 5–12；絮 的 女 是 1–3、口 是 4–6、糸 是 7–12',()=>{
  const sen=skeleton('森',models);
  assert.deepEqual(strokesOf('森',sen,[0]),[0,1,2,3]);
  assert.deepEqual(strokesOf('森',sen,[1]),[4,5,6,7,8,9,10,11]);
  assert.deepEqual(strokesOf('森',sen,[1,1]),[8,9,10,11]);
  const xu=skeleton('絮',models);
  assert.deepEqual(strokesOf('絮',xu,[0,0]),[0,1,2]);
  assert.deepEqual(strokesOf('絮',xu,[0,1]),[3,4,5]);
  assert.deepEqual(strokesOf('絮',xu,[1]),[6,7,8,9,10,11]);
  assert.equal(resolveOperandPath(models,'森',[0,0]),null);
});

test('森 顶上木的范围按引导线归属取到上半，不再是左下角的木；底下的林取到下半',async()=>{
  const {input,bridges,result,atoms,guide}=await fixture('森');
  const top=operandScopeByGuide({input,bridges,result,guide,strokes:strokesOf('森',atoms,[0])});
  assert.ok(top,'顶上的木取不到范围');
  assert.equal(top.input.contours.length,1);
  assert.ok(top.box[1]>400&&top.box[3]>=850,`顶上木的范围应在上半：${top.box}`);
  assert.ok(top.box[2]-top.box[0]>600,`顶上的木是扁的整宽：${top.box}`);
  const bottom=operandScopeByGuide({input,bridges,result,guide,strokes:strokesOf('森',atoms,[1])});
  assert.ok(bottom,'底下的林取不到范围');
  assert.ok(bottom.box[3]<500&&bottom.box[0]<50,`底下的林应在下半：${bottom.box}`);
  assert.ok(top.regions.every(r=>!bottom.regions.includes(r)),'两个操作数的区域不相交');
});

test('取不到范围时记原因：絮 的 口 的引导线落不进任何区域',async()=>{
  const {input,bridges,result,atoms,guide}=await fixture('絮');
  const notes=[];
  const scope=operandScopeByGuide({input,bridges,result,guide,strokes:strokesOf('絮',atoms,[0,1])},notes);
  assert.equal(scope,null);
  assert.ok(notes.some(n=>n.stage==='scope'&&/选不出范围/.test(n.detail)),JSON.stringify(notes));
});

test('没有引导点的区域：邻居都已入选或分离且落在入选区域包围盒里时入选',async()=>{
  // 人造结果：四个区域排成一行，中间的区域没有任何引导点，两侧的属于同一操作数，最右边的是别的操作数。
  const result={raw:['M 0 0 L 10 0 L 10 10 L 0 10 L 0 0 Z','M 10 0 L 20 0 L 20 10 L 10 10 L 10 0 Z','M 20 0 L 30 0 L 30 10 L 20 10 L 20 0 Z','M 30 0 L 40 0 L 40 10 L 30 10 L 30 0 Z'],medians:[[],[],[],[]],log:[]};
  const input={contours:result.raw,path:result.raw.join(' '),cap_precision:'native',cut_style:'straight'};
  const bridges=[[[10,0],[10,10]],[[20,0],[20,10]],[[30,0],[30,10]]];
  const guide=[[[1,5],[9,5]],[[21,5],[29,5]],[[31,5],[39,5]]];
  const selected=selectOperandRegions({bridges,result,guide,strokes:[0,1]});
  assert.ok(selected,'应选到区域');
  assert.deepEqual([...selected].sort((a,b)=>a-b),[0,1,2]);
  // 分离的第四个区域（没有切刀通到它）落在入选区域包围盒里也入选，落在外面不入选。
  const far={raw:[...result.raw,'M 40 20 L 45 20 L 45 25 L 40 25 L 40 20 Z'],medians:[],log:[]};
  // 分离的区域（没有切刀通到它）落在入选区域包围盒外面的不入选，里面的入选。
  assert.deepEqual([...selectOperandRegions({bridges,result:far,guide,strokes:[0,1]})].sort((a,b)=>a-b),[0,1,2]);
  const near=selectOperandRegions({bridges,result:{...far,raw:[...result.raw,'M 15 2 L 18 2 L 18 3 L 15 3 L 15 2 Z']},guide,strokes:[0,1]});
  assert.deepEqual([...near].sort((a,b)=>a-b),[0,1,2,4]);
});

test('范围一致性用的归属：森 顶上木的引导点落在它自己的区域里，不会落在左下角木的区域里',async()=>{
  const {result,atoms,guide}=await fixture('森');
  const top=operandRegions(result,guide,strokesOf('森',atoms,[0]));
  const lowerLeft=operandRegions(result,guide,strokesOf('森',atoms,[1,0]));
  assert.ok([...top.values()].reduce((a,b)=>a+b,0)>20);
  assert.ok([...top.keys()].every(r=>!lowerLeft.has(r)));
  // 把顶上木的区域当成左下角木的区域时，左下角木的引导点整片落在「重切出的区域」之外——校验据此拒绝。
  const outside=[...lowerLeft].filter(([region,n])=>!top.has(region)&&n>=GUIDE_MIN);
  assert.ok(outside.length>=1);
});

test('⿰ 的原取法收不全：膨 的 彭 只有 3 条轮廓、0 原生桥，判为不完整；取法完整的不判',async()=>{
  const {input,bridges,result}=await fixture('膨');
  const peng=candidates.automaticComponentsFor('膨').find(t=>t.char==='彭'&&t.slot===1);
  const ordinary={input:{...input,contours:input.contours.filter(p=>{const b=bounds(tool.svg.convertSVGPathToPaths(p).flat().flatMap(s=>[s.start,s.end]));return b[0]>=594;})},endpoints:[]};
  ordinary.input.path=ordinary.input.contours.map(p=>p.replace(/\s+Z$/,'')).join(' ')+' Z';
  ordinary.endpoints=endpointsFor(ordinary.input).endpoints;
  assert.equal(scopeIncomplete(peng,ordinary),true);
  // 月 的范围（左边的轮廓及其孔）完整：凹角够、有原生桥。
  const yue=input.contours.filter(p=>{const b=bounds(tool.svg.convertSVGPathToPaths(p).flat().flatMap(s=>[s.start,s.end]));return b[2]<=360;});
  const yueInput={...input,contours:yue,path:yue.map(p=>p.replace(/\s+Z$/,'')).join(' ')+' Z'};
  const yueTemplate=candidates.automaticComponentsFor('膨').find(t=>t.slot===0);
  assert.equal(scopeIncomplete(yueTemplate,{input:yueInput,endpoints:endpointsFor(yueInput).endpoints}),false);
});

test('膨 的 彭→彭@1 按另一槽位的补集套上：9 条桥与人工产物相同，记录 rescope',async()=>{
  const {input,bridges,result,atoms,guide}=await fixture('膨');
  const template=candidates.automaticComponentsFor('膨').find(t=>t.char==='彭'&&t.slot===1);
  const notes=[];
  const match=applyComponentBridge(input,bridges,template,result,notes,models['膨'].glyph,{strokes:strokesOf('膨',atoms,[1]),guide});
  assert.ok(match,JSON.stringify(notes));
  assert.equal(match.rescope,'complement');
  const stored=candidates.stored('膨');
  const inPeng=b=>b.every(p=>p[0]>=330);
  const same=(a,b)=>[[0,0],[0,1]].some(([i,j])=>a[i][0]===b[j][0]&&a[i][1]===b[j][1]&&a[1-i][0]===b[1-j][0]&&a[1-i][1]===b[1-j][1]);
  const mine=match.bridges.filter(inPeng),human=stored.bridges.filter(inPeng);
  assert.equal(mine.length,9);
  assert.ok(human.every(b=>mine.some(m=>same(m,b))),'彭 的九条桥应与人工产物相同');
});

test('原取法完整的 ⿰ 槽位不走重取：膨 的 肌→月@0 直接匹配、不带 rescope',async()=>{
  const {input,bridges,result,atoms,guide}=await fixture('膨');
  const template=candidates.automaticComponentsFor('膨').find(t=>t.char==='肌'&&t.slot===0);
  const notes=[];
  const match=applyComponentBridge(input,bridges,template,result,notes,models['膨'].glyph,{strokes:strokesOf('膨',atoms,[0]),guide});
  assert.ok(match,JSON.stringify(notes));
  assert.equal(match.rescope,undefined);
});
