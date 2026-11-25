// 冻结 GSC 左右结构字表：保存每个字的候选修订、产物与验收标识，核对状态索引漏行和扩展区码点。
// 只读 data/auto、data/reviews、data/reviewed、data/bridges 和状态索引，不写任何候选或验收文件。
//   node scripts/production/freeze-left-right.mjs [--out scripts/production/left-right-frozen-<date>.json]
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {canApprove} from '../../app/lib/review-policy.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const dir=path.join(root,'data');
const BASELINE=5371;
const args=process.argv.slice(2);
const outArg=args.find((a,i)=>args[i-1]==='--out');
const invalid=args.filter((a,i)=>a!=='--out'&&args[i-1]!=='--out');
if(invalid.length)throw Error('用法：node scripts/production/freeze-left-right.mjs [--out 文件]');

const ctx=createContext(root,dir);
const {catalog,hash,read,files,algorithmHash,catalogHash}=ctx;
const candidates=createCandidates(ctx,{canApprove});
const git=(...a)=>{try{return execFileSync('git',a,{cwd:root,encoding:'utf8'}).trim();}catch{return null;}};
const extension=cp=>cp>=0x20000?'supplementary':cp>=0x3400&&cp<=0x4DBF?'extA':cp>=0xF900&&cp<=0xFAFF?'compat':'basic';

// Scope follows the catalog's character order so later lists stay comparable.
const scope=Object.keys(catalog.characters).filter(ch=>catalog.characters[ch].tier&&catalog.models[ch]?.glyph?.operator==='⿰');
const index=read(path.join(dir,'auto-status.json'));
const rows=[];
const summary={scope:scope.length,baseline:BASELINE,delta:scope.length-BASELINE,
  accepted:{reviewed_pass:0,automatic_pass:0},pending:0,index_missing:[],extension:{},queue:0,
  review_decisions:{},drafts:0,stale:0,not_generated:0,withdrawn_automatic:[]};
for(const ch of scope){
  const cp=ch.codePointAt(0),code=cp.toString(16),e=catalog.characters[ch];
  const c=candidates.stored(ch),s=candidates.summary(ch),review=read(files(ch,'reviews'));
  const finalPath=path.join(dir,'reviewed',ch+'.json');
  const finalBytes=fs.existsSync(finalPath)?fs.readFileSync(finalPath):null;
  const final=finalBytes?JSON.parse(finalBytes):null;
  const accepted=candidates.accepted(c);
  const draftPath=path.join(dir,'bridges',`wenjin-${code}.json`);
  const ext=extension(cp);
  summary.extension[ext]=(summary.extension[ext]||0)+1;
  if(!index.rows?.[ch])summary.index_missing.push(ch);
  if(accepted)summary.accepted[review.decision]=(summary.accepted[review.decision]||0)+1;else summary.pending++;
  // 验收文件写着 automatic_pass，但按当前判据在读取时被撤回（播放告警、交叉归属或产物哈希不符）。
  if(!accepted&&review?.decision==='automatic_pass')summary.withdrawn_automatic.push(ch);
  const decision=accepted?review.decision:(review?.decision||'pending');
  summary.review_decisions[decision]=(summary.review_decisions[decision]||0)+1;
  if(fs.existsSync(draftPath))summary.drafts++;
  if(s.status==='stale')summary.stale++;
  if(s.status==='not_generated')summary.not_generated++;
  rows.push({char:ch,code,tier:e.tier,count:e.count,components:catalog.models[ch].glyph.operandList,ext,
    accepted:accepted?review.decision:null,approve:canApprove(c),status:s.status,review:decision,confirmed:!!review?.confirmed,
    candidate_revision:c?.revision??null,candidate_glyph_sha256:c?hash(JSON.stringify(c.glyph)):null,
    candidate_status:c?.status??null,reasons:c?.reasons??[],method:c?.method??null,
    strokes:c?.glyph?.strokes?.length??null,expected:c?.expected_count??null,
    geometry:c?.geometry?[c.geometry.missing_px,c.geometry.overflow_px]:null,
    review_revision:review?.revision??null,review_glyph_sha256:review?.glyph_sha256??null,
    final_file_sha256:finalBytes?hash(finalBytes):null,final_glyph_sha256:final?hash(JSON.stringify(final)):null,
    draft:fs.existsSync(draftPath)});
}
summary.queue=rows.filter(r=>!r.accepted).length;
const manifest={schema:1,frozen_at:new Date().toISOString(),
  git:{head:git('rev-parse','HEAD'),dirty:(git('status','--porcelain')||'').split('\n').filter(Boolean)},
  catalog:catalog.source,catalog_hash:catalogHash,algorithm_hash:algorithmHash,
  index:{generated_at:index.generated_at,algorithm_hash:index.algorithm_hash,algorithm_matches:index.algorithm_hash===algorithmHash,rows:Object.keys(index.rows||{}).length},
  baseline_date:'2026-11-24',summary,queue_order:'catalog',rows};
const out=path.resolve(root,outArg||`scripts/production/left-right-frozen-${manifest.frozen_at.slice(0,10).replace(/-/g,'')}.json`);
if(!out.startsWith(path.join(root,'scripts','production')+path.sep)&&!out.startsWith(path.join(dir,'tmp')+path.sep))throw Error('输出位置须在 scripts/production 或 data/tmp 内');
fs.writeFileSync(out,JSON.stringify(manifest,null,1));
const ext=Object.entries(summary.extension).map(([k,v])=>`${k} ${v}`).join('、');
console.log(`冻结 ${summary.scope} 字（基线 ${BASELINE}，差异 ${summary.delta>=0?'+':''}${summary.delta}）：人工通过 ${summary.accepted.reviewed_pass}、自动通过 ${summary.accepted.automatic_pass}、待审 ${summary.pending}`);
console.log(`扩展区：${ext}；索引漏行 ${summary.index_missing.length}（${summary.index_missing.join('')}）；读取时撤回的旧自动验收 ${summary.withdrawn_automatic.length}`);
console.log(`索引 ${index.generated_at}，算法哈希 ${manifest.index.algorithm_matches?'一致':'不一致'}；待审字中 stale ${summary.stale}、未生成 ${summary.not_generated}、带人工草稿 ${summary.drafts}`);
console.log(`已写出 ${path.relative(root,out)}`);
