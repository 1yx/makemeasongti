// 接点验证入口的回归：样本冻结与验证输出确定、盲测拒绝泄漏、接点发现在琟上命中冻结切口、
// 共边转角测量对反向／缩放／端点互换／切线退化不敏感，以及提交的报告满足设计的准入条件检查项。
import assert from 'node:assert/strict';
import {candidateDirFor} from '../lib/candidate-dir.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn, spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {validationContext, blindViolations, blindGenerate, discoverJunctions, measureSeam, reversePath, scalePath, degenerateAt, humanRecord, read, sha, distance, sorted} from '../../scripts/stroke-junction-validation/lib.mjs';

const root=new URL('../../',import.meta.url).pathname;
const dir=path.join(root,'scripts/stroke-junction-validation');
const run=(script,args)=>{const r=spawnSync(process.execPath,[path.join(dir,script),...args],{cwd:root,encoding:'utf8',maxBuffer:1<<26});if(r.status!==0)throw Error(r.stderr||r.stdout);return r.stdout;};
const ctx=validationContext();
const samples=read('scripts/stroke-junction-validation/samples.json');
const report=read('scripts/stroke-junction-validation/report.json');

// 样本冻结在固定的人工输入快照上运行：快照只含 freeze-samples.mjs 会查阅且会影响清单的人工记录（scripts/stroke-junction-validation/snapshot-input.mjs 维护），
// 字形、目录、样本清单等固定输入仍从仓库读。测试从不重写仓库的 samples.json。
const snapshot=path.join(root,'app/test/fixtures/stroke-junction-freeze');
const repoSamples=fs.readFileSync(path.join(dir,'samples.json'));
const repoReport=fs.readFileSync(path.join(dir,'report.json'));

// 回归断言：修复前 freeze-samples.mjs 无条件重写本目录的 samples.json，且不认 --data-root/--out。
test('样本冻结确定：固定快照上连续两次冻结字节相同，四份清单互斥性符合设计，仓库基线字节不变',()=>{
  const outs=[fs.mkdtempSync(path.join(os.tmpdir(),'sjv-freeze-a-')),fs.mkdtempSync(path.join(os.tmpdir(),'sjv-freeze-b-'))];
  try{
    for(const out of outs) run('freeze-samples.mjs',['--data-root',snapshot,'--out',out]);
    const a=fs.readFileSync(path.join(outs[0],'samples.json'));
    assert.ok(a.equals(fs.readFileSync(path.join(outs[1],'samples.json'))),'两个独立临时目录冻结出的 samples.json 应逐字节相同');
    const frozen=JSON.parse(a);
    assert.deepEqual(frozen.intersections['correct∩pending'],[]);
    assert.deepEqual(frozen.intersections['wrong∩pending'],['靴','仨','拊','曜']);
    assert.ok(frozen.lists.real_wrong_bridges.every(w=>w.seam));
    assert.ok(frozen.lists.synthetic_perturbations.some(s=>s.name==='upper_end_shifted_20'));
    assert.ok(frozen.withoutHumanReference.hengpie.includes('孜'));
    // 提交的基线由维护命令（不带参数的 freeze-samples.mjs）显式刷新；这里不拿它比对，避免算法或人工库一变测试就红。
    assert.ok(repoSamples.equals(fs.readFileSync(path.join(dir,'samples.json'))),'测试不得改写仓库的 samples.json');
    assert.ok(repoReport.equals(fs.readFileSync(path.join(dir,'report.json'))),'测试不得改写仓库的 report.json');
  }finally{for(const out of outs)fs.rmSync(out,{recursive:true,force:true});}
});

// 并发：两个冻结进程同时跑，各写各的临时目录，结果仍相同。
const runAsync=(script,args)=>new Promise((resolve,reject)=>{const r=spawn(process.execPath,[path.join(dir,script),...args],{cwd:root,stdio:['ignore','pipe','pipe']});let err='';r.stderr.on('data',d=>err+=d);r.on('close',code=>code===0?resolve():reject(Error(err)));});

