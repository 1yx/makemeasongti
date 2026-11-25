// 自动验收共享判定：同一输入得到同一结论；缺测时不能自动放行；人工退回优先于自动落盘。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {canApprove} from '../lib/review-policy.mjs';
import {CRITERION_VERSION,judgeAcceptance} from '../lib/bridges/acceptance-judgment.mjs';
import {skeleton} from '../lib/bridges/skeleton.mjs';

const root=new URL('../../',import.meta.url).pathname;
const sha=value=>createHash('sha256').update(value).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
const git=spec=>JSON.parse(execFileSync('git',['show',spec],{cwd:root,encoding:'utf8'}));

test('同一输入重复判定得到逐字段相同的结果，并记录判据版本、修订和产物哈希',()=>{
 const candidate=read('data/auto/7fa4.json');
 const input={char:'群',glyph:candidate.glyph,sequence:candidate.sequence,geometry:candidate.geometry,reasons:candidate.reasons,
  log:candidate.log,reference:read('vendor/makemeahanzi-medians/群.json').medians,guide:candidate.guide,revision:candidate.revision,atoms:skeleton('群',read('data/catalog.json').models)};
 const first=judgeAcceptance(input),second=judgeAcceptance({...input});
 assert.deepEqual(first,second);
 assert.equal(first.criterion,CRITERION_VERSION);
 assert.equal(first.revision,candidate.revision);
 assert.equal(first.glyph_sha256,sha(JSON.stringify(candidate.glyph)));
 assert.ok(first.suspect_strokes.every(n=>Number.isInteger(n)&&n>=1&&n<=candidate.sequence.length),'可疑笔号从 1 起');
});

test('生产写入路径（applyReviewGate）与直接判定对同一候选给出相同结论',()=>{
 const context=createContext(root,path.join(root,'data'));
 const candidates=createCandidates(context,{canApprove});
 const stored=candidates.stored('群');
 const copy=JSON.parse(JSON.stringify(stored));
 candidates.applyReviewGate(copy);
 const direct=judgeAcceptance({char:'群',glyph:stored.glyph,sequence:stored.sequence,geometry:stored.geometry,reasons:stored.reasons,
  log:stored.log,reference:candidates.referenceFor('群')?.medians,guide:stored.guide,revision:stored.revision,atoms:skeleton('群',context.catalog.models)});
 assert.deepEqual(copy.automatic_review,direct);
 assert.deepEqual(copy.reasons,direct.reasons);
 assert.equal(copy.status,direct.reasons.length?'needs_review':'machine_pass');
});

test('缺少几何、覆盖面积或参考时判为证据不足，不能自动放行',()=>{
 const candidate=read('data/auto/7fa4.json');
 const base={char:'群',glyph:candidate.glyph,sequence:candidate.sequence,log:candidate.log,guide:candidate.guide,
  reference:read('vendor/makemeahanzi-medians/群.json').medians,reasons:[]};
 const noGeometry=judgeAcceptance({...base,geometry:null});
 assert.equal(noGeometry.verdict,'insufficient');
 assert.ok(noGeometry.missing_evidence.includes('geometry')&&noGeometry.missing_evidence.includes('uncovered'));
 const {median_uncovered_px,...withoutTau}=candidate.geometry;
 const noTau=judgeAcceptance({...base,geometry:withoutTau});
 assert.equal(noTau.verdict,'insufficient');
 assert.deepEqual(noTau.missing_evidence,['uncovered']);
 const noSource=judgeAcceptance({...base,geometry:candidate.geometry,guide:null,reference:null});
 assert.equal(noSource.verdict,'insufficient');
 assert.ok(noSource.missing_evidence.includes('reference_or_guide'));
 const noLog=judgeAcceptance({...base,geometry:candidate.geometry,log:null});
 assert.ok(noLog.missing_evidence.includes('log'));
 for(const judgment of [noGeometry,noTau,noSource,noLog]){
  assert.ok(judgment.requires_review);
  assert.ok(judgment.reasons.includes('stroke_playback_review'));
  assert.notEqual(judgment.verdict,'machine_pass');
 }
});

