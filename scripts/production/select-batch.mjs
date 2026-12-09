// 从待审队列按故障分层选取一批字并冻结清单（首批 60 字，之后约 100 字一片）。
// 分层：A 几何或笔数、B 交叉归属、C 对应与播放皆有告警、D 仅对应、E 仅播放；复判改写的字优先，
// 同部件相关字与不同左右位置尽量分散。某组不足时把差额按其余组大小比例调配，并记录原因。
//   node scripts/production/select-batch.mjs --queue data/tmp/lr-remaining-after-rejudge.json --size 60
//        [--out scripts/production/batch-<name>.json] [--rejudge scripts/production/rejudge-20261125.jsonl] [--exclude 清单.json ...]
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {canApprove} from '../../app/lib/review-policy.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const args=process.argv.slice(2);
const option=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
for(let i=0;i<args.length;i++){const a=args[i];if(['--queue','--size','--out','--rejudge','--exclude'].includes(a)){if(!args[i+1]||args[i+1].startsWith('--'))throw Error(a+' 需要一个值');i++;}else throw Error('未知参数 '+a);}
const queuePath=path.resolve(root,option('--queue','data/tmp/lr-remaining-after-rejudge.json'));
const size=Number(option('--size',60));
const out=path.resolve(root,option('--out',`scripts/production/batch-${new Date().toISOString().slice(0,10).replace(/-/g,'')}-${size}.json`));
const rejudgePath=option('--rejudge','scripts/production/rejudge-20261125.jsonl');
const excludes=(()=>{const list=[];for(let i=0;i<args.length;i++)if(args[i]==='--exclude')list.push(...JSON.parse(fs.readFileSync(path.resolve(root,args[i+1]),"utf8")).chars??[]);return new Set(list);})();
if(!out.startsWith(path.join(root,'scripts','production')+path.sep))throw Error('输出位置须在 scripts/production 内');