test('样本冻结隔离：实时人工库新增记录不改变冻结结果，失败或并发运行也不污染仓库',async()=>{
  const dataRoot=fs.mkdtempSync(path.join(os.tmpdir(),'sjv-freeze-data-'));
  const outs=[fs.mkdtempSync(path.join(os.tmpdir(),'sjv-freeze-c-')),fs.mkdtempSync(path.join(os.tmpdir(),'sjv-freeze-d-'))];
  try{
    fs.cpSync(snapshot,dataRoot,{recursive:true});
    // 模拟实时人工库新增一条与快照无关的人工确认记录：冻结结果必须不变。
    const review=JSON.parse(fs.readFileSync(path.join(snapshot,'reviews/4ec0.json'),'utf8'));
    fs.writeFileSync(path.join(dataRoot,'reviews/4ef8.json'),JSON.stringify({...review,char:'仸'}));
    fs.writeFileSync(path.join(dataRoot,'reviewed/仸.json'),JSON.stringify({char:'仸',medians:[]}));
    run('freeze-samples.mjs',['--data-root',snapshot,'--out',outs[0]]);
    run('freeze-samples.mjs',['--data-root',dataRoot,'--out',outs[1]]);
    assert.ok(fs.readFileSync(path.join(outs[0],'samples.json')).equals(fs.readFileSync(path.join(outs[1],'samples.json'))),'新增无关人工记录后冻结结果应相同');
    await Promise.all([runAsync('freeze-samples.mjs',['--data-root',snapshot,'--out',outs[0]]),runAsync('freeze-samples.mjs',['--data-root',dataRoot,'--out',outs[1]])]);
    assert.ok(fs.readFileSync(path.join(outs[0],'samples.json')).equals(fs.readFileSync(path.join(outs[1],'samples.json'))),'并发运行两次结果应相同');
    assert.ok(repoSamples.equals(fs.readFileSync(path.join(dir,'samples.json'))),'仓库 samples.json 字节不变');
    assert.ok(repoReport.equals(fs.readFileSync(path.join(dir,'report.json'))),'仓库 report.json 字节不变');
  }finally{fs.rmSync(dataRoot,{recursive:true,force:true});for(const out of outs)fs.rmSync(out,{recursive:true,force:true});}
});

test('验证入口确定：同一输入连续两次运行，第 1 节输出逐字节一致',()=>{
  const out=fs.mkdtempSync(path.join(os.tmpdir(),'sjv-'));
  try{
    run('validate.mjs',['--only','1','--no-browser','--out',out]);
    const first=fs.readFileSync(path.join(out,'report.json'));
    run('validate.mjs',['--only','1','--no-browser','--out',out]);
    assert.deepEqual(fs.readFileSync(path.join(out,'report.json')),first);
    const r=JSON.parse(first);
    assert.equal(r.humanDataUnchanged,true);
    assert.equal(r.sections.s1.leakTests.filter(l=>['independent','confirmed_source'].includes(l.kind)).every(l=>l.accepted),true);
    assert.equal(r.sections.s1.leakTests.filter(l=>!['independent','confirmed_source'].includes(l.kind)).every(l=>l.rejected&&l.violations.length),true);
  }finally{fs.rmSync(out,{recursive:true,force:true});}
});

test('盲测拒绝泄漏：目标草稿、落盘候选、目标派生模板、非人工确认来源、哈希不符的来源都被拒绝',()=>{
  const independent=ctx.candidates.automaticComponentsFor('什');
  assert.deepEqual(blindViolations(ctx,'什',{templates:independent}),[]);
  const human=humanRecord(ctx,'什');
  if(human.draft)assert.equal(blindViolations(ctx,'什',{templates:independent,draft:human.draft})[0].kind,'target_draft');
  assert.equal(blindViolations(ctx,'什',{templates:independent,useStored:true})[0].kind,'stored_candidate');
  assert.equal(blindViolations(ctx,'什',{templates:[{char:'什',component:'什',slot:null,sha256:'x'}]})[0].kind,'target_template');
  assert.equal(blindViolations(ctx,'什',{templates:[{char:'孜',component:'子',slot:0,sourceSlot:0,sha256:'x'}]})[0].kind,'unconfirmed_source');
  // 隔离副本里篡改来源产物：哈希不符被拒绝。
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'sjv-leak-'));
  try{
    for(const d of ['reviews','reviewed','auto'])fs.mkdirSync(path.join(tmp,'data',d),{recursive:true});
    for(const [src,dst] of [['data/reviews/4ebf.json','data/reviews/4ebf.json'],['data/auto/4ebf.json','data/auto/4ebf.json'],['data/reviewed/亿.json','data/reviewed/亿.json']])fs.copyFileSync(src.startsWith('data/auto/') ? path.join(candidateDirFor(root, path.join(root, 'data')), path.basename(src)) : path.join(root, src), path.join(tmp, dst));
    const product=JSON.parse(fs.readFileSync(path.join(tmp,'data/reviewed/亿.json'),'utf8'));
    product.medians[0][0][0]+=1;
    fs.writeFileSync(path.join(tmp,'data/reviewed/亿.json'),JSON.stringify(product));
    const source={char:'亿',component:'亻',slot:0,sourceSlot:0,sha256:'x'};
    assert.equal(blindViolations(ctx,'什',{templates:[source]})[0],undefined);
    assert.equal(blindViolations(ctx,'什',{templates:[source],dataRoot:tmp})[0].kind,'source_hash_mismatch');
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
  const ren=ctx.candidates.confirmedLeftRen();
  if(ren)assert.equal(blindViolations(ctx,'什',{templates:[ren]})[0],undefined,'默认亻模板按哈希归到已确认的亿');
});

