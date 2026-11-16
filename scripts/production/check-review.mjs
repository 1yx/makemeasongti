// Read-only audit of one unfiltered review page. Run: node scripts/production/check-review.mjs [page=1]
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),page=Number(process.argv[2]||1);
if(!Number.isInteger(page)||page<1)throw Error('页码须为正整数');
const read=p=>fs.existsSync(p)?JSON.parse(fs.readFileSync(p,'utf8')):null;
const api=async route=>{const r=await fetch('http://localhost:4410'+route);if(!r.ok)throw Error(await r.text());return r.json();};
const catalog=await api('/api/catalog?offset='+((page-1)*20)),rows=[];
for(const {char} of catalog.rows){
 const data=await api('/api/character?char='+encodeURIComponent(char)),candidate=data.candidate;
 const review=read(path.join(root,'data/reviews',char.codePointAt(0).toString(16)+'.json')),glyph=read(path.join(root,'data/reviewed',char+'.json'));
 const problems=[];
 if(!review)problems.push('缺验收记录');
 else{if(!['reviewed_pass','automatic_pass'].includes(review.decision))problems.push('尚未验收通过');if(!data.accepted)problems.push('验收结果与当前候选内容不符');}
 if(!candidate||['stale','failed'].includes(candidate.status))problems.push('候选不存在、过期或失败');
 if(!glyph)problems.push('缺最终 JSON');
 else{
  if(Object.keys(glyph).sort().join(',')!=='char,medians,strokes')problems.push('最终字段不符');
  if(glyph.char!==char||glyph.strokes?.length!==data.entry.count||glyph.medians?.length!==data.entry.count)problems.push('字符或笔数不符');
  if(!candidate||['char','strokes','medians'].some(k=>JSON.stringify(glyph[k])!==JSON.stringify(candidate.glyph[k])))problems.push('最终 JSON 与候选不符');
 }
 rows.push({char,saved:problems.length===0,problems});
}
console.log(JSON.stringify({page,count:rows.length,saved:rows.filter(r=>r.saved).length,rows},null,2));
if(rows.some(r=>!r.saved))process.exitCode=1;
