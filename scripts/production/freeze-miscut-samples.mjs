// 冻结新增错切类型的同字修前／修后样本：修前取人工退回时的验收指纹，并在退回所在提交上无草稿重建以验证可复现；
// 修后取当前人工验收产物。记录错误笔号（人工描述＋修前后实际变化笔号）、现有判据的提示笔号，以及独立对照。
//   node scripts/production/freeze-miscut-samples.mjs [--out 文件] [--worktree-root 目录] [--no-reproduce]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {canApprove} from '../../app/lib/review-policy.mjs';
import {bounds,fit} from '../../app/lib/bridges/shared.mjs';
import {skeleton} from '../../app/lib/bridges/skeleton.mjs';
import {misplacedCrossing} from '../../app/lib/bridges/crossing-ownership.mjs';
import {strokeReview} from '../../app/lib/bridges/stroke-review.mjs';
import {launchBrowser,withStaticServer} from '../validation-browser.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const args=process.argv.slice(2);
const option=name=>{const i=args.indexOf(name);return i<0?undefined:args[i+1];};
const out=path.resolve(root,option('--out')||`scripts/production/miscut-samples-${new Date().toISOString().slice(0,10).replace(/-/g,'')}.json`);
const worktreeRoot=path.resolve(option('--worktree-root')||path.join(os.homedir(),'Repositories/tmp'));
const reproduce=!args.includes('--no-reproduce');
for(let i=0;i<args.length;i++){
 const a=args[i];
 if(a==='--out'||a==='--worktree-root'){if(!args[i+1]||args[i+1].startsWith('--'))throw Error(a+' 需要一个值');i++;}
 else if(a!=='--no-reproduce')throw Error('未知参数 '+a);
}
if(!out.startsWith(path.join(root,'scripts','production')+path.sep))throw Error('输出位置须在 scripts/production 内');

