// 全量覆盖报告：对冻结的 GSC 左右结构字表做最终集合差，按 PROMPT.md 四类归档每个字并核对遗漏与重复均为零。
//   node scripts/production/coverage-report.mjs --scope scripts/production/left-right-frozen-20261124.json
//        --verify scripts/production/verify-*-20261125.json ... [--manual 清单.json ...] [--script 清单.json ...]
//        [--out scripts/production/coverage-<date>.json]
// 清单 JSON 含 chars 数组；--verify 为 verify-batch / post-drive 的逐字记录。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {canApprove} from '../../app/lib/review-policy.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const args=process.argv.slice(2);
const option=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
const list=name=>{const out=[];for(let i=0;i<args.length;i++)if(args[i]===name)out.push(path.resolve(root,args[i+1]));return out;};
for(let i=0;i<args.length;i++){const a=args[i];if(['--scope','--out'].includes(a)){i++;continue;}if(!['--verify','--manual','--script'].includes(a))throw Error('未知参数 '+a);i++;}
const scopePath=path.resolve(root,option('--scope','scripts/production/left-right-frozen-20261124.json'));
const out=path.resolve(root,option('--out',`scripts/production/coverage-${new Date().toISOString().slice(0,10).replace(/-/g,'')}.json`));
const scope=JSON.parse(fs.readFileSync(scopePath,'utf8')).rows.map(r=>r.char);
const charsOf=file=>{const m=JSON.parse(fs.readFileSync(file,'utf8'));const chars=m.chars??(m.rows?m.rows.map(r=>r.char):null);if(!chars)throw Error(file+' 无 chars/rows');return chars;};
const manual=new Set(list('--manual').flatMap(charsOf)),script=new Set(list('--script').flatMap(charsOf));
const verified=new Map();
for(const file of list('--verify'))for(const r of JSON.parse(fs.readFileSync(file,'utf8')).rows)verified.set(r.char,{file:path.relative(root,file),...r});

const ctx=createContext(root,path.join(root,'data'));
const {catalog,read,files}=ctx;
const candidates=createCandidates(ctx,{canApprove});
const frozenBefore=new Map(JSON.parse(fs.readFileSync(scopePath,'utf8')).rows.map(r=>[r.char,r]));
const result={schema:1,generated_at:new Date().toISOString(),scope:scopePath,scope_size:scope.length,
  categories:{retained:{label:'沿用并核实已有验收（人工、自动分列）',chars:[],human:[],automatic:[]},
   technical:{label:'本批技术验证完成',chars:[]},manual:{label:'已定位且必须人工操作',chars:[]},script:{label:'待主 Agent 修复',chars:[]},unprocessed:{label:'未处理（不得出现在最终报告）',chars:[]}},
  review_decisions:{},duplicates:scope.length-new Set(scope).size,not_in_scope:[]};
for(const char of scope){
 const c=candidates.stored(char),s=candidates.summary(char),approval=candidates.accepted(c),code=char.codePointAt(0).toString(16);
 const v=verified.get(char);
 const review=read(files(char,'reviews'));
 result.review_decisions[s.review]=(result.review_decisions[s.review]||0)+1;
 if(approval){
  const cat=result.categories.retained;
  // 批前已验收的字记为沿用；本批内新验收（批前 accepted 为假）记为本批技术验证完成。
  if(frozenBefore.get(char)?.accepted){cat.chars.push(char);(approval.decision==='reviewed_pass'?cat.human:cat.automatic).push(char);}
  else result.categories.technical.chars.push(char);
  continue;
 }
 if(script.has(char)){result.categories.script.chars.push(char);continue;}
 const hard=(v?.after.hard??(c?.reasons||[]).filter(r=>!['uncertain_stroke_correspondence','stroke_playback_review','candidate_outdated'].includes(r)));
 if(!v)result.categories.unprocessed.chars.push({char,why:'无逐字回读记录'});
 else if(hard.length)result.categories.unprocessed.chars.push({char,why:'硬性原因未归入待修脚本或人工：'+hard.join(',')});
 else if(manual.has(char)||v.category==='playback_review')result.categories.manual.chars.push(char);
 else result.categories.unprocessed.chars.push({char,why:'回读分类 '+v.category+' 未归档'});
}
for(const c of [...manual,...script])if(!scope.includes(c))result.not_in_scope.push(c);
const n=k=>result.categories[k].chars.length;
const total=n('retained')+n('technical')+n('manual')+n('script');
result.totals={retained:n('retained'),retained_human:result.categories.retained.human.length,retained_automatic:result.categories.retained.automatic.length,technical:n('technical'),manual:n('manual'),script:n('script'),unprocessed:n('unprocessed'),classified_total:total,scope:scope.length,
  missing:scope.length-total-result.categories.unprocessed.chars.filter(x=>typeof x==='object').length};
fs.writeFileSync(out,JSON.stringify(result,null,1));
const t=result.totals;
console.log(`范围 ${t.scope}：沿用已验收 ${t.retained}（人工 ${t.retained_human}、自动 ${t.retained_automatic}）、本批技术验证完成 ${t.technical}、已定位须人工 ${t.manual}、待主 Agent 修复 ${t.script}；四类之和 ${t.classified_total}，未归档 ${t.unprocessed}，重复 ${result.duplicates}，清单外 ${result.not_in_scope.length}`);
console.log(`验收决定分布 ${JSON.stringify(result.review_decisions)}；报告 ${path.relative(root,out)}`);
if(t.unprocessed||result.duplicates||result.not_in_scope.length||t.classified_total!==t.scope)process.exitCode=1;