test('从普通生成入口冷启动发现琟的隹肩，位置落在冻结的正确切口 2–4 附近，且剔除目标派生模板',()=>{
  const r=blindGenerate(ctx,'琟');
  assert.equal(r.candidate.glyph.strokes.length,12);
  const fixture=read('app/test/fixtures/ren-shoulder-741f.json');
  const [low,top]=[fixture.shoulder_points.low.point,fixture.shoulder_points.top.point];
  const center=[(low[0]+top[0])/2,(low[1]+top[1])/2];
  const hit=discoverJunctions(r.candidate,r.frozen.input).find(j=>j.type==='shoulder'&&sorted(j.strokes).join(',')==='5,6');
  assert.ok(hit&&distance(hit.center,center)<=samples.matchTolerance,'隹肩接点应命中冻结切口 2–4');
  assert.ok(hit.armsOk===undefined);
});

test('共边转角测量对路径反向、桥端互换、坐标缩放与切线退化不敏感（亿 的撇竖共边）',()=>{
  const human=humanRecord(ctx,'亿');
  const a=samples.lists.correct_cuts.find(x=>x.char==='亿'&&x.type==='shoulder');
  const pie=human.stored.raw[human.stored.order[a.strokes[0]-1]],seam=a.seam;
  const base=measureSeam(pie,seam).angles;
  assert.ok(base&&base.max<12);
  const center=[(seam[0][0]+seam[1][0])/2,(seam[0][1]+seam[1][1])/2];
  const variants={reversed:[reversePath(pie),seam],swapped:[pie,[seam[1],seam[0]]],
    scale05:[scalePath(pie,0.5,center),seam.map(p=>[center[0]+(p[0]-center[0])*0.5,center[1]+(p[1]-center[1])*0.5])],
    scale2:[scalePath(pie,2,center),seam.map(p=>[center[0]+(p[0]-center[0])*2,center[1]+(p[1]-center[1])*2])],
    degenerate:[degenerateAt(pie,seam[1]),seam]};
  for(const [name,[path,s]] of Object.entries(variants)){
    const m=measureSeam(path,s).angles;
    assert.ok(m,`${name} 应可测`);
    // 桥端互换只是把共边上下端对调：两端角集合不变，最大角不变。
    const same=name==='swapped'?Math.abs(m.upper-base.lower)<0.05&&Math.abs(m.lower-base.upper)<0.05:Math.abs(m.upper-base.upper)<0.05&&Math.abs(m.lower-base.lower)<0.05;
    assert.ok(same&&Math.abs(m.max-base.max)<0.05,`${name} 角度偏差 ${JSON.stringify(m)} vs ${JSON.stringify(base)}`);
  }
});

test('提交的报告：发现、排序、整字与回放的结论项满足设计的核对条件',()=>{
  const t=report.sections.s2_1.tally;
  for(const k of ['regression/shoulder','regression/crossing','heldout/shoulder','regression/hengpie'])assert.equal(t[k].wrongType+t[k].wrongPosition,0,k);
  assert.equal(report.sections.s2_1.tally['regression/crossing'].hits,10);
  assert.equal(report.sections.s2_1.falsePositives.typeConfusion,0);
  assert.deepEqual(report.sections.s2_3.worst,{reversed:0,swapped:0,scale05:0,scale2:0,degenerate:0});
  const crossings=report.sections.s3_1.crossing.filter(x=>x.validCandidates);
  assert.equal(crossings.length,9);
  assert.ok(crossings.every(x=>x.rank.human.present&&x.preferredFewestBridges.includes(x.rank.human.id)),'九处十字取桥最少的最平滑方案均等于人工桥');
  assert.ok(crossings.every(x=>x.rank.ties.differentOutline.length===0),'并列方案均为几何等价');
  assert.equal(report.sections.s3_1.wei.candidates.find(c=>c.id==='1-4').anglesMax,108);
  assert.ok(report.sections.s3_1.wei.candidates.find(c=>c.id==='current').anglesMax<12);
  assert.ok(report.sections.s3_1.hengpie.every(h=>h.currentIsWinner&&h.rankOfCurrent===1),'六次横撇互推均唯一复现人工桥');
  const zi=report.sections.s3_2.zi;
  assert.ok(zi.some(t=>t.rankOfCurrent===2)&&zi.some(t=>t.rankOfCurrent===1),'孜 的当前方案在部分来源下不是首选，需人工裁决');
  assert.equal(report.sections.s3_3.zhong.localPass,true);
  assert.ok(report.sections.s3_3.rows.every(r=>r.reveal.every(x=>x.monotonic)));
  const s=report.sections.s4_1.summary;
  assert.equal(s.wrongBlockedByCurrent+s.wrongBlockedOnlyByProposed,19);
  assert.equal(s.confirmedBlockedByShoulderGate,0);
  assert.ok(s.confirmedBlockedByNaiveGate>=60,'全字任一共边 >40° 的朴素门禁会误拦大多数人工资确认字');
  assert.equal(report.humanDataUnchanged,true);
  assert.ok(fs.existsSync(path.join(dir,'pending/孜.json'))&&JSON.parse(fs.readFileSync(path.join(dir,'pending/孜.json'),'utf8')).playback.old.regions.length===2);
});
