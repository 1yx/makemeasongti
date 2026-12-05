// 状态索引工具：从原始 JSON 文件重建 data/auto-status.json（schema 2），
// 或校验现有索引与文件是否一致。索引是 /api/catalog 的派生视图，
// 事实源仍是 data/auto／reviews／reviewed 文件。
//   重建：node scripts/production/status.mjs
//   校验：node scripts/production/status.mjs --check
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {canApprove} from '../../app/lib/review-policy.mjs';
import {aiPrescreenVerdict} from '../../app/lib/ai-prescreen.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = path.join(root, 'data');
const ctx = createContext(root, dir);
const {catalog, files, algorithmHash, catalogHash} = ctx;
const read = file => ctx.read(path.join(root, file));
const {stored, summary, confirmedLeftRen} = createCandidates(ctx, {canApprove});
const leftRenVersion = confirmedLeftRen()?.sha256 ?? null;
function rowFor(char){
 const s=summary(char),c=stored(char);
 return {s:s.status,r:c?.reasons||[],v:s.review,a:s.accepted,c:s.confirmed,ok:canApprove(c),
  n:c?.glyph?.strokes?.length??null,e:c?.expected_count??null,
  m:c?.geometry?[c.geometry.missing_px,c.geometry.overflow_px]:null,meth:c?.method||null,ai:aiPrescreenVerdict(c,read(path.join('data/reviews',char.codePointAt(0).toString(16)+'.json'))),prior:c?.prior?.verdict??null};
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
 fs.writeFileSync(indexPath,JSON.stringify({schema:2,algorithm_hash:algorithmHash,catalog_hash:catalogHash,left_ren_template:leftRenVersion,generated_at:new Date().toISOString(),counts,failure_reasons:totals,rows}));
 console.log(JSON.stringify({written:'data/auto-status.json',chars:Object.keys(rows).length,...counts}));
}
