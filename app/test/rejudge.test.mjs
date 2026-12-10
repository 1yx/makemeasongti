// 历史复判：同一产物经生产写入路径与只读复判得到相同判定；应用前核对指纹与人工决定；重复应用幂等；回滚只恢复未被再次修改的记录。
// 应用与回滚在隔离的 DATA_DIR 副本上演练（与服务端相同的约定），不触碰真实人工数据。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {canApprove} from '../lib/review-policy.mjs';
import {judgeAcceptance,CRITERION_VERSION} from '../lib/bridges/acceptance-judgment.mjs';
import {skeleton} from '../lib/bridges/skeleton.mjs';

const root=new URL('../../',import.meta.url).pathname;
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
const catalog=read('data/catalog.json');
const rejudge=(args,env={})=>{
 const r=spawnSync(process.execPath,['scripts/production/rejudge.mjs',...args],{cwd:root,encoding:'utf8',env:{...process.env,...env},maxBuffer:1<<26});
 if(r.status!==0)throw Error(r.stderr||r.stdout);
 return r.stdout;
};
// 真实数据已完成正式应用（rejudge-apply-20261125.jsonl），副本里用日志中的 previous_review 还原应用前的验收记录。
const previousReview=char=>{for(const line of fs.readFileSync(path.join(root,'scripts/production/rejudge-apply-20261125.jsonl'),'utf8').split('\n')){if(!line.trim())continue;const e=JSON.parse(line);if(e.char===char&&e.action==='applied')return e.previous_review;}return null;};
const isolate=chars=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'songti-rejudge-'));
 for(const d of ['reviews','reviewed','auto'])fs.mkdirSync(path.join(dir,d));
 const copied=[];
 for(const char of chars){
  const code=char.codePointAt(0).toString(16);
  for(const [src,dst] of [[`data/auto/${code}.json`,`auto/${code}.json`],[`data/reviews/${code}.json`,`reviews/${code}.json`],[`data/reviewed/${char}.json`,`reviewed/${char}.json`]]){
   if(fs.existsSync(path.join(root,src))){fs.copyFileSync(path.join(root,src),path.join(dir,dst));copied.push(dst);}
  }
  const previous=previousReview(char);
  if(previous)fs.writeFileSync(path.join(dir,'reviews',char.codePointAt(0).toString(16)+'.json'),JSON.stringify(previous,null,2));
 }
 return {dir,copied,review:char=>path.join(dir,'reviews',char.codePointAt(0).toString(16)+'.json')};
};
const realHashes=()=>Object.fromEntries(['data/reviews','data/reviewed'].map(d=>[d,fs.readdirSync(path.join(root,d)).sort().map(f=>f+':'+fs.statSync(path.join(root,d,f)).mtimeMs).join('|')]));

await test('同一产物经生产写入路径（applyReviewGate）与只读复判得到逐字段相同的判定',()=>{
 const context=createContext(root,path.join(root,'data'));
 const candidates=createCandidates(context,{canApprove});
 for(const char of '群雠辉'){
  const stored=candidates.stored(char),product=read(`data/reviewed/${char}.json`);
  assert.equal(context.hash(JSON.stringify(stored.glyph)),context.hash(JSON.stringify(product)),char+' 候选与产物一致');
  const copy=JSON.parse(JSON.stringify(stored));
  candidates.applyReviewGate(copy);
  const historical=judgeAcceptance({char,glyph:product,sequence:catalog.characters[char].sequence,geometry:stored.geometry,
   reasons:(stored.reasons||[]).filter(r=>r!=='candidate_outdated'),log:stored.log,reference:candidates.referenceFor(char)?.medians,guide:stored.guide,
   uncovered:stored.geometry.median_uncovered_px,revision:stored.revision,atoms:skeleton(char,catalog.models)});
  assert.deepEqual(historical,copy.automatic_review,char);
  assert.equal(historical.criterion,CRITERION_VERSION);
 }
});

