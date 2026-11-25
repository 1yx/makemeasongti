// 按 PROMPT.md 汇总「需要人工操作」表与「待主 Agent 修复」清单：读取各片逐字回读记录（verify-*.json），
// 按根因分组（同一根因一行，列全受影响字），区分只操作代表字即可重跑迁移与每字都需复查。
//   node scripts/production/manual-table.mjs --verify scripts/production/verify-*-20261125.json [--out scripts/production/manual-actions-<date>.md]
//         [--script 已登记 SCRIPT-ISSUES 的字清单.json]
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
const args=process.argv.slice(2);
const option=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
for(let i=0;i<args.length;i++){const a=args[i];if(['--verify','--out','--script'].includes(a)){if(!args[i+1]||args[i+1].startsWith('--'))throw Error(a+' 需要一个值');i++;}else throw Error('未知参数 '+a);}
const out=path.resolve(root,option('--out',`scripts/production/manual-actions-${new Date().toISOString().slice(0,10).replace(/-/g,'')}.md`));
const verifyFiles=args.filter((a,i)=>args[i-1]==='--verify').map(f=>path.resolve(root,f));
const scriptLists=args.filter((a,i)=>args[i-1]==='--script').map(f=>path.resolve(root,f));
const scriptChars=new Set(scriptLists.flatMap(f=>JSON.parse(fs.readFileSync(f,'utf8')).chars??[]));
const rows=[];
for(const file of verifyFiles){const m=JSON.parse(fs.readFileSync(file,'utf8'));for(const r of m.rows)rows.push({...r,verify:file});}
const uniq=new Map(rows.map(r=>[r.char,r]));
const all=[...uniq.values()];
const SOFT=['uncertain_stroke_correspondence','stroke_playback_review'];
const link=char=>`http://localhost:5174/#/review?char=${encodeURIComponent(char)}&page=1`;
const HARD_NAMES={stroke_count_mismatch:'笔数不符',medians_incomplete:'中线不全',extraction_error:'提取错误',composite_difference:'合成差异',empty_strokes:'空笔',fragmented_strokes:'碎片',median_points_outside:'中线越界',crossing_misassigned:'交叉错切',shoulder_sharp_fold:'撇竖接缝尖折',shoulder_insufficient:'撇竖接缝证据不足'};
const describe=r=>{
 const parts=[];
 if(r.after.count&&r.after.strokes!==r.after.count)parts.push(`笔数 ${r.after.strokes}/${r.after.count}`);
 if(r.after.geometry)parts.push(`缺失/溢出 ${r.after.geometry.join('/')}`);
 for(const b of r.after.blocking)parts.push(HARD_NAMES[b]||b);
 if(r.after.crossing)parts.push(`第 ${r.after.crossing.horizontal} 笔横×第 ${r.after.crossing.vertical} 笔竖`);
 for(const c of r.after.stroke_checks)parts.push(`第 ${c.stroke} 笔${c.rule}（${c.detail}）`);
 const soft=r.after.soft.filter(s=>s!=='stroke_playback_review'||!r.after.stroke_checks.length);
 if(soft.length)parts.push(soft.map(s=>s==='uncertain_stroke_correspondence'?'对应不确定':'播放复核').join('、'));
 return parts.join('；')||'—';
};
const manual=[],script=[],accepted=[],unprocessed=[];
for(const r of all){
 if(r.category==='accepted'){accepted.push(r);continue;}
 if(scriptChars.has(r.char)){script.push(r);continue;}
 if(r.category==='playback_review')manual.push(r);
 else if(r.category==='hard_failure')script.push(r);
 else unprocessed.push(r);
}
// 人工项按根因分组：形状规则命中（规则×部件）、仅对应不确定、仅播放复核、人工草稿。
const groups=new Map();
const groupKey=r=>{
 if(r.after.draft&&!r.after.component_templates.length&&r.after.method==='saved_bridges'&&r.after.stroke_count_mismatch)return 'human-draft';
 // 形状规则按「规则×左部件」合并；右部件在逐字记录里可查。
 if(r.after.stroke_checks.length){const c=r.after.stroke_checks[0];return `rule:${c.rule}:${r.components[0]??''}`;}
 if(r.after.soft.includes('uncertain_stroke_correspondence')&&r.after.soft.includes('stroke_playback_review'))return 'unc+play';
 if(r.after.soft.includes('uncertain_stroke_correspondence'))return 'unc';
 return 'play';
};
const groupTitle=key=>{
 if(key==='human-draft')return ['人工草稿未完成（区域数≠笔数）','按草稿继续手修并保存、播放确认','保存后 `check-generated 字 --bridges` 应与产物一致'];
 if(key==='unc+play')return ['仅对应不确定＋播放复核（几何达标）','完整播放核对笔顺与方向后点击验收（或 n 退回）','验收记录写入 reviewed_pass；无需重跑迁移'];
 if(key==='unc')return ['仅对应不确定（几何达标）','完整播放核对后点击验收','同上'];
 if(key==='play')return ['仅播放复核（几何达标）','完整播放核对后点击验收','同上'];
 const [,rule,left]=key.split(':');
 return [`形状规则「${rule}」· 左部「${left}」`,`播放复核所列笔号，必要时在修桥区改桥后保存`,`验收或退回记录写入；若改桥，运行 node scripts/production/check-generated.mjs 字 --bridges`];
};
for(const r of manual){const k=groupKey(r);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}
const L=[];
L.push('# 需要人工操作（批末汇总）');
L.push('');
L.push(`来源：${verifyFiles.map(f=>path.relative(root,f)).join('、')}。人工项 ${manual.length} 字，待主 Agent 修复 ${script.length} 字，已验收 ${accepted.length} 字${unprocessed.length?`，未归档 ${unprocessed.length} 字（${unprocessed.map(r=>r.char).join('')}）`:''}。`);
L.push('');
L.push('| 代表字与审查页链接 | 全部关联字、部件与位置 | 候选版本、具体笔号和现象 | 已尝试的修复及实测结果 | 请我执行的动作 | 完成后如何复验 |');
L.push('|---|---|---|---|---|---|');
for(const [key,members] of [...groups.entries()].sort((a,b)=>b[1].length-a[1].length)){
 const rep=members[0],[title,action,verify]=groupTitle(key);
 const chars=members.map(r=>r.char).join('');
 const strokes=members.flatMap(r=>r.after.suspect_strokes.map(s=>`${r.char}${s}`)).join('、')||'—';
 const tried=members.some(r=>r.verify.includes('postdrive')||r.smooth)?'驱动深度重试':'驱动深度重试；抹平无改善或未适用';
 const needsEvery=rep.after.stroke_checks.length||key==='human-draft';
 L.push(`| ${rep.char} ${link(rep.char)} | ${title}：${chars}（${members.length} 字） | ${rep.after.revision??''} 候选；可疑笔 ${strokes}；${describe(rep)} | ${tried} | ${needsEvery?`每字都需复查：${action}`:`只操作代表字 ${rep.char} 即可：${action}`} | ${verify} |`);
}
L.push('');
L.push('## 待主 Agent 修复（按根因，含笔号）');
L.push('');
const scriptGroups=new Map();
for(const r of script){const k=(r.after.blocking[0]||r.category)+':'+(r.components[0]??'');if(!scriptGroups.has(k))scriptGroups.set(k,[]);scriptGroups.get(k).push(r);}
for(const [k,members] of [...scriptGroups.entries()].sort((a,b)=>b[1].length-a[1].length)){
 L.push(`- **${k}**（${members.length} 字）：${members.map(r=>`${r.char}［${describe(r)}］`).join('、')}`);
}
fs.writeFileSync(out,L.join('\n'));
console.log(`人工项 ${manual.length} 字（${groups.size} 组），待修脚本 ${script.length} 字（${scriptGroups.size} 组），已验收 ${accepted.length}；写出 ${path.relative(root,out)}`);
