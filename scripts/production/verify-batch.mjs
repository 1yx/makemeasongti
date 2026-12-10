// 批次逐字回读：对分配字表从 /api/character 回读当前候选与验收状态，与批前冻结状态对照，按 PROMPT.md 四类归档。
//   node scripts/production/verify-batch.mjs --chars 字表.txt [--before scripts/production/left-right-frozen-20261125.json]
//        [--rejudge scripts/production/rejudge-20261125.jsonl] [--out scripts/production/verify-<name>.json] [--port 4410]
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {canApprove} from '../../app/lib/review-policy.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const args=process.argv.slice(2);
const option=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
for(let i=0;i<args.length;i++){const a=args[i];if(['--chars','--before','--rejudge','--out','--port'].includes(a)){if(!args[i+1]||args[i+1].startsWith('--'))throw Error(a+' 需要一个值');i++;}else throw Error('未知参数 '+a);}
const charsPath=path.resolve(root,option('--chars'));
const chars=[...new Set(fs.readFileSync(charsPath,'utf8').split(/\s+/).filter(Boolean))];
const port=Number(option('--port',4410));
const out=path.resolve(root,option('--out',`scripts/production/verify-${path.basename(charsPath).replace(/\.\w+$/,'')}.json`));
const ctx=createContext(root,path.join(root,'data'));
const {catalog,read,files}=ctx;
const candidates=createCandidates(ctx,{canApprove});
const beforeFile=JSON.parse(fs.readFileSync(path.resolve(root,option('--before','scripts/production/left-right-frozen-20261125.json')),'utf8'));
const before=new Map((beforeFile.rows||[]).map(r=>[r.char,r]));
const rejudged=new Map();
const rj=option('--rejudge','scripts/production/rejudge-20261125.jsonl');
if(fs.existsSync(path.resolve(root,rj)))for(const line of fs.readFileSync(path.resolve(root,rj),'utf8').split('\n')){if(!line.trim())continue;const r=JSON.parse(line);rejudged.set(r.char,r);}
const HARD=['stroke_count_mismatch','medians_incomplete','extraction_error','composite_difference','empty_strokes','fragmented_strokes','median_points_outside','crossing_misassigned','shoulder_sharp_fold','shoulder_insufficient'];
const SOFT=['uncertain_stroke_correspondence','stroke_playback_review'];
const rows=[];
for(const char of chars){
 const code=char.codePointAt(0).toString(16);
 // 驱动并行时服务端繁忙，连接可能被重置；短暂退避后重试。
 let data;
 for(let attempt=0;;attempt++){
  try{const response=await fetch(`http://127.0.0.1:${port}/api/character?char=${encodeURIComponent(char)}`);if(!response.ok)throw Error('HTTP '+response.status);data=await response.json();break;}
  catch(error){if(attempt>=4)throw error;await new Promise(r=>setTimeout(r,1000*(attempt+1)));}
 }
 const c=data.candidate,review=data.review,ar=c?.automatic_review;
 const b=before.get(char),rej=rejudged.get(char);
 const reasons=c?.reasons??[];
 const hard=reasons.filter(r=>HARD.includes(r)),soft=reasons.filter(r=>SOFT.includes(r));
 let category;
 if(data.accepted)category='accepted';
 else if(c?.status==='machine_pass'&&reasons.length===0)category='technical_pass';
 else if(hard.length)category='hard_failure';
 else if(soft.length)category='playback_review';
 else category=c?.status==='failed'?'generation_failed':'other';
 rows.push({char,code,tier:catalog.characters[char].tier,count:catalog.characters[char].count,components:catalog.models[char].glyph.operandList,
  before:{accepted:b?.accepted??null,review:b?.review??null,status:b?.status,rejudged:rej?.class??null,rejudgedSuspect:rej?.judgment?.suspect_strokes??[]},
  after:{status:data.status,review,accepted:!!data.accepted,confirmed:!!data.confirmed,reviewable:!!data.reviewable,reason:data.reason,reasons,hard,soft,
   strokes:c?.glyph?.strokes?.length,expected:c?.expected_count,geometry:c?.geometry?[c.geometry.missing_px,c.geometry.overflow_px]:null,
   method:c?.method,revision:c?.revision?.slice(0,12),criterion:ar?.criterion??null,verdict:ar?.verdict??null,suspect_strokes:ar?.suspect_strokes??[],stroke_checks:ar?.stroke_checks??[],blocking:ar?.blocking??[],crossing:ar?.crossing??null,missing_evidence:ar?.missing_evidence??[],bulges:(ar?.stroke_checks||[]).filter(c=>c.rule==='区域鼓包').length,
   component_templates:(c?.component_templates||[]).map(t=>`${t.char}→${t.component}@${t.slot}`),draft:fs.existsSync(path.join(root,'data/bridges',`wenjin-${code}.json`)),log:read(files(char,'auto'))?.log?.filter(l=>l.cls==='error').map(l=>l.message)??[]},
  category});
}
const summary={chars:rows.length,categories:{},rejudged_before:0,rejudged_now_pass:0,rejudged_still_flagged:0,new_accepted:0,suspect_by_rule:{},blocking_by_reason:{},elapsed_note:''};
for(const r of rows){
 summary.categories[r.category]=(summary.categories[r.category]||0)+1;
 if(r.before.rejudged){summary.rejudged_before++;if(r.category==='accepted')summary.rejudged_now_pass++;else summary.rejudged_still_flagged++;}
 if(r.category==='accepted'&&!r.before.accepted)summary.new_accepted++;
 for(const h of r.after.stroke_checks)summary.suspect_by_rule[h.rule]=(summary.suspect_by_rule[h.rule]||0)+1;
 for(const x of r.after.blocking)summary.blocking_by_reason[x]=(summary.blocking_by_reason[x]||0)+1;
}
fs.writeFileSync(out,JSON.stringify({schema:1,generated_at:new Date().toISOString(),chars:charsPath,summary,rows},null,1));
console.log(`回读 ${rows.length} 字：${JSON.stringify(summary.categories)}；复判改写字 ${summary.rejudged_before}（本批通过 ${summary.rejudged_now_pass}，仍待复核 ${summary.rejudged_still_flagged}）；新增验收 ${summary.new_accepted}`);
console.log(`形状规则命中 ${JSON.stringify(summary.suspect_by_rule)}；阻断 ${JSON.stringify(summary.blocking_by_reason)}`);
console.log(`已写出 ${path.relative(root,out)}`);
