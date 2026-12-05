// 历史自动产物的只读复判：对冻结清单里自动验收（automatic_pass）的字，用与生产相同的共享判定重新给出
// 仍通过 / 需复核 / 证据不足三类结果，附原版本、原因和可疑笔号。全程只读 data/，运行前后比对哈希。
//   node scripts/production/rejudge.mjs [--frozen 清单.json] [--chars 字串 | --file 每行一字] [--out 结果.jsonl]
//                                     [--limit N] [--no-browser]
//   node scripts/production/rejudge.mjs --apply 结果.jsonl [--dry-run] [--log 应用日志.jsonl]
//   node scripts/production/rejudge.mjs --rollback 应用日志.jsonl
// 断点续跑：结果文件里已有且指纹（产物哈希、验收修订、候选修订）未变的字直接沿用。
// --apply 把复判为需复核／证据不足、且未经人工确认的 automatic_pass 记录改为 needs_review（confirmed=false，附原因与可疑笔号）；
// 应用前重新核对指纹与人工决定，变化即跳过；重复应用幂等。--rollback 只恢复仍是本次应用内容的记录。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {skeleton} from '../../app/lib/bridges/skeleton.mjs';
import {judgeAcceptance,CRITERION_VERSION} from '../../app/lib/bridges/acceptance-judgment.mjs';
import {judgeWithPrior} from '../../app/lib/acceptance-with-prior.mjs';
import {loadStrokePriors, priorMode} from '../../app/lib/stroke-prior.mjs';
import {launchBrowser,withStaticServer} from '../validation-browser.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const args=process.argv.slice(2);
const option=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
for(let i=0;i<args.length;i++){const a=args[i];if(['--frozen','--chars','--file','--out','--limit','--apply','--rollback','--log'].includes(a)){if(!args[i+1]||args[i+1].startsWith('--'))throw Error(a+' 需要一个值');i++;}else if(!['--no-browser','--dry-run'].includes(a))throw Error('未知参数 '+a);}
const frozenPath=path.resolve(root,option('--frozen','scripts/production/left-right-frozen-20261124.json'));
const outFile=path.resolve(root,option('--out',`scripts/production/rejudge-${new Date().toISOString().slice(0,10).replace(/-/g,'')}.jsonl`));
const limit=Number(option('--limit',0));
const useBrowser=!args.includes('--no-browser');
const applyFile=option('--apply'),rollbackFile=option('--rollback');
const dryRun=args.includes('--dry-run');
if(applyFile&&rollbackFile)throw Error('--apply 与 --rollback 不能同时使用');
if(dryRun&&!applyFile)throw Error('--dry-run 须与 --apply 同用');
if(!outFile.startsWith(path.join(root,'scripts','production')+path.sep)&&!outFile.startsWith(path.join(root,'data','tmp')+path.sep))throw Error('输出位置须在 scripts/production 或 data/tmp 内');

