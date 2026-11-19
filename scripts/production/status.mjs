// 状态索引工具：从原始 JSON 文件重建 data/auto-status.json（schema 2），
// 或校验现有索引与文件是否一致。索引是 /api/catalog 的派生视图，
// 事实源仍是 data/auto／reviews／reviewed 文件。
//   重建：node scripts/production/status.mjs
//   校验：node scripts/production/status.mjs --check
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
const catalog=read('data/catalog.json');
const dir=path.join(root,'data');
const files=(char,folder)=>path.join(dir,folder,char.codePointAt(0).toString(16)+'.json');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const bridgeModules=fs.readdirSync(path.join(root,'app/lib/bridges')).filter(f=>f.endsWith('.mjs')).sort().map(f=>path.join(root,'app/lib/bridges',f));
const algorithmHash=hash([path.join(root,'app/lib/production-core.mjs'),path.join(root,'app/lib/review-policy.mjs'),path.join(root,'app/lib/bridge-core.mjs'),...bridgeModules,path.join(root,'scripts/technical-validation/geometry.js'),path.join(root,'scripts/production/prepare.mjs'),path.join(root,'app/lib/repertoire.mjs'),path.join(root,'app/lib/font-extract.mjs'),path.join(root,'scripts/upstream-vector-validation/tool.mjs'),path.join(root,'scripts/radical-transfer-validation/run.mjs')].map(p=>fs.readFileSync(p)).join('\n'));
const catalogHash=hash(fs.readFileSync(path.join(root,'data/catalog.json')));
const {canApprove}=await import('../../app/lib/review-policy.mjs');

function referenceFor(char){
 const file=path.join(root,'vendor/makemeahanzi-medians',char+'.json');
 if(!fs.existsSync(file))return null;
 return {...JSON.parse(fs.readFileSync(file,'utf8')),sha256:hash(fs.readFileSync(file))};
}
function stored(char){
 const c=read(files(char,'auto').slice(root.length+1));
 if(!c)return null;
 const review=fs.existsSync(files(char,'reviews'))?read(files(char,'reviews').slice(root.length+1)):null;
 const glyphFile=path.join(dir,'reviewed',char+'.json');
 const glyph=fs.existsSync(glyphFile)?read(path.relative(root,glyphFile)):null;
 const acceptedRow=review&&review.glyph_sha256===hash(JSON.stringify(c.glyph))&&['reviewed_pass','automatic_pass'].includes(review.decision)&&glyph&&JSON.stringify(glyph)===JSON.stringify(c.glyph);
 if(!acceptedRow&&(c.source?.catalog_hash!==catalogHash||c.source?.algorithm_hash!==algorithmHash
  ||c.font_file&&c.font_sha256!==hash(fs.readFileSync(path.join(root,'vendor/wenjin/ttf',c.font_file)))
  ||c.reference?.sha256&&c.reference.sha256!==referenceFor(char)?.sha256)){c.status='stale';c.reasons=[...new Set([...(c.reasons||[]),'candidate_outdated'])];}
 return c;
}
function summary(char){
 const c=stored(char);
 const review=fs.existsSync(files(char,'reviews'))?read(files(char,'reviews').slice(root.length+1)):null;
 const glyphFile=path.join(dir,'reviewed',char+'.json');
 const glyph=fs.existsSync(glyphFile)?read(path.relative(root,glyphFile)):null;
 const approval=review&&['reviewed_pass','automatic_pass'].includes(review.decision)&&c&&review.glyph_sha256===hash(JSON.stringify(c.glyph))&&glyph&&JSON.stringify(glyph)===JSON.stringify(c.glyph)?review:null;
 const saved=approval||(review&&c&&c.status!=='stale'&&review.revision===c.revision?review:null);
 return {status:c?.status||'not_generated',review:saved?.decision||'pending',accepted:!!approval,
  reviewable:!approval&&saved?.decision!=='needs_review'&&saved?.decision!=='skipped'&&canApprove(c)};
}
function rowFor(char){
 const s=summary(char),c=stored(char);
 return {s:s.status,r:c?.reasons||[],v:s.review,a:s.accepted,ok:canApprove(c),
  n:c?.glyph?.strokes?.length??null,e:c?.expected_count??null,
  m:c?.geometry?[c.geometry.missing_px,c.geometry.overflow_px]:null,meth:c?.method||null};
}
const rows={},totals={};
for(const [char,e] of Object.entries(catalog.characters)){
 const p=files(char,'auto');
 if(!fs.existsSync(p))continue;
 rows[char]=rowFor(char);
 for(const reason of rows[char].r)totals[reason]=(totals[reason]||0)+1;
 if(rows[char].meth)totals['method:'+rows[char].meth]=(totals['method:'+rows[char].meth]||0)+1;
}
const counts={statuses:{},reviews:{},accepted:0,by_tier:{}};
for(const [char,row] of Object.entries(rows)){
 counts.statuses[row.s]=(counts.statuses[row.s]||0)+1;
 counts.reviews[row.v]=(counts.reviews[row.v]||0)+1;
 if(row.a)counts.accepted++;
 const tier=catalog.characters[char].tier||0;
 counts.by_tier[tier]=counts.by_tier[tier]||{total:0,accepted:0};
 counts.by_tier[tier].total++;if(row.a)counts.by_tier[tier].accepted++;
}
const indexPath=path.join(root,'data/auto-status.json');
if(process.argv.includes('--check')){
 const existing=read('data/auto-status.json');
 let mismatched=0;
 for(const [char,row] of Object.entries(rows))if(JSON.stringify(existing.rows?.[char])!==JSON.stringify(row))mismatched++;
 const extra=Object.keys(existing.rows||{}).filter(c=>!rows[c]).length;
 console.log(JSON.stringify({chars_in_files:Object.keys(rows).length,chars_in_index:Object.keys(existing.rows||{}).length,mismatched,extra,consistent:!mismatched&&!extra}));
 if(mismatched||extra)process.exitCode=1;
}else{
 fs.writeFileSync(indexPath,JSON.stringify({schema:2,algorithm_hash:algorithmHash,catalog_hash:catalogHash,generated_at:new Date().toISOString(),counts,failure_reasons:totals,rows}));
 console.log(JSON.stringify({written:'data/auto-status.json',chars:Object.keys(rows).length,...counts}));
}
