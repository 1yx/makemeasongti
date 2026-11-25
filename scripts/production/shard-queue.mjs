// 把待审队列按同类故障排成约 100 字的分片，生成逐片字表与续跑位置，并验证分片并集与剩余队列完全相等。
//   node scripts/production/shard-queue.mjs --queue data/tmp/lr-remaining-after-rejudge.json --size 100
//        [--exclude 清单.json ...] [--out scripts/production/shards-<date>.json] [--dir data/tmp] [--tag 20261125]
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {canApprove} from '../../app/lib/review-policy.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const args=process.argv.slice(2);
const option=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
const valueNames=['--queue','--size','--out','--dir','--tag'];
for(let i=0;i<args.length;i++){const a=args[i];if(valueNames.includes(a)||a==='--exclude'){if(!args[i+1]||args[i+1].startsWith('--'))throw Error(a+' 需要一个值');i++;}else throw Error('未知参数 '+a);}
const queuePath=path.resolve(root,option('--queue','data/tmp/lr-remaining-after-rejudge.json'));
const size=Number(option('--size',100));
const tag=option('--tag',new Date().toISOString().slice(0,10).replace(/-/g,''));
const outDir=path.resolve(root,option('--dir','data/tmp'));
const out=path.resolve(root,option('--out',`scripts/production/shards-${tag}.json`));
const excluded=new Set();
for(let i=0;i<args.length;i++)if(args[i]==='--exclude'){const m=JSON.parse(fs.readFileSync(path.resolve(root,args[i+1]),'utf8'));for(const c of m.chars??[])excluded.add(c);if(!m.chars)throw Error('--exclude 清单须含 chars 数组');}
if(!out.startsWith(path.join(root,'scripts','production')+path.sep))throw Error('输出位置须在 scripts/production 内');

const ctx=createContext(root,path.join(root,'data'));
const {catalog,read,files}=ctx;
const candidates=createCandidates(ctx,{canApprove});
const queue=[...new Set(JSON.parse(fs.readFileSync(queuePath,'utf8')))];if(queue.length!==JSON.parse(fs.readFileSync(queuePath,'utf8')).length)throw Error('队列含重复码点');
// 复判改写字的分层以复判判定为准（其落盘候选仍是改写前的旧原因）。
const rejudged=new Map();
const rj=path.join(root,'scripts/production/rejudge-20261125.jsonl');
if(fs.existsSync(rj))for(const line of fs.readFileSync(rj,'utf8').split('\n')){if(!line.trim())continue;const r=JSON.parse(line);if(r.class==='review'||r.class==='insufficient')rejudged.set(r.char,r.judgment);}
const GEOMETRY=['stroke_count_mismatch','extraction_error','composite_difference','fragmented_strokes','empty_strokes','median_points_outside'];
const stratum=(reasons,judgment)=>{const r=new Set(reasons);if(judgment?.blocking?.length||[...r].some(x=>GEOMETRY.includes(x)))return 'A';if(judgment?.crossing||r.has('crossing_misassigned'))return 'B';const correspondence=judgment?judgment.suspect_strokes.length>0:r.has('uncertain_stroke_correspondence');const playback=judgment?(judgment.uncovered!=null&&judgment.limit!=null&&judgment.uncovered>judgment.limit):r.has('stroke_playback_review');if(correspondence&&playback)return 'C';if(correspondence)return 'D';return 'E';};
const rows=[];
for(const char of queue){
 if(excluded.has(char))continue;
 const glyph=catalog.models[char]?.glyph,candidate=read(files(char,'auto'));
 rows.push({char,code:char.codePointAt(0).toString(16),tier:catalog.characters[char].tier,components:glyph?.operandList??[],stratum:stratum(candidate?.reasons??[],rejudged.get(char)),rejudged:rejudged.has(char),status:candidate?.status??'not_generated'});
}
// 同类故障、同部件相邻：按分层、左部件、右部件、码点排序后切片。
rows.sort((a,b)=>a.stratum.localeCompare(b.stratum)||String(a.components[0]).localeCompare(String(b.components[0]))||String(a.components[1]).localeCompare(String(b.components[1]))||a.char.codePointAt(0)-b.char.codePointAt(0));
const count=Math.ceil(rows.length/size),per=Math.ceil(rows.length/count);
const shards=[];const seen=new Set();
for(let i=0;i<rows.length;i+=per){
 const chars=rows.slice(i,i+per).map(r=>r.char);
 for(const c of chars){if(seen.has(c))throw Error('分片重复 '+c);seen.add(c);}
 const strata={};for(const r of rows.slice(i,i+per))strata[r.stratum]=(strata[r.stratum]||0)+1;
 const file=path.join(outDir,`lr-shard-${String(shards.length+1).padStart(2,'0')}-${tag}.txt`);
 fs.writeFileSync(file,chars.join('\n')+'\n');
 shards.push({index:shards.length+1,file:path.relative(root,file),chars,strata,rejudged:rows.slice(i,i+per).filter(r=>r.rejudged).length,
  components:[...new Set(rows.slice(i,i+per).flatMap(r=>r.components))],resume:{processed:0,next:chars[0],log:`data/tmp/drive-shard-${String(shards.length+1).padStart(2,'0')}-${tag}.log`}});
}
const union=shards.flatMap(s=>s.chars);
const missing=queue.filter(c=>!excluded.has(c)&&!union.includes(c));
const extra=union.filter(c=>!queue.includes(c)||excluded.has(c));
const manifest={schema:1,created_at:new Date().toISOString(),queue:path.relative(root,queuePath),queue_size:queue.length,excluded:[...excluded],remaining:rows.length,size:per,shards:shards.length,
  strata:rows.reduce((m,r)=>{m[r.stratum]=(m[r.stratum]||0)+1;return m;},{}),rejudged:rows.filter(r=>r.rejudged).length,
  verification:{union:union.length,unique:new Set(union).size,missing,extra,equal:!missing.length&&!extra.length&&new Set(union).size===rows.length},shards};
fs.writeFileSync(out,JSON.stringify(manifest,null,1));
console.log(`队列 ${queue.length} − 已处理 ${excluded.size} = 剩余 ${rows.length}；分 ${shards.length} 片，每片 ≤${per} 字；分层 ${JSON.stringify(manifest.strata)}，复判改写字 ${manifest.rejudged}`);
console.log(`并集校验：${union.length} 字，唯一 ${new Set(union).size}，遗漏 ${missing.length}，多余 ${extra.length} → ${manifest.verification.equal?'相等':'不相等'}`);
console.log(`字表 ${outDir}/lr-shard-NN-${tag}.txt，清单 ${path.relative(root,out)}`);
if(!manifest.verification.equal)process.exitCode=1;