// DATA_DIR 指向隔离目录时可在副本上演练应用与回滚（服务端同一约定）。
const dir=process.env.DATA_DIR?path.resolve(process.env.DATA_DIR):path.join(root,'data');
const ctx=createContext(root,dir);
const {catalog,hash,read,files}=ctx;
const dataPath=(...parts)=>path.join(dir,...parts);
const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});const t=file+'.'+process.pid+'.tmp';fs.writeFileSync(t,JSON.stringify(value,null,2));fs.renameSync(t,file);};
// 应用或回滚前重新核对当前指纹：产物、验收记录（修订、时间、决定、人工确认）和候选修订任一变化都视为过期结果。
const fingerprintOf=char=>{
 const productPath=dataPath('reviewed',char+'.json');
 if(!fs.existsSync(productPath))return null;
 const product=JSON.parse(fs.readFileSync(productPath,'utf8')),review=read(files(char,'reviews')),candidate=read(files(char,'auto'));
 const productSha=hash(JSON.stringify(product)),candidateMatches=!!candidate&&hash(JSON.stringify(candidate.glyph))===productSha;
 return {product_sha256:productSha,review_revision:review?.revision??null,review_updated_at:review?.updated_at??null,review_decision:review?.decision??null,review_confirmed:review?.confirmed??null,candidate_revision:candidateMatches?candidate.revision:null};
};
const readRows=file=>fs.readFileSync(path.resolve(root,file),'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
if(rollbackFile){
 // 只恢复仍是本次应用内容的记录；之后又被人工改过的保留。
 let restored=0,kept=0;
 for(const entry of readRows(rollbackFile)){
  if(entry.action!=='applied')continue;
  const current=read(files(entry.char,'reviews'));
  if(!current||JSON.stringify(current)!==JSON.stringify(entry.applied_review)){kept++;continue;}
  if(entry.previous_review)write(files(entry.char,'reviews'),entry.previous_review);else fs.rmSync(files(entry.char,'reviews'));
  restored++;
 }
 console.log(`回滚：恢复 ${restored} 条，保留 ${kept} 条（已被再次修改）。请运行 node scripts/production/status.mjs 重建索引。`);
 process.exit(0);
}
if(applyFile){
 const rows=readRows(applyFile);
 const logFile=path.resolve(root,option('--log',`scripts/production/rejudge-apply-${new Date().toISOString().slice(0,10).replace(/-/g,'')}.jsonl`));
 const logged=new Set(fs.existsSync(logFile)?readRows(logFile).filter(e=>e.action==='applied').map(e=>e.char):[]);
 const counts={applied:0,skipped:0},reasons={};
 for(const row of rows){
  if(!['review','insufficient'].includes(row.class)||logged.has(row.char))continue;
  const skip=reason=>{counts.skipped++;reasons[reason]=(reasons[reason]||0)+1;if(!dryRun)fs.appendFileSync(logFile,JSON.stringify({char:row.char,action:'skipped',reason,at:new Date().toISOString()})+'\n');};
  const current=read(files(row.char,'reviews'));
  if(!current){skip('no_review');continue;}
  if(current.decision!=='automatic_pass'){skip('already_applied_or_changed');continue;}
  if(current.confirmed===true){skip('human_confirmed');continue;}
  if(!row.fingerprint||JSON.stringify(fingerprintOf(row.char))!==JSON.stringify(row.fingerprint)){skip('fingerprint_changed');continue;}
  const judgment=row.judgment||{};
  const signals=[...(judgment.blocking||[])];
  if(judgment.suspect_strokes?.length)signals.push(`可疑笔号 ${judgment.suspect_strokes.join('、')}`);
  if(judgment.uncovered!=null&&judgment.uncovered>judgment.limit)signals.push(`加粗中线未覆盖 ${judgment.uncovered}（上限 ${judgment.limit}）`);
  if(judgment.missing_evidence?.length)signals.push(`证据不足：${judgment.missing_evidence.join('、')}`);
  const now=new Date().toISOString();
  const next={...current,decision:'needs_review',confirmed:false,reason:`历史复判（判据 ${row.criterion}）：${signals.join('；')||row.class}`,updated_at:now,
   rejudged:{criterion:row.criterion,verdict:judgment.verdict,suspect_strokes:judgment.suspect_strokes||[],stroke_checks:judgment.stroke_checks||[],blocking:judgment.blocking||[],missing_evidence:judgment.missing_evidence||[],applied_at:now}};
  if(!dryRun){write(files(row.char,'reviews'),next);fs.appendFileSync(logFile,JSON.stringify({char:row.char,action:'applied',previous_review:current,applied_review:next,at:now})+'\n');}
  counts.applied++;
 }
 console.log(`${dryRun?'演练':'应用'}：改写 ${counts.applied} 条，跳过 ${counts.skipped} 条 ${JSON.stringify(reasons)}。${dryRun?'':'请运行 node scripts/production/status.mjs 重建索引。'}`);
 process.exit(0);
}

const frozen=JSON.parse(fs.readFileSync(frozenPath,'utf8'));
const charsArg=option('--chars'),fileArg=option('--file');
let scope=charsArg?[...charsArg]:fileArg?fs.readFileSync(path.resolve(root,fileArg),'utf8').split(/\s+/).filter(Boolean)
 :frozen.rows.filter(r=>r.accepted==='automatic_pass').map(r=>r.char);
scope=[...new Set(scope)];
if(limit)scope=scope.slice(0,limit);

const WATCHED=['reviews','reviewed','bridges','auto'];
const snapshot=()=>{const out={};for(const name of WATCHED){const base=dataPath(name);out[name]={};if(!fs.existsSync(base))continue;for(const f of fs.readdirSync(base).sort())if(fs.statSync(path.join(base,f)).isFile())out[name][f]=hash(fs.readFileSync(path.join(base,f)));}return out;};
const before=snapshot();

const done=new Map();
if(fs.existsSync(outFile))for(const line of fs.readFileSync(outFile,'utf8').split('\n')){if(!line.trim())continue;const row=JSON.parse(line);if(row.char)done.set(row.char,row);}
const results=[];
let reused=0;
const needBrowser=[];
for(const char of scope){
 const code=char.codePointAt(0).toString(16);
 const productPath=dataPath('reviewed',char+'.json');
 if(!fs.existsSync(productPath)){results.push({char,code,class:'missing_product'});continue;}
 const product=JSON.parse(fs.readFileSync(productPath,'utf8'));
 const review=read(files(char,'reviews')),candidate=read(files(char,'auto'));
 const productSha=hash(JSON.stringify(product));
 const candidateMatches=!!candidate&&hash(JSON.stringify(candidate.glyph))===productSha;
 const fingerprint={product_sha256:productSha,review_revision:review?.revision??null,review_updated_at:review?.updated_at??null,review_decision:review?.decision??null,review_confirmed:review?.confirmed??null,
  candidate_revision:candidateMatches?candidate.revision:null};
 const prior=done.get(char);
 if(prior&&JSON.stringify(prior.fingerprint)===JSON.stringify(fingerprint)&&prior.criterion===CRITERION_VERSION){reused++;results.push(prior);continue;}
 const geometry=candidateMatches?candidate.geometry??null:null;
 const uncovered=geometry?.median_uncovered_px;
 const row={char,code,criterion:CRITERION_VERSION,fingerprint,human_confirmed:review?.confirmed===true,
  evidence:{candidate_matches:candidateMatches,geometry:!!geometry,uncovered_measured:Number.isSafeInteger(uncovered)?'stored':'browser'},
  inputs:{sequence:catalog.characters[char]?.sequence?.length??0,reference:fs.existsSync(path.join(root,'vendor/makemeahanzi-medians',char+'.json'))}};
 if(!Number.isSafeInteger(uncovered))needBrowser.push({char,row,product});
 else row.uncovered=uncovered;
 results.push(row);
}
// 缺少覆盖面积的历史产物用审查页同款栅格器补测；其余指标沿用原产物。
if(needBrowser.length&&useBrowser){
 await withStaticServer(0,async origin=>{
  const browser=await launchBrowser();
  try{
   const page=await browser.newPage();
   await page.goto(origin+'/scripts/technical-validation/geometry.js');
   for(const {char,row,product} of needBrowser){
    const input=read(path.join(root,'data/font-inputs',row.code+'.json'));
    row.uncovered=await page.evaluate(async ({path,medians})=>{
     const {rasterize,uncoveredByMedians}=await import('/scripts/technical-validation/geometry.js');
     return uncoveredByMedians(rasterize([path],1024),medians,1024);
    },{path:input.path,medians:product.medians});
   }
  }finally{await browser.close();}
 });
}else if(needBrowser.length)for(const {row} of needBrowser)delete row.uncovered;

let browserSkipped=needBrowser.length&&!useBrowser?needBrowser.length:0;
const fresh=[];
for(const row of results){
 if(row.class==='missing_product')continue;
 if(done.get(row.char)===row)continue;
 const {char,code}=row;
 const product=JSON.parse(fs.readFileSync(dataPath('reviewed',char+'.json'),'utf8'));
 const review=read(files(char,'reviews')),candidate=read(files(char,'auto'));
 const candidateMatches=row.fingerprint.candidate_revision!==null;
 const refFile=path.join(root,'vendor/makemeahanzi-medians',char+'.json');
 const reference=fs.existsSync(refFile)?JSON.parse(fs.readFileSync(refFile,'utf8')).medians:null;
 let atoms=null;try{atoms=skeleton(char,catalog.models);}catch{}
 const reasons=candidateMatches?(candidate.reasons||[]).filter(r=>r!=='candidate_outdated'):[];
 const inputs={char,glyph:product,sequence:catalog.characters[char].sequence,geometry:candidateMatches?candidate.geometry??null:null,
  reasons,log:candidateMatches?candidate.log??null:null,reference,guide:candidateMatches?candidate.guide:null,uncovered:row.uncovered,revision:candidateMatches?candidate.revision:null,atoms};
 // 已登记逐笔先验（STROKE_PRIOR）与新候选入口同一口径：同一份索引、同一模式；结论里带索引哈希。
 const mode=priorMode(),priors=mode==='off'?null:loadStrokePriors(dir,{root,rebuild:false});
 const fontInput=priors?read(path.join(root,'data','font-inputs',code+'.json')):null;
 const judgment=judgeWithPrior(inputs,{mode,conventions:{catalog},...(priors&&fontInput?{prior:{char,glyph:product,sequence:inputs.sequence,catalog,outline:fontInput.path,priors,guide:inputs.guide}}:{})});
 row.judgment=judgment;
 row.class=judgment.verdict==='machine_pass'?'pass':judgment.verdict==='insufficient'?'insufficient':'review';
 fresh.push(row);
}

fs.mkdirSync(path.dirname(outFile),{recursive:true});
const stream=fs.createWriteStream(outFile,{flags:'w'});
for(const row of results)stream.write(JSON.stringify(row)+'\n');
stream.end();
await new Promise(ok=>stream.once('finish',ok));

const summary={schema:1,criterion:CRITERION_VERSION,prior:{mode:priorMode(),index:loadStrokePriors(dir,{root,rebuild:false})?.sha256??null},generated_at:new Date().toISOString(),frozen:frozenPath,scale:scope.length,
  reused,rejudged:fresh.length,browser_uncovered:useBrowser?needBrowser.length:0,browser_skipped:browserSkipped,
  classes:{pass:0,review:0,insufficient:0,missing_product:0},human_confirmed:0,
  review_by_signal:{suspect:0,uncovered:0,blocking:0,missing_evidence:0},insufficient_missing:{},top_suspect:[]};
const suspectCount=new Map();
for(const row of results){
 if(row.class==='missing_product'){summary.classes.missing_product++;continue;}
 summary.classes[row.class]++;
 if(row.human_confirmed)summary.human_confirmed++;
 const j=row.judgment;if(!j)continue;
 if(row.class==='review'){
  if(j.blocking.length)summary.review_by_signal.blocking++;
  if(j.suspect_strokes.length){summary.review_by_signal.suspect++;for(const s of j.suspect_strokes)suspectCount.set(s,(suspectCount.get(s)||0)+1);}
  if(j.uncovered!=null&&j.limit!=null&&j.uncovered>j.limit)summary.review_by_signal.uncovered++;
 }
 if(row.class==='insufficient')for(const m of j.missing_evidence)summary.insufficient_missing[m]=(summary.insufficient_missing[m]||0)+1;
}
summary.top_suspect=[...suspectCount.entries()].sort((a,b)=>b[1]-a[1]).slice(0,15).map(([stroke,count])=>({stroke,count}));
const after=snapshot();
const changed=WATCHED.filter(name=>JSON.stringify(before[name])!==JSON.stringify(after[name]));
summary.read_only=changed.length===0;summary.changed_dirs=changed;
fs.writeFileSync(outFile.replace(/\.jsonl$/,'.summary.json'),JSON.stringify(summary,null,1));
console.log(`复判 ${scope.length} 字（沿用 ${reused}，新判 ${fresh.length}；浏览器补测覆盖面积 ${summary.browser_uncovered}${browserSkipped?`，跳过 ${browserSkipped}`:''}）：仍通过 ${summary.classes.pass}、需复核 ${summary.classes.review}、证据不足 ${summary.classes.insufficient}、缺产物 ${summary.classes.missing_product}；其中人工确认过的自动记录 ${summary.human_confirmed} 单列。`);
console.log(`需复核构成：阻断 ${summary.review_by_signal.blocking}、可疑笔 ${summary.review_by_signal.suspect}、覆盖面积超限 ${summary.review_by_signal.uncovered}；证据不足缺项 ${JSON.stringify(summary.insufficient_missing)}；只读校验 ${summary.read_only?'通过（data/ 无变化）':'失败：'+changed.join(' ')}`);
console.log(`结果 ${path.relative(root,outFile)}，汇总 ${path.relative(root,outFile.replace(/\.jsonl$/,'.summary.json'))}`);
if(!summary.read_only)process.exitCode=1;
