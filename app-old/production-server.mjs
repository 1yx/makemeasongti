import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {generate} from './production-core.mjs';
import {canApprove} from './review-policy.mjs';
import {extract} from './bridge-core.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dir=process.env.PRODUCTION_DATA_DIR||path.join(root,'data'),port=Number(process.env.PRODUCTION_PORT||4405);
const python=process.env.FONT_PYTHON||'python3.9',run=promisify(execFile),hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const read=p=>fs.existsSync(p)?JSON.parse(fs.readFileSync(p,'utf8')):null;
const write=(p,value)=>{fs.mkdirSync(path.dirname(p),{recursive:true});const temp=p+'.tmp';fs.writeFileSync(temp,JSON.stringify(value,null,2));fs.renameSync(temp,p);};
const catalogPath=path.join(root,'data/catalog.json');
if(!fs.existsSync(catalogPath))execFileSync(python,[path.join(root,'scripts/production/prepare.py')],{stdio:'inherit'});
const catalog=read(catalogPath),catalogHash=hash(fs.readFileSync(catalogPath));
const biTargets=read(path.join(root,'scripts/radical-transfer-validation/inputs.json')).targets.map(r=>r.char),biTargetSet=new Set(biTargets);
if(catalog.schema!==2)throw Error('目录格式已更新，请运行 scripts/production/prepare.py');
const template=read(path.join(root,'data/components/必.json'));
if(!template||template.source.template_sha256!==hash(fs.readFileSync(path.join(root,'data/reviewed/珌.json'))))throw Error('部件模板未准备或来源已变化，请重新检查 scripts/production/prepare.py');
if(catalog.source.sha256!==hash(fs.readFileSync(path.join(root,'vendor/hanzi-chai-repertoire/repertoire.json.deflate'))))throw Error('字库快照已变化，请重新运行 scripts/production/prepare.py');
const algorithmHash=hash(['production-core.mjs','review-policy.mjs','production-server.mjs','bridge-core.mjs','../scripts/technical-validation/geometry.js','../scripts/production/prepare.py','../scripts/upstream-vector-validation/tool.mjs','../scripts/radical-transfer-validation/run.mjs'].map(p=>fs.readFileSync(new URL(p,import.meta.url))).join('\n'));
const fontHashes=Object.fromEntries(fs.readdirSync(path.join(root,'vendor/wenjin/ttf')).filter(p=>p.endsWith('.ttf')).map(p=>[p,hash(fs.readFileSync(path.join(root,'vendor/wenjin/ttf',p)))]));
const files=(char,folder)=>path.join(dir,folder,char.codePointAt(0).toString(16)+'.json');
const revisionFor=(c,font=c.font_sha256)=>hash(JSON.stringify({catalogHash,algorithmHash,template:template.source.template_sha256,font,reference:c.reference,bridges:c.bridges,order:c.order,reversed:c.reversed,glyph:c.glyph,error:c.error}));
function referenceFor(char){
 const file=path.join(root,'vendor/makemeahanzi-medians',char+'.json');if(!fs.existsSync(file))return null;
 const bytes=fs.readFileSync(file),reference=JSON.parse(bytes);
 if(!Array.isArray(reference.medians)||!reference.medians.length||reference.medians.some(m=>!Array.isArray(m)||m.length<2||m.some(p=>!Array.isArray(p)||p.length!==2||p.some(v=>!Number.isFinite(v)))))throw Error('参考中线格式无效');
 return {...reference,sha256:hash(bytes)};
}
function entry(char){if(typeof char!=='string'||[...char].length!==1||!catalog.characters[char])throw Error('未知字符');return catalog.characters[char];}
const loading=new Map();
async function inputFor(char){
 entry(char);
 if(!loading.has(char))loading.set(char,(async()=>{
  const cache=read(path.join(dir,'font-inputs',char.codePointAt(0).toString(16)+'.json'));
  if(cache&&cache.path&&fontHashes[cache.font_file]===cache.font_sha256)return {...cache,expected_count:entry(char).count};
  const result=await run(python,[path.join(root,'scripts/production/prepare.py'),'--char',char],{maxBuffer:2*1024*1024});
  return {...JSON.parse(result.stdout),expected_count:entry(char).count};
 })().catch(e=>{loading.delete(char);throw e;}));
 return loading.get(char);
}
function accepted(c){
 if(!c)return null;
 const review=read(files(c.char,'reviews')),glyph=read(path.join(dir,'reviewed',c.char+'.json'));
 if(review?.glyph_sha256&&review.glyph_sha256!==hash(JSON.stringify(c.glyph)))return null;
 return review&&['reviewed_pass','automatic_pass'].includes(review.decision)&&glyph&&JSON.stringify(glyph)===JSON.stringify(c.glyph)?review:null;
}
function saveAutomatic(c){
 if(c.status!=='machine_pass'||!canApprove(c)||accepted(c))return;
 const previous=read(files(c.char,'reviews'));if(previous&&['needs_review','skipped','reviewed_pass'].includes(previous.decision))return;
 write(path.join(dir,'reviewed',c.char+'.json'),c.glyph);
 write(files(c.char,'reviews'),{char:c.char,revision:c.revision,glyph_sha256:hash(JSON.stringify(c.glyph)),decision:'automatic_pass',confirmed:false,confirmed_warnings:[],reason:'自动检查完全通过',updated_at:new Date().toISOString()});
}
function stored(char){entry(char);const c=read(files(char,'auto'));if(c&&!accepted(c)&&(c.source?.catalog_hash!==catalogHash||c.source?.algorithm_hash!==algorithmHash||c.font_file&&c.font_sha256!==fontHashes[c.font_file]||c.reference?.sha256&&c.reference.sha256!==referenceFor(char)?.sha256)){c.status='stale';c.reasons=[...new Set([...c.reasons,'candidate_outdated'])];}return c;}
function summary(char){const c=stored(char),saved=read(files(char,'reviews')),approval=accepted(c),review=approval||(saved&&c&&c.status!=='stale'&&saved.revision===c.revision?saved:null);return {status:c?.status||'not_generated',review:review?.decision||'pending',accepted:!!approval,reviewable:!approval&&review?.decision!=='needs_review'&&review?.decision!=='skipped'&&canApprove(c),reason:review?.reason||'',reasons:c?.reasons||[]};}
function checked(metrics,candidate){
 const n=candidate.glyph.strokes.length;
 if(!metrics||!Array.isArray(metrics.strokes)||metrics.strokes.length!==n)throw Error('几何检查结果不完整');
 for(const key of ['ink_px','missing_px','overflow_px'])if(!Number.isInteger(metrics[key])||metrics[key]<0||metrics[key]>1024*1024)throw Error('几何指标无效');
 if(metrics.ink_px===0)throw Error('原字形为空');
 if(metrics.missing_px>metrics.ink_px||metrics.ink_px+metrics.overflow_px>1024*1024)throw Error('合成指标不一致');
 for(const key of ['empty_strokes','fragmented_strokes'])if(!Array.isArray(metrics[key])||metrics[key].some(i=>!Number.isInteger(i)||i<1||i>n))throw Error('笔画检查无效');
 for(const [i,s] of metrics.strokes.entries()){for(const k of ['area_px','components_4','median_points_outside','median_points'])if(!Number.isInteger(s[k])||s[k]<0||s[k]>1024*1024)throw Error('逐笔指标无效');if(s.stroke!==i+1||s.median_points!==(candidate.glyph.medians[i]?.length||0)||s.median_points_outside>s.median_points)throw Error('指标与候选笔画不一致');}
 if(JSON.stringify(metrics.empty_strokes)!==JSON.stringify(metrics.strokes.filter(s=>s.area_px===0).map(s=>s.stroke))||JSON.stringify(metrics.fragmented_strokes)!==JSON.stringify(metrics.strokes.filter(s=>s.components_4>1).map(s=>s.stroke)))throw Error('碎片或空笔画指标不一致');
 const reasons=[];
 if(metrics.missing_px>2||metrics.overflow_px>2)reasons.push('composite_difference');
 if(metrics.empty_strokes.length)reasons.push('empty_strokes');
 if(metrics.fragmented_strokes.length)reasons.push('fragmented_strokes');
 if(metrics.strokes.some(s=>s.median_points_outside))reasons.push('median_points_outside');
 return reasons;
}
const server=http.createServer(async(req,res)=>{
 const send=(value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
 try{
  const url=new URL(req.url,'http://localhost');
  if(req.method==='GET'&&url.pathname==='/api/catalog'){
   const q=url.searchParams.get('q')||'',component=url.searchParams.get('component')||'',filter=url.searchParams.get('status')||'',batch=url.searchParams.get('batch')||'';
   if(batch&&batch!=='bi31')throw Error('未知回归组');
   const candidates=Object.values(catalog.characters).filter(e=>(e.tier||component||batch)&&(!batch||biTargetSet.has(e.char))&&(!q||e.char.includes(q)||e.components.some(c=>catalog.models[c]?.name?.includes(q)))&&(!component||e.components.includes(component)));
   if(batch)candidates.sort((a,b)=>biTargets.indexOf(a.char)-biTargets.indexOf(b.char));
   const rows=candidates.map(e=>({char:e.char,tier:e.tier,count:e.count,...summary(e.char)})).filter(e=>!filter||e.status===filter||filter==='needs_review'&&e.review==='needs_review'||filter==='reviewable'&&e.reviewable);
   const offset=Math.max(0,Number(url.searchParams.get('offset'))||0);
   send({source:catalog.source,gsc_count:catalog.gsc_count,total:rows.length,rows:rows.slice(offset,offset+20)});return;
  }
  if(req.method==='GET'&&url.pathname==='/api/character'){
   const char=url.searchParams.get('char'),e=entry(char),models=Object.fromEntries(e.dependencies.map(c=>[c,catalog.models[c]]));
   send({entry:e,models,fallbacks:Object.fromEntries(e.dependencies.filter(c=>catalog.fallbacks[c]).map(c=>[c,catalog.fallbacks[c]])),candidate:stored(char),...summary(char)});return;
  }
  if(req.method==='POST'){
   if(new URL(req.headers.origin||'http://invalid').host!==req.headers.host){send({error:'请求来源无效'},403);return;}
   const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>2*1024*1024)throw Error('请求过大');chunks.push(chunk);}
   const body=JSON.parse(Buffer.concat(chunks).toString('utf8')),e=entry(body.char),char=e.char;
   if(url.pathname==='/api/generate'){
    const saved=stored(char);if(accepted(saved)&&body.force!==true){send({...saved,accepted:true});return;}
    let input,candidate;
    try{input=await inputFor(char);const draft=read(path.join(dir,'bridges',`wenjin-${char.codePointAt(0).toString(16)}.json`));candidate=generate(input,e,catalog.models,draft,template,referenceFor(char));}
    catch(error){candidate={char,expected_count:e.count,path:input?.path||'',hash:input?.hash||null,glyph:{char,strokes:[],medians:[]},bridges:[],order:[],reversed:[],review:'pending',status:'failed',reasons:['generation_failed'],error:(error&&error.message)||String(error).slice(0,300)};}
    candidate.source={catalog:catalog.source,catalog_hash:catalogHash,algorithm_hash:algorithmHash};
    candidate.revision=revisionFor(candidate,input?.font_sha256);
    const previous=stored(char);
    if(previous?.revision===candidate.revision&&previous.geometry&&candidate.status!=='failed'){candidate.geometry=previous.geometry;candidate.reasons=[...new Set([...candidate.reasons,...checked(previous.geometry,candidate)])];candidate.status=candidate.reasons.length?'needs_review':'machine_pass';}
    write(files(char,'auto'),candidate);saveAutomatic(candidate);send(candidate);return;
   }
   const candidate=stored(char);if(!candidate||body.revision!==candidate.revision)throw Error('候选已变化，请重新加载后检查');
   if(candidate.status==='stale')throw Error('候选来源或算法已变化，请重新生成');
   if(url.pathname==='/api/repair'){
    if(!candidate.geometry||candidate.raw?.length!==e.count||!candidate.bridges.length)throw Error('当前候选无法通过恢复原生切口补齐，请先修桥');
    const result=extract({...candidate,preserve_bridges:candidate.bridges},candidate.bridges);
    const next={...candidate,...result,cut_style:'straight',preserve_bridges:candidate.bridges,glyph:{char,strokes:candidate.order.map(i=>result.strokes[i]),medians:candidate.glyph.medians}};
    const flags=checked(body.metrics,next),before=candidate.geometry;
    if(flags.length||body.metrics.missing_px>before.missing_px||body.metrics.overflow_px>before.overflow_px||body.metrics.missing_px+body.metrics.overflow_px>=before.missing_px+before.overflow_px)throw Error('恢复原生切口未通过检查或没有改善，原候选已保留');
    next.geometry=body.metrics;next.reasons=candidate.reasons.filter(r=>!['composite_difference','empty_strokes','fragmented_strokes','median_points_outside'].includes(r));next.status=next.reasons.length?'needs_review':'machine_pass';
    next.repair={method:'preserve_native_cuts',previous_revision:candidate.revision,before:{missing_px:before.missing_px,overflow_px:before.overflow_px}};next.revision=revisionFor(next);
    write(path.join(dir,'bridges',`wenjin-${char.codePointAt(0).toString(16)}.json`),{char,font:next.font,hash:next.hash,bridges:next.bridges,preserve_bridges:next.preserve_bridges,cap_precision:next.cap_precision,cut_style:next.cut_style,auto_recovery:false,order:next.order,reversed:next.reversed,reference:next.reference,repair:next.repair,updated_at:new Date().toISOString()});
    write(files(char,'auto'),next);saveAutomatic(next);send(next);return;
   }
   if(url.pathname==='/api/check'){
    if(candidate.status==='failed')throw Error('请先完成生成');
    const flags=checked(body.metrics,candidate);candidate.geometry=body.metrics;candidate.geometry_policy={size:1024,missing_max:2,overflow_max:2,scope:'pilot_screening'};
    const geometryFlags=['composite_difference','empty_strokes','fragmented_strokes','median_points_outside'];
    candidate.reasons=[...new Set([...candidate.reasons.filter(r=>!geometryFlags.includes(r)),...flags])];candidate.status=candidate.reasons.length?'needs_review':'machine_pass';write(files(char,'auto'),candidate);saveAutomatic(candidate);send(candidate);return;
   }
   if(url.pathname==='/api/review'){
    if(!['reviewed_pass','needs_review','skipped'].includes(body.decision))throw Error('审查状态无效');
    if(body.decision==='reviewed_pass'&&(!canApprove(candidate)||body.confirmed!==true))throw Error('须先通过检查并确认完整逐笔播放');
    if(body.decision!=='reviewed_pass'&&(typeof body.reason!=='string'||!body.reason.trim()))throw Error('请记录修复或跳过原因');
    const review={char,glyph_sha256:hash(JSON.stringify(candidate.glyph)),confirmed_warnings:body.decision==='reviewed_pass'?candidate.reasons:[],revision:candidate.revision,decision:body.decision,reason:String(body.reason||'').slice(0,2000),confirmed:body.confirmed===true,updated_at:new Date().toISOString()};
    write(files(char,'reviews'),review);
    if(body.decision==='reviewed_pass'){const destination=path.join(dir,'reviewed',char+'.json');if(JSON.stringify(read(destination))!==JSON.stringify(candidate.glyph))write(destination,candidate.glyph);}
    send(review);return;
   }
  }
  const staticFiles={'/':['app-old/production.html','text/html'],'/production.js':['app-old/production.js','text/javascript'],'/geometry.js':['scripts/technical-validation/geometry.js','text/javascript'],'/review-policy.mjs':['app-old/review-policy.mjs','text/javascript']};
  if(req.method==='GET'&&staticFiles[url.pathname]){const [file,type]=staticFiles[url.pathname];try{const body=fs.readFileSync(path.join(root,file));res.writeHead(200,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'});res.end(body);}catch{send({error:'Not found'},404);}return;}
  send({error:'Not found'},404);
 }catch(e){send({error:e.message||'操作失败'},400);}
});
server.listen(port,'127.0.0.1',()=>console.log(`自动生成与审查：http://localhost:${port}`));