test('横竖交叉归属由输入重新计算：退回版本给出笔号，人工修正版解除',()=>{
 const sequence=candidate=>candidate.sequence;
 const rejected=git('d48c31b9:data/reviewed/辉.json');
 const accepted=read('data/reviewed/辉.json');
 const before=judgeAcceptance({char:'辉',glyph:rejected,sequence:sequence(read('data/auto/8f89.json')),log:[]});
 assert.ok(before.blocking.includes('crossing_misassigned'));
 assert.deepEqual(before.crossing,{horizontal:11,vertical:12});
 const after=judgeAcceptance({char:'辉',glyph:accepted,sequence:sequence(read('data/auto/8f89.json')),log:[]});
 assert.ok(!after.blocking.includes('crossing_misassigned'));
 assert.equal(after.crossing,null);
});

test('人工退回的记录阻止自动落盘，不写最终产物也不改验收记录',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'songti-judgment-'));
 try{
  const context=createContext(root,dir);
  const candidates=createCandidates(context,{canApprove});
  const stored=read('data/auto/7fa4.json');
  const candidate={...stored,char:'群',status:'machine_pass',reasons:[],geometry:{...stored.geometry,missing_px:0,overflow_px:0}};
  assert.ok(canApprove(candidate));
  const review={char:'群',revision:candidate.revision,glyph_sha256:sha(JSON.stringify(candidate.glyph)),decision:'needs_review',confirmed:true,reason:'人工审查需修复'};
  fs.mkdirSync(path.join(dir,'reviews'),{recursive:true});
  fs.writeFileSync(path.join(dir,'reviews','7fa4.json'),JSON.stringify(review));
  candidates.saveAutomatic(candidate);
  assert.ok(!fs.existsSync(path.join(dir,'reviewed','群.json')),'人工退回后不得写自动产物');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'reviews','7fa4.json'),'utf8')),review,'人工记录保持不变');
  assert.equal(candidates.accepted(candidate),null);
  // 历史复判写入的待修（rejudged、未确认）在候选重新生成并通过判据后允许再次自动落盘；人工确认过的退回仍受保护。
  fs.writeFileSync(path.join(dir,'reviews','7fa4.json'),JSON.stringify({...review,confirmed:false,rejudged:{criterion:CRITERION_VERSION,verdict:'needs_review',suspect_strokes:[5]}}));
  candidates.saveAutomatic(candidate);
  assert.ok(fs.existsSync(path.join(dir,'reviewed','群.json')),'复判待修的记录可被新的通过候选覆盖');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'reviews','7fa4.json'),'utf8')).decision,'automatic_pass');
  // 没有人工记录且几何、判据全部通过时才自动落盘。
  fs.rmSync(path.join(dir,'reviews','7fa4.json'));
  const passing={...candidate,automatic_review:{criterion:CRITERION_VERSION,glyph_sha256:sha(JSON.stringify(candidate.glyph)),requires_review:false,blocking:[]}};
  candidates.saveAutomatic(passing);
  assert.ok(fs.existsSync(path.join(dir,'reviewed','群.json')),'无人工决定且判定通过时自动落盘');
  assert.equal(candidates.accepted(passing)?.decision,'automatic_pass');
  // 判定要求复核的自动记录在读取时撤回。
  assert.equal(candidates.accepted({...passing,automatic_review:{...passing.automatic_review,requires_review:true}}),null);
  // 旧判据版本的记录沿用读取时的播放告警与交叉检查。
  const legacy={...passing,automatic_review:undefined,reasons:['stroke_playback_review']};
  assert.equal(candidates.accepted(legacy),null);
  assert.equal(candidates.accepted({...legacy,reasons:[]})?.decision,'automatic_pass');
  // 产物已变而判定仍绑定旧哈希时，即使验收文件跟着改写也撤回。
  const mutated={...passing,glyph:{...passing.glyph,medians:passing.glyph.medians.map(m=>m.map(([x,y])=>[x+1,y]))}};
  fs.writeFileSync(path.join(dir,'reviews','7fa4.json'),JSON.stringify({char:'群',revision:mutated.revision,glyph_sha256:sha(JSON.stringify(mutated.glyph)),decision:'automatic_pass',confirmed:false}));
  assert.equal(candidates.accepted(mutated),null,'判定哈希与当前产物不符');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