const ctx=createContext(root,path.join(root,'data'));
const {catalog,read,files}=ctx;
const candidates=createCandidates(ctx,{canApprove});
const queue=JSON.parse(fs.readFileSync(queuePath,'utf8'));
const rejudged=new Map();
if(fs.existsSync(path.join(root,rejudgePath)))for(const line of fs.readFileSync(path.join(root,rejudgePath),'utf8').split('\n')){if(!line.trim())continue;const r=JSON.parse(line);rejudged.set(r.char,r);}
const GEOMETRY=['stroke_count_mismatch','extraction_error','composite_difference','fragmented_strokes','empty_strokes','median_points_outside'];
const stratum=(reasons,judgment)=>{
 const r=new Set(reasons);
 if(judgment?.blocking?.length||[...r].some(x=>GEOMETRY.includes(x)))return 'A';
 if(judgment?.crossing||r.has('crossing_misassigned'))return 'B';
 const correspondence=judgment?judgment.suspect_strokes.length>0:r.has('uncertain_stroke_correspondence');
 // 播放门禁的信号：按参考形状的可疑笔之外的复看原因——区域鼓包见证（中线解释不了自己那笔的区域）或通用软标记；并集覆盖面积不再参与（median-bridge-witness）
 const playback=judgment?(judgment.stroke_checks||[]).some(c=>c.rule==='区域鼓包')||(judgment.soft||[]).includes('stroke_playback_review')&&!correspondence:r.has('stroke_playback_review');
 if(correspondence&&playback)return 'C';
 if(correspondence)return 'D';
 return 'E';
};
const rows=[];
for(const char of [...new Set(queue)]){
 if(excludes.has(char))continue;
 const glyph=catalog.models[char]?.glyph,candidate=read(files(char,'auto')),rej=rejudged.get(char);
 const reasons=candidate?.reasons??[];
 const judgment=rej?.judgment??null;
 rows.push({char,code:char.codePointAt(0).toString(16),tier:catalog.characters[char].tier,count:catalog.characters[char].count,
  components:glyph?.operandList??[],stratum:stratum(reasons,judgment),rejudged:!!rej,review:rej?.class??null,
  reasons:judgment?judgment.reasons:reasons,suspect_strokes:judgment?.suspect_strokes??[],crossing:judgment?.crossing??null,
  status:candidate?.status??'not_generated',method:candidate?.method??null});
}
// 配额：A 12、B 8、C 20、D 12、E 8（60 字）；按 size 等比缩放。
const base={A:12,B:8,C:20,D:12,E:8},scale=size/60;
const quota=Object.fromEntries(Object.entries(base).map(([k,v])=>[k,Math.round(v*scale)]));
const available=Object.fromEntries(Object.keys(base).map(k=>[k,rows.filter(r=>r.stratum===k)]));
const notes=[];
// 不足的组按可用数封顶，差额按其余组配额比例调配。
for(let round=0;round<3;round++){
 const shortfall=Object.keys(base).reduce((n,k)=>n+Math.max(0,quota[k]-available[k].length),0);
 if(!shortfall)break;
 const donors=Object.keys(base).filter(k=>quota[k]<available[k].length);
 const total=donors.reduce((n,k)=>n+quota[k],0)||1;
 for(const k of Object.keys(base))if(quota[k]>available[k].length){notes.push(`${k} 只有 ${available[k].length} 字，配额 ${quota[k]} 封顶`);quota[k]=available[k].length;}
 for(const k of donors)quota[k]+=Math.round(shortfall*quota[k]/total);
}
// 组内选取：复判改写的字优先；其后按部件出现次数少的先选，左右位置交替。
const frequency=new Map();for(const r of rows)for(const c of r.components)frequency.set(c,(frequency.get(c)||0)+1);
const picked=[];
for(const k of Object.keys(base)){
 const pool=[...available[k]].sort((a,b)=>(Number(b.rejudged)-Number(a.rejudged))||((frequency.get(a.components[0])??9)-(frequency.get(b.components[0])??9))||a.char.codePointAt(0)-b.char.codePointAt(0));
 const chosen=[];
 for(const r of pool){if(chosen.length>=quota[k])break;chosen.push(r);}
 picked.push(...chosen);
}
// 去重并补足到 size：不足时从未选的行里按复判优先补。
const chosen=new Set(picked.map(r=>r.char));
for(const r of [...rows].sort((a,b)=>Number(b.rejudged)-Number(a.rejudged)))if(picked.length<size&&!chosen.has(r.char)){chosen.add(r.char);picked.push(r);}
const distribution={strata:{},rejudged:0,tier:{},slotComponents:{}};
for(const r of picked){distribution.strata[r.stratum]=(distribution.strata[r.stratum]||0)+1;if(r.rejudged)distribution.rejudged++;distribution.tier[r.tier]=(distribution.tier[r.tier]||0)+1;for(const c of r.components)distribution.slotComponents[c]=(distribution.slotComponents[c]||0)+1;}
const manifest={schema:1,created_at:new Date().toISOString(),queue:path.relative(root,queuePath),queue_size:queue.length,requested:size,
  quota,available:Object.fromEntries(Object.entries(available).map(([k,v])=>[k,v.length])),adjustments:notes,distribution,chars:picked.map(r=>r.char),rows:picked};
fs.mkdirSync(path.dirname(out),{recursive:true});
fs.writeFileSync(out,JSON.stringify(manifest,null,1));
console.log(`队列 ${queue.length} 字，可选 ${rows.length}，选 ${picked.length} 字 → ${path.relative(root,out)}`);
console.log(`分层 ${JSON.stringify(distribution.strata)}（配额 ${JSON.stringify(quota)}，可用 ${JSON.stringify(manifest.available)}）${notes.length?`；调配：${notes.join('，')}`:''}`);
console.log(`复判改写字 ${distribution.rejudged}，层级 ${JSON.stringify(distribution.tier)}，部件 ${Object.entries(distribution.slotComponents).filter(([,n])=>n>1).map(([c,n])=>c+'×'+n).join(' ')||'无重复'}`);
