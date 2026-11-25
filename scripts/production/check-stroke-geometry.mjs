// 逐笔几何复核的标定报告：在冻结的修前／修后样本、27 个已确认版本、32 个退回版本和未参与标定的
// automatic_pass 产物上运行 strokeGeometryReview，分别报告误放与误拦。只读。
//   node scripts/production/check-stroke-geometry.mjs [--out scripts/production/stroke-geometry-<date>.json]
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {skeleton} from '../../app/lib/bridges/skeleton.mjs';
import {strokeGeometryReview,repeatedOperandAtoms} from '../../app/lib/bridges/stroke-geometry.mjs';
import {misplacedCrossing} from '../../app/lib/bridges/crossing-ownership.mjs';
import {strokeReview} from '../../app/lib/bridges/stroke-review.mjs';
import {bounds,fit} from '../../app/lib/bridges/shared.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const args=process.argv.slice(2);
const out=args.includes('--out')?path.resolve(root,args[args.indexOf('--out')+1]):null;
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
const catalog=read('data/catalog.json');
const frozen=read('scripts/production/miscut-samples-20261124.json');
const lrFrozen=read('scripts/production/left-right-frozen-20261124.json');
const git=spec=>JSON.parse(execFileSync('git',['show',spec],{cwd:root,encoding:'utf8',maxBuffer:1<<28}));
const CONFIRMED='所斜斟斯新棘歧氓瓴瓻甑甗甥疏皕胡虤融谿豨赧赫靛韧韫韬鸵';
const REJECTED='懿朔毓毫牍瓶甄畅疆疑皱皲繇罅耀舐舔舛艳虓衄豌豫赣赪辉辟釉飘飙鼽鼾';
const INDEPENDENT=150;

// 现有门禁的纯计算部分：形状偏离与交叉归属。覆盖面积需要浏览器，这里不重复，只看笔号。
const existingGate=(char,glyph)=>{
 const atoms=skeleton(char,catalog.models),box=bounds(atoms.flatMap(a=>a.points));
 const guide=atoms.map(a=>fit(a.points,box,[0,900,1024,-124]));
 const refFile=path.join(root,'vendor/makemeahanzi-medians',char+'.json');
 const reference=fs.existsSync(refFile)?JSON.parse(fs.readFileSync(refFile,'utf8')).medians:null;
 const signal=strokeReview(glyph,catalog.characters[char].sequence,reference,guide,0);
 return {suspect:signal?.suspect_strokes??[],crossing:!!misplacedCrossing(glyph,catalog.characters[char].sequence)};
};
const run=(char,glyph)=>strokeGeometryReview(glyph,catalog.characters[char].sequence,{atoms:skeleton(char,catalog.models)}).hits;
const strokes=hits=>hits.map(h=>h.stroke);

const report={schema:1,generated_at:new Date().toISOString(),groups:{}};
const group=(name,rows)=>{report.groups[name]={total:rows.length,flagged:rows.filter(r=>r.hits.length).length,unflagged:rows.filter(r=>!r.hits.length).map(r=>r.char),rows};return report.groups[name];};