await test('缺参考且缺骨架时判为证据不足；有骨架时可按骨架判定',()=>{
 const product=read('data/reviewed/群.json'),stored=read('data/auto/7fa4.json');
 const none=judgeAcceptance({char:'群',glyph:product,sequence:catalog.characters['群'].sequence,geometry:stored.geometry,reasons:[],log:[],reference:null,guide:null,uncovered:stored.geometry.median_uncovered_px});
 assert.equal(none.verdict,'insufficient');
 assert.ok(none.missing_evidence.includes('reference_or_guide'));
 const guided=judgeAcceptance({char:'群',glyph:product,sequence:catalog.characters['群'].sequence,geometry:stored.geometry,reasons:[],log:[],reference:null,guide:stored.guide,uncovered:stored.geometry.median_uncovered_px,atoms:skeleton('群',catalog.models)});
 assert.ok(!guided.missing_evidence.includes('reference_or_guide'));
 assert.notEqual(guided.verdict,'insufficient');
});

await test('隔离副本：应用改写未经人工确认的 automatic_pass，指纹变化与人工确认的跳过，重复应用幂等，回滚恢复原记录',()=>{
 const before=realHashes();
 // 旧：未经确认的自动记录，复判为需复核；吃：复判后验收记录被改；亿：人工确认过的自动记录。
 const {dir,review}=isolate('旧吃亿');
 try{
  rejudge(['--chars','旧吃亿','--out','data/tmp/rejudge-test.jsonl'],{DATA_DIR:dir});
  const resultFile=path.join(root,'data/tmp/rejudge-test.jsonl');
  const rows=fs.readFileSync(resultFile,'utf8').trim().split('\n').map(l=>JSON.parse(l));
  assert.deepEqual(rows.map(r=>[r.char,r.human_confirmed]),[['旧',false],['吃',false],['亿',true]]);
  // 应用步骤只依赖结果行里的类别与指纹：旧 的当前候选已是干净的，这里把它的行改回「需复核」以演练改写路径。
  // 亿（人工确认过）在新判据下也干净了（原先靠覆盖面积超限进复看），同样改回「需复核」以演练人工确认的跳过。
  // 吃 的当前候选同样已干净，改回「证据不足」以演练指纹变化时的跳过。
  for(const r of rows)if(r.char==='吃')r.class='insufficient';
  for(const r of rows)if(r.char==='旧'){r.class='review';r.judgment={...(r.judgment||{}),verdict:'needs_review',suspect_strokes:[2],stroke_checks:[{stroke:2,rule:'竖画倾斜',detail:'演练'}],blocking:[],missing_evidence:[]};}
  for(const r of rows)if(r.char==='亿'){r.class='review';r.judgment={...(r.judgment||{}),verdict:'needs_review',suspect_strokes:[],stroke_checks:[],blocking:[],missing_evidence:[]};}
  fs.writeFileSync(resultFile,rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
  const chi=review('吃'),original=JSON.parse(fs.readFileSync(chi,'utf8'));
  fs.writeFileSync(chi,JSON.stringify({...original,updated_at:'2026-11-24T00:00:00.000Z'},null,2));
  // 演练也把日志指向副本：默认日志名会落到真实的应用日志，使已应用的字被当作已处理而跳过。
  const dry=rejudge(['--apply','data/tmp/rejudge-test.jsonl','--dry-run','--log',path.join(dir,'apply.jsonl')],{DATA_DIR:dir});
  assert.match(dry,/演练：改写 1 条，跳过 2 条/);
  assert.equal(JSON.parse(fs.readFileSync(review('旧'),'utf8')).decision,'automatic_pass','演练不写入');
  const first=rejudge(['--apply','data/tmp/rejudge-test.jsonl','--log',path.join(dir,'apply.jsonl')],{DATA_DIR:dir});
  assert.match(first,/应用：改写 1 条，跳过 2 条 .*"fingerprint_changed":1.*"human_confirmed":1/);
  const applied=JSON.parse(fs.readFileSync(review('旧'),'utf8'));
  assert.equal(applied.decision,'needs_review');
  assert.equal(applied.confirmed,false);
  assert.match(applied.reason,new RegExp(`历史复判（判据 ${CRITERION_VERSION}）：可疑笔号 2`));
  assert.deepEqual(applied.rejudged.suspect_strokes,[2]);
  assert.equal(JSON.parse(fs.readFileSync(review('亿'),'utf8')).decision,'automatic_pass','人工确认的决定保留');
  assert.equal(JSON.parse(fs.readFileSync(chi,'utf8')).decision,'automatic_pass','指纹变化的跳过');
  // 重复应用（不带旧日志）全部跳过，记录不变。
  const again=rejudge(['--apply','data/tmp/rejudge-test.jsonl','--log',path.join(dir,'apply2.jsonl')],{DATA_DIR:dir});
  assert.match(again,/改写 0 条，跳过 3 条/);
  assert.deepEqual(JSON.parse(fs.readFileSync(review('旧'),'utf8')),applied);
  // 回滚：恢复 旧；之后再把一条已应用记录人工改掉，回滚时保留。
  const restored=rejudge(['--rollback',path.join(dir,'apply.jsonl')],{DATA_DIR:dir});
  assert.match(restored,/恢复 1 条/);
  assert.deepEqual(JSON.parse(fs.readFileSync(review('旧'),'utf8')),previousReview('旧'),'回滚恢复到应用前的记录');
  rejudge(['--apply','data/tmp/rejudge-test.jsonl','--log',path.join(dir,'apply3.jsonl')],{DATA_DIR:dir});
  const touched={...JSON.parse(fs.readFileSync(review('旧'),'utf8')),confirmed:true,decision:'reviewed_pass'};
  fs.writeFileSync(review('旧'),JSON.stringify(touched,null,2));
  const kept=rejudge(['--rollback',path.join(dir,'apply3.jsonl')],{DATA_DIR:dir});
  assert.match(kept,/恢复 0 条，保留 1 条/);
  assert.equal(JSON.parse(fs.readFileSync(review('旧'),'utf8')).decision,'reviewed_pass','人工再次修改的记录不被回滚');
  // 复判本身只读：对副本运行前后哈希相同。
  const snap=()=>fs.readdirSync(path.join(dir,'reviews')).sort().map(f=>fs.statSync(path.join(dir,'reviews',f)).mtimeMs).join('|');
  const t0=snap();
  const out=rejudge(['--chars','旧吃亿','--out','data/tmp/rejudge-test.jsonl'],{DATA_DIR:dir});
  assert.match(out,/只读校验 通过/);
  assert.equal(snap(),t0);
 }finally{
  fs.rmSync(dir,{recursive:true,force:true});
  for(const f of ['data/tmp/rejudge-test.jsonl','data/tmp/rejudge-test.summary.json'])fs.rmSync(path.join(root,f),{force:true});
 }
 assert.deepEqual(realHashes(),before,'真实人工数据未改动');
});

await test('版本化样本上的误放与误拦（标定集与独立样本分别计）',()=>{
 const geometry=read('scripts/production/stroke-geometry-20261125.json').groups;
 assert.equal(geometry.frozen_before.total,18);
 assert.equal(geometry.frozen_before.hitHuman,8);
 assert.equal(geometry.frozen_before.coveredWithExisting,14);
 assert.equal(geometry.frozen_after.flagged,0);
 assert.equal(geometry.frozen_after.total,44);
 assert.equal(geometry.confirmed_27.flagged,0);
 assert.equal(geometry.confirmed_27.total,27);
 assert.equal(geometry.rejected_32.flagged,19);
 assert.equal(geometry.rejected_32.total,32);
 assert.equal(geometry.independent_automatic_pass.flagged,23);
 assert.equal(geometry.independent_automatic_pass.total,144);
 const rejudged=fs.readFileSync(path.join(root,'scripts/production/rejudge-20261125.jsonl'),'utf8').trim().split('\n').map(l=>JSON.parse(l));
 const classes=rejudged.reduce((m,r)=>{m[r.class]=(m[r.class]||0)+1;return m;},{});
 assert.equal(classes.pass+(classes.review||0)+(classes.insufficient||0),2175,'三类之和等于冻结数量');
 assert.equal(classes.review,547);
 assert.equal(rejudged.filter(r=>r.human_confirmed).length,119,'人工确认过的自动记录单列');
});