// 人工退回记录所在的提交；该提交上的验收指纹（glyph_sha256、revision）就是修前版本。
const B2='bbe80661',B1='d48c31b9';
const TYPES=[
 {id:'seam-fold-horizontal-hook',name:'横撇与竖钩接缝',mechanism:'折笔收尾与相邻竖钩共用切口时，桥应沿轮廓延长线落到接缝',fix:'app/lib/bridges/stroke-contacts.mjs restoreHookContact',regression:'node scripts/production/check-generated.mjs 馞 --retry --bridges',
  samples:[{char:'馞',human_suspect:[3,4,14,15],note:'人工修第 3、4、14、15 笔后验收，桥 24→23'}],
  controls:[{char:'馥',strokes:[13,15],note:'采用馞的手修香旁；右日第 13 笔横折保留右臂，第 15 笔封口横'},
   {char:'馧',strokes:[14,15,16,17],note:'采用馞香旁；右皿第 15 笔沿右壁到底，14、16、17 各有独立竖段'}]},
 {id:'horizontal-crossing-slanted-vertical',name:'跨斜竖的横段归属',mechanism:'横画穿过斜竖时，一侧横段被并入竖画',fix:'crossing-group / crossing-ownership',regression:'node --test app/test/crossing-group.test.mjs',before_commit:B1,
  samples:[{char:'辉',human_suspect:[9,10,11,12],note:'第 9、11 笔横跨度 >450；第 10 笔横折、第 12 笔竖完整'},
   {char:'飙',human_suspect:[1,5,8,9,13,14],note:'三组犬的横、左下犬的点、右侧风的撇与横斜钩'}]},
 {id:'piercing-horizontal-frame',name:'穿框横与框壁',mechanism:'横画贯穿封闭框时被框壁截断，或框壁被横分割',fix:'rejected-splits / contour-recovery',regression:'node --test app/test/rejected-splits.test.mjs',
  samples:[{char:'齉',human_suspect:[15,16,17,18,19],note:'第 15–19 笔穿框横、框壁和贯穿竖'}],
  controls:[{char:'翀',strokes:[7,8,10],note:'右中第 7 笔左竖与第 8 笔横折分开，第 10 笔贯穿框内'}]},
 {id:'bird-shoulder',name:'隹肩三角碎块',mechanism:'隹起笔撇、竖与第一横相接处多切出三角斜桥',fix:'app/lib/bridges/short-tailed-bird.mjs',regression:'node --test app/test/bird-shoulder.test.mjs',
  samples:[{char:'彟',human_suspect:[10,11]},{char:'氍',human_suspect:[11,12]},{char:'罐',human_suspect:[16,17]},{char:'雠',human_suspect:[1,2,11,12]}],
  controls:[{char:'雀',note:'骨架含隹但不命中轮廓条件，走原流程'},{char:'戳',note:'同上'},{char:'隺',note:'同上'},{char:'傕',note:'同上'},{char:'燋',note:'同上'},{char:'鹱',note:'同上'}]},
 {id:'short-horizontal-median-tail',name:'短横中线收笔',mechanism:'带三角右衬线的短横，中线沿衬线斜向下收笔',fix:'app/lib/bridges/horizontal-median.mjs',regression:'node --test app/test/horizontal-median.test.mjs',
  samples:[{char:'麟',human_suspect:[8,10],note:'第 8、10 笔短横沿主体向右收笔；提、横折、横钩保留原轨迹'}]},
 {id:'enclosure-right-arm',name:'口部右臂与底横',mechanism:'横折的右臂被截短或与底横、相邻竖错接',fix:'rejected-splits / rectangular-counter',regression:'node --test app/test/rejected-splits.test.mjs',
  samples:[{char:'群',human_suspect:[5,6,7],note:'左君的口第 5–7 笔分开'},{char:'罐',human_suspect:[22,23],note:'两个口的右臂；第 23 笔横上仍带第 22 笔竖的一截'},
   {char:'肄',human_suspect:[8,10]},{char:'肆',human_suspect:[8,10]},{char:'静',human_suspect:[11,12,13],note:'第 11 笔横折保留右臂，第 13 笔横独立'},
   {char:'翀',human_suspect:[7,8]},{char:'斶',human_suspect:[5,16],note:'右蜀第 5 笔竖带横，第 16 笔提占了右侧长钩'},{char:'斠',human_suspect:[4,9],note:'左部第 4 笔竖带长横，第 9 笔横只剩小块'},
   {char:'赜',human_suspect:[4,5]},{char:'馘',human_suspect:[6,15],note:'左首第 6 笔横折缺横头，右或第 15 笔斜钩带长横'},{char:'麒',human_suspect:[10],note:'左鹿多个横段被截短'},
   {char:'麸',human_suspect:[3,10,11],note:'左麦第 3 笔竖带横；右夫第 10、11 笔撇捺错接'},{char:'黼',human_suspect:[5,6,19]},{char:'牖',human_suspect:[11,15]}]},
 {id:'fold-crossing-pie-keeps-head',name:'横折跨撇保留横头',mechanism:'横折的横段跨过撇时被切去横头',fix:'rejected-splits',regression:'node --test app/test/rejected-splits.test.mjs',
  samples:[{char:'缺',human_suspect:[7,9],note:'第 7 笔横折跨过第 9 笔撇，保留完整横头'}]},
 {id:'closing-horizontal',name:'封口横与皿部',mechanism:'框底封口横被截短或与竖错接；皿部外框与上方撇画重叠',fix:'dish-contours / contour-recovery',regression:'node --test app/test/dish-contours.test.mjs',
  samples:[{char:'馥',human_suspect:[13,15],note:'第 13 笔横折保留右臂，第 15 笔接回整条封口横'},{char:'馧',human_suspect:[14,15,16,17]},
   {char:'蠲',human_suspect:[11,16,19,22],note:'左下皿 5 笔在局部与整字中都完整'}]},
 {id:'pie-crossing-horizontal',name:'撇捺穿过横',mechanism:'撇穿过横时交叉处漏提末笔捺',fix:'missed-run / contour-recovery',regression:'node --test app/test/missed-run.test.mjs',
  samples:[{char:'辣',human_suspect:[6,7,14],note:'右束第 14 笔捺沿现有桥的交点闭合'}]},
 {id:'fold-pie-thin-edge',name:'横撇细边',mechanism:'横撇的细边在 1024 栅格中断成两小块',fix:'ink-coverage / local-cut-repair',regression:'node --test app/test/rejected-splits.test.mjs',
  samples:[{char:'黻',human_suspect:[13,14,15,16],note:'第 15 笔横撇细边四连通；13、14 占同一横，16 捺带相邻笔'}]},
 {id:'projected-bridge',name:'向上投影建桥',mechanism:'选中端点向上投影到已有桥，只切开一个区域',fix:'app/server/index.mjs project_up / stroke-contacts',regression:'node --test app/test/projected-bridge.test.mjs',
  samples:[{char:'矜',human_suspect:[4,5],note:'端点 7 投影到桥 2–6，整字 8→9 区'}]},
 {id:'left-pie-panel',name:'左爿与右羊迁移',mechanism:'爿部横竖错接；右羊采用群的来源',fix:'component transfer',regression:'node --test app/test/component-roundtrip.test.mjs',
  samples:[{char:'牁',human_suspect:[1,5,9],note:'左爿 4 笔、右可 5 笔；右口封口横单独播放'},{char:'牂',human_suspect:[6,7,8,9,10],note:'左爿取自牁，右羊取自群'}]},
 {id:'unclassified',name:'仅有人工退回，机制未单列',mechanism:'人工退回时未逐笔描述，修前后变化笔号见记录',fix:'B20261123-II 续修（SCRIPT-ISSUES 39 字表）',regression:'node scripts/production/check-batch-b.mjs',
  samples:[{char:'斌',human_suspect:[]},{char:'斓',human_suspect:[]},{char:'毵',human_suspect:[1],note:'第 3 笔横上缘突起，核对第 1 笔收笔'},
   {char:'氍',human_suspect:[]},{char:'臻',human_suspect:[1,2]},{char:'艴',human_suspect:[2]},{char:'赖',human_suspect:[2,4]},{char:'赭',human_suspect:[10]},
   {char:'魏',human_suspect:[10,11,14],note:'右鬼第 10–11 笔对应及第 14 笔撇的交叉归属'},{char:'麟',human_suspect:[10]},{char:'麹',human_suspect:[10],note:'右米第 10 笔点占了横的一段'},
   {char:'𬌗',human_suspect:[2],note:'左牙第 2 笔竖折带相邻竖段'}]},
];

