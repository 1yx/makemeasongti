// 4.5: final validation over build/gsc_tier_{1,2,3}.txt.
// Checks: tier coverage vs vendor lists, uniqueness, exact three fields,
// stroke/median counts equal & match the TSV baseline, paths non-empty and
// finite, medians >=2 points. Exit code 1 on hard failures.
// Run: node scripts/build/validate.mjs
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const problems=[];
const tsv={};
{
 const text=fs.readFileSync(path.join(root,'vendor/tsv/汉字笔顺表_通用规范汉字8105.tsv'),'utf8');
 const lines=text.split(/\r?\n/);const head=lines.shift().split('\t');
 const charKey=head.indexOf('汉字'), codeKey=head.findIndex(h=>h.startsWith('笔顺码')), countKey=head.indexOf('笔画数');
 if([charKey,codeKey,countKey].includes(-1))throw Error('官方笔顺表缺少汉字、笔顺码或笔画数列');
 for(const line of lines){
  if(!line.trim())continue;
  const cells=line.split('\t'),ch=cells[charKey],code=cells[codeKey],count=cells[countKey];
  if(!ch||tsv[ch]||!code||!/^[1-5]+$/.test(code)||code.length!==Number(count))throw Error(`官方笔顺表行有误：${ch}`);
  tsv[ch]={code,count};
 }
 if(Object.keys(tsv).length!==8105)throw Error('官方笔顺表不是 8105 个不同的字');
}
const seen=new Set();let entries=0;
const missing={};
for(const tier of [1,2,3]){
 const file=path.join(root,'build',`gsc_tier_${tier}.txt`);
 if(!fs.existsSync(file)){problems.push(`tier${tier}: missing build file`);continue;}
 const list=fs.readFileSync(file,'utf8').split('\n').filter(Boolean);
 const target=fs.readFileSync(path.join(root,'vendor/gsc',`gsc_tier_${tier}.txt`),'utf8').split('\n').map(l=>l.trim().split(/\s+/).at(-1)).filter(Boolean);
 const chars=new Set();
 for(const line of list){
  entries++;
  let g;try{g=JSON.parse(line);}catch{problems.push(`tier${tier}: unparseable line`);continue;}
  if(Object.keys(g).sort().join()!=='char,medians,strokes')problems.push(`${g.char}: extra fields`);
  if(seen.has(g.char))problems.push(`${g.char}: duplicated across tiers`);
  seen.add(g.char);chars.add(g.char);
  const n=g.strokes?.length,m=g.medians?.length;
  if(!n||n!==m){problems.push(`${g.char}: strokes ${n} != medians ${m}`);continue;}
  const base=tsv[g.char];
  if(!base)problems.push(`${g.char}: absent from TSV`);
  else if(String(n)!==String(base.count))problems.push(`${g.char}: ${n} strokes vs TSV ${base.count}`);
  for(const s of g.strokes)if(typeof s!=='string'||!/^\s*M/.test(s))problems.push(`${g.char}: bad stroke path`);
  for(const m2 of g.medians){
   if(!Array.isArray(m2)||m2.length<2||m2.some(p=>!Array.isArray(p)||p.length!==2||p.some(v=>!Number.isFinite(v))))
    problems.push(`${g.char}: bad median`);
  }
 }
 for(const ch of target)if(!chars.has(ch))missing[tier]=(missing[tier]||0)+1;
}
const coverage=(8105-(missing[1]||0)-(missing[2]||0)-(missing[3]||0))/8105;
const report={generated_at:new Date().toISOString(),entries,unique:seen.size,
 missing_by_tier:missing,coverage_pct:+(coverage*100).toFixed(2),
 problems:problems.slice(0,50),problem_count:problems.length};
fs.writeFileSync(path.join(root,'build','validation.json'),JSON.stringify(report,null,1));
console.log(JSON.stringify(report,null,1));
if(problems.length)process.exitCode=1;