// 1. 冻结修前（可复现）：新规则命中人工指出笔号的比例，以及与现有门禁合并后的覆盖。
const beforeRows=[];
for(const type of frozen.types)for(const s of type.samples){
 if(!s.before_glyph)continue;
 const hits=run(s.char,s.before_glyph),existing=existingGate(s.char,s.before_glyph);
 beforeRows.push({char:s.char,human:s.human_suspect,hits,existing,hitHuman:strokes(hits).some(n=>s.human_suspect.includes(n)),
  covered:hits.length>0||existing.suspect.length>0||existing.crossing});
}
const g1=group('frozen_before',beforeRows);
g1.hitHuman=beforeRows.filter(r=>r.hitHuman).length;g1.coveredWithExisting=beforeRows.filter(r=>r.covered).length;
g1.onlyNew=beforeRows.filter(r=>r.hits.length&&!(r.existing.suspect.length||r.existing.crossing)).map(r=>r.char);
// 2. 冻结修后：人工修正版上的命中即误拦候选。
group('frozen_after',frozen.types.flatMap(t=>t.samples).map(s=>({char:s.char,hits:run(s.char,read('data/reviewed/'+s.char+'.json'))})));
// 3. 27 个已确认版本：任何命中均为误拦。
group('confirmed_27',[...CONFIRMED].map(char=>({char,hits:run(char,git(`d48c31b9:data/reviewed/${char}.json`))})));
// 4. 32 个退回版本：未命中即新规则单独的误放；与现有门禁合并后应全部覆盖。
const rejectedRows=[...REJECTED].map(char=>{const glyph=git(`d48c31b9:data/reviewed/${char}.json`),hits=run(char,glyph),existing=existingGate(char,glyph);return {char,hits,existing,covered:hits.length>0||existing.suspect.length>0||existing.crossing};});
const g4=group('rejected_32',rejectedRows);g4.coveredWithExisting=rejectedRows.filter(r=>r.covered).length;
// 5. 独立样本：不在任何标定集中的 automatic_pass 左右结构产物，命中的是旧门禁放过的候选。
const used=new Set([...CONFIRMED,...REJECTED,...frozen.types.flatMap(t=>t.samples.map(s=>s.char))]);
const auto=lrFrozen.rows.filter(r=>r.accepted==='automatic_pass'&&!used.has(r.char)).map(r=>r.char);
const step=Math.ceil(auto.length/INDEPENDENT),picked=[];
for(let i=0;i<auto.length&&picked.length<INDEPENDENT;i+=step)picked.push(auto[i]);
const g5=group('independent_automatic_pass',picked.map(char=>({char,hits:run(char,read('data/reviewed/'+char+'.json'))})));
g5.population=auto.length;
// 6. 重复部件：15 个左右操作数相同的 GSC 字，当前产物上的命中。
const repeated='从双羽林朋弱棘赫兢屾孖甡喆皕虤';
const repeatRows=[...repeated].flatMap(char=>{
 const file='data/reviewed/'+char+'.json';
 if(!fs.existsSync(path.join(root,file)))return [{char,hits:[],noProduct:true}];
 const atoms=skeleton(char,catalog.models);
 return [{char,hits:run(char,read(file)).filter(h=>h.rule==='重复部件形状不一致'),shapeHits:run(char,read(file)).filter(h=>h.rule!=='重复部件形状不一致'),paired:repeatedOperandAtoms(atoms)?.[0].length??0}];
});
const g6=group('repeated_operands',repeatRows);g6.errorSamplesAvailable=0;
g6.shapeHits=repeatRows.flatMap(r=>r.shapeHits||[]).map(h=>h.stroke+':'+h.rule+'('+h.detail+')');

const line=(name,g)=>`${name.padEnd(28)} ${String(g.flagged).padStart(3)}/${g.total}${g.unflagged.length?`  未命中 ${g.unflagged.join('')}`:''}`;
console.log(line('冻结修前（可复现）',g1)+`  命中人工笔号 ${g1.hitHuman}/${g1.total}，与现有门禁合并覆盖 ${g1.coveredWithExisting}/${g1.total}，仅新规则命中 ${g1.onlyNew.join('')||'无'}`);
console.log(line('冻结修后',report.groups.frozen_after));
console.log(line('27 个已确认版本',report.groups.confirmed_27));
console.log(line('32 个退回版本',g4)+`  与现有门禁合并覆盖 ${g4.coveredWithExisting}/${g4.total}`);
console.log(line(`独立样本（总体 ${g5.population}）`,g5));
console.log(line('重复部件 15 字（仅重复规则）',g6)+`  形状规则另报 ${g6.shapeHits.join(' ')||'无'}；无冻结错例，检出能力未验证`);
console.log('说明：现有门禁在此只重放形状偏离与交叉归属，覆盖面积门禁需要浏览器，未在此重复；合并覆盖数因此低于生产门禁。');
if(out){
 for(const g of Object.values(report.groups))for(const r of g.rows){r.hits=r.hits.map(h=>`${h.stroke}:${h.rule}(${h.detail})`);if(r.existing)r.existing={suspect:r.existing.suspect,crossing:r.existing.crossing};}
 fs.writeFileSync(out,JSON.stringify(report,null,1));
 console.log(`已写出 ${path.relative(root,out)}`);
}