const ctx=createContext(root,path.join(root,'data'));
const {catalog,hash,read,files,algorithmHash,catalogHash}=ctx;
const candidates=createCandidates(ctx,{canApprove});
const git=(cwd,...a)=>execFileSync('git',a,{cwd,encoding:'utf8',maxBuffer:1<<28,stdio:['ignore','pipe','ignore']});
const HEAD=git(root,'rev-parse','HEAD').trim();
const guideFor=char=>{const atoms=skeleton(char,catalog.models),box=bounds(atoms.flatMap(a=>a.points));return atoms.map(a=>fit(a.points,box,[0,900,1024,-124]));};

// 在退回所在提交上无草稿重建：复用该提交的代码、目录、验收库和人工来源状态。
function worktreeFor(commit){
 const dir=path.join(worktreeRoot,`mmast-wt-${commit}`);
 if(!fs.existsSync(path.join(dir,'.git'))){
  fs.mkdirSync(worktreeRoot,{recursive:true});
  git(root,'worktree','add','--detach',dir,commit);
 }
 for(const p of ['vendor','data/catalog.json','data/font-inputs']){
  const link=path.join(dir,p);
  fs.mkdirSync(path.dirname(link),{recursive:true});
  fs.rmSync(link,{force:true});
  fs.symlinkSync(path.join(root,p),link,'dir');
 }
 return dir;
}
const REPRODUCE=`
const chars=JSON.parse(process.env.MM_CHARS);
const {createContext}=await import('./app/server/context.mjs');
const {createCandidates}=await import('./app/server/candidates.mjs');
const {generate}=await import('./app/lib/production-core.mjs');
const root=process.cwd()+'/';
const ctx=createContext(root,root+'data');
const cand=createCandidates(ctx,{});
const out={};
for(const char of chars){
 const input=await cand.inputFor(char),entry=cand.entry(char);
 const templates=[cand.previousComponentFor(char,null)??cand.leftRenFor(char),...cand.automaticComponentsFor(char)].filter(Boolean);
 const c=generate({...input,deep_recovery:true},entry,ctx.catalog.models,null,cand.confirmedBi(),cand.referenceFor(char),templates);
 out[char]={glyph:c.glyph,revision:ctx.revisionFor(c,input.font_sha256),reasons:c.reasons,method:c.method,bridges:c.bridges};
}
process.stdout.write(JSON.stringify(out));`;
function reproduceAt(commit,chars){
 const dir=worktreeFor(commit);
 const raw=execFileSync(process.execPath,['--input-type=module','-e',REPRODUCE],{cwd:dir,env:{...process.env,MM_CHARS:JSON.stringify(chars)},encoding:'utf8',maxBuffer:1<<28,stdio:['ignore','pipe','inherit']});
 return JSON.parse(raw);
}

const result={schema:1,frozen_at:new Date().toISOString(),git_head:HEAD,algorithm_hash:algorithmHash,catalog_hash:catalogHash,
  before_commits:{[B2]:'B20261123-II 第二轮人工退回',[B1]:'B20261123 首轮人工退回'},
  reproduction_note:'修前版本优先取退回提交上 Git 保存的产物；否则在该提交的代码、目录、验收库和人工来源状态下无草稿重建（deep_recovery），glyph_sha256 与 revision 均一致才算复现。两个提交都不一致时只保留验收指纹。',
  types:[]};
const needReproduce={};
for(const type of TYPES){
 const row={...type,samples:[],controls:[]};
 const commits=type.before_commit?[type.before_commit]:[B2,B1];
 for(const sample of type.samples){
  const char=sample.char,code=char.codePointAt(0).toString(16);
  const attempts=[];
  for(const commit of commits){
   let reviewAt;
   try{reviewAt=JSON.parse(git(root,'show',`${commit}:data/reviews/${code}.json`));}catch{continue;}
   if(!['needs_review','automatic_pass'].includes(reviewAt.decision))continue;
   const storedPath=`data/reviewed/${char}.json`;
   let stored=null;
   try{stored=JSON.parse(git(root,'show',`${commit}:${storedPath}`));}catch{}
   const storedSha=stored?hash(JSON.stringify(stored)):null;
   const attempt={commit,review:{decision:reviewAt.decision,confirmed:!!reviewAt.confirmed,revision:reviewAt.revision,glyph_sha256:reviewAt.glyph_sha256,reason:reviewAt.reason||''},
    stored:stored?{path:storedPath,glyph_sha256:storedSha,matches_review:storedSha===reviewAt.glyph_sha256}:null,glyph:null};
   if(stored&&storedSha===reviewAt.glyph_sha256)attempt.glyph=stored;
   else if(reproduce){
    (needReproduce[char]??=[]);
    if(!needReproduce[char].includes(commit))needReproduce[char].push(commit);
   }
   attempts.push(attempt);
  }
  if(!attempts.length)throw Error(`${char} 在 ${commits.join('/')} 没有退回版本的验收记录`);
  const review=read(files(char,'reviews')),final=read(path.join(root,'data/reviewed',char+'.json'));
  const storedNow=candidates.stored(char),accepted=candidates.accepted(storedNow);
  if(!final||hash(JSON.stringify(final))!==review?.glyph_sha256)throw Error(`${char} 当前最终产物与验收记录不一致`);
  row.samples.push({char,code,attempts,human_suspect:sample.human_suspect||[],note:sample.note||'',
   after:{decision:review?.decision||null,confirmed:!!review?.confirmed,revision:review?.revision??null,glyph_sha256:review?.glyph_sha256??null,
    accepted:!!accepted,final_glyph_sha256:hash(JSON.stringify(final)),method:storedNow?.method??null,reasons:storedNow?.reasons??[],draft:fs.existsSync(path.join(root,'data/bridges',`wenjin-${code}.json`))},
   after_glyph:final});
 }
 for(const control of type.controls||[]){
  const char=control.char,code=char.codePointAt(0).toString(16),final=read(path.join(root,'data/reviewed',char+'.json')),review=read(files(char,'reviews'));
  row.controls.push({char,code,strokes:control.strokes||[],note:control.note||'',decision:review?.decision||null,confirmed:!!review?.confirmed,
   glyph_sha256:review?.glyph_sha256??null,final_glyph_sha256:final?hash(JSON.stringify(final)):null,glyph:final||null});
 }
 result.types.push(row);
}

const reproduced={};
if(Object.keys(needReproduce).length){
 const byCommit={};
 for(const [char,commits] of Object.entries(needReproduce))for(const commit of commits)(byCommit[commit]??=new Set()).add(char);
 for(const [commit,set] of Object.entries(byCommit)){
  const chars=[...set],t0=Date.now();
  Object.assign(reproduced,Object.fromEntries(Object.entries(reproduceAt(commit,chars)).map(([char,value])=>[commit+':'+char,value])));
  console.error(`在 ${commit} 无草稿重建 ${chars.length} 字，${((Date.now()-t0)/1000).toFixed(0)}s`);
 }
}
for(const type of result.types)for(const sample of type.samples){
 sample.before=null;
 for(const attempt of sample.attempts){
  const r=reproduced[attempt.commit+':'+sample.char];
  if(!attempt.glyph&&r&&needReproduce[sample.char].includes(attempt.commit)){
   const sha=hash(JSON.stringify(r.glyph));
   attempt.reproduced={revision:r.revision,method:r.method,reasons:r.reasons,glyph_sha256:sha,
    matches_review:sha===attempt.review.glyph_sha256&&r.revision===attempt.review.revision};
   if(attempt.reproduced.matches_review)attempt.glyph=r.glyph;
  }
  if(attempt.glyph&&!sample.before){sample.before=attempt;sample.before_glyph=attempt.glyph;}
 }
 if(!sample.before){sample.before=sample.attempts[0];sample.before_glyph=null;}
}

// 同一浏览器栅格器下跑现有判据：加粗中线门禁的提示笔号与横竖交叉归属。
await withStaticServer(0,async origin=>{
 const browser=await launchBrowser();
 try{
  const page=await browser.newPage();
  await page.goto(origin+'/scripts/technical-validation/geometry.js');
  const judge=async(char,glyph)=>{
   const input=read(path.join(root,'data/font-inputs',char.codePointAt(0).toString(16)+'.json'));
   // 播放覆盖面积只作诊断记在样本里；门禁不再看它（OpenSpec median-bridge-witness）
   const uncovered=await page.evaluate(async ({path,medians})=>{
    const {rasterize,uncoveredByMedians}=await import('/scripts/technical-validation/geometry.js');
    return uncoveredByMedians(rasterize([path],1024),medians,1024);
   },{path:input.path,medians:glyph.medians});
   const refFile=path.join(root,'vendor/makemeahanzi-medians',char+'.json');
   const reference=fs.existsSync(refFile)?JSON.parse(fs.readFileSync(refFile,'utf8')).medians:null;
   const gate=strokeReview(glyph,catalog.characters[char].sequence,reference,guideFor(char));
   const crossing=misplacedCrossing(glyph,catalog.characters[char].sequence);
   return {uncovered,suspect_strokes:gate?.suspect_strokes??null,requires_review:gate?.requires_review??null,
    crossing:crossing?{horizontal:crossing.horizontal+1,vertical:crossing.vertical+1}:null};
  };
  for(const type of result.types){
   for(const sample of type.samples){
    if(sample.before_glyph)sample.before_gate=await judge(sample.char,sample.before_glyph);
    sample.after_gate=await judge(sample.char,sample.after_glyph);
    const b=sample.before_glyph,a=sample.after_glyph;
    sample.changed=[];sample.outline_changed=[];sample.median_changed=[];
    if(b&&a&&b.strokes.length===a.strokes.length)for(let i=0;i<a.strokes.length;i++){
     if(b.strokes[i]!==a.strokes[i]){sample.changed.push(i+1);sample.outline_changed.push(i+1);}
     else if(JSON.stringify(b.medians[i])!==JSON.stringify(a.medians[i])){sample.changed.push(i+1);sample.median_changed.push(i+1);}
    }
    sample.error_strokes=[...new Set([...(sample.human_suspect||[]),...(sample.changed||[])])].sort((x,y)=>x-y);
   }
   for(const control of type.controls)if(control.glyph)control.gate=await judge(control.char,control.glyph);
  }
 }finally{await browser.close();}
});

// 修后产物以 data/reviewed 为准，文件内只保留其哈希。
for(const type of result.types)for(const sample of type.samples)delete sample.after_glyph;
fs.writeFileSync(out,JSON.stringify(result,null,1));
let storedCount=0,reproducedCount=0,unavailable=0;
for(const type of result.types)for(const s of type.samples){
 if(!s.before_glyph)unavailable++;
 else if(s.before.stored?.matches_review)storedCount++;
 else reproducedCount++;
}
console.log(`冻结 ${result.types.length} 类 ${result.types.reduce((n,t)=>n+t.samples.length,0)} 个修前／修后样本：修前版本由 Git 原产物取回 ${storedCount}，在退回提交上无草稿重建一致 ${reproducedCount}，仅有验收指纹 ${unavailable}；对照 ${result.types.reduce((n,t)=>n+t.controls.length,0)} 字。`);
for(const type of result.types){
 const bad=type.samples.filter(s=>!s.before_glyph).map(s=>s.char);
 const flaggedBefore=type.samples.filter(s=>s.before_glyph&&(s.before_gate.requires_review||s.before_gate.crossing)).length;
 const flaggedAfter=type.samples.filter(s=>s.after_gate.requires_review||s.after_gate.crossing).length;
 console.log(`${type.id}：样本 ${type.samples.length}，修前判据提示 ${flaggedBefore}，修后仍提示 ${flaggedAfter}${bad.length?`，修前无法复现：${bad.join('')}`:''}`);
}
for(const type of result.types)for(const c of type.controls)console.log(`  对照 ${c.char}：${c.gate?(c.gate.requires_review||c.gate.crossing?'提示 '+[...(c.gate.suspect_strokes||[]),c.gate.crossing?.horizontal,c.gate.crossing?.vertical].filter(Boolean).join(','):'放行')+(c.strokes.length?'（关注笔 '+c.strokes.join(',')+'）':''):'无产物'}`);
console.log(`已写出 ${path.relative(root,out)}`);
