// 只读扫描 GSC 全部左右结构字中的单人旁撇竖接缝实例：按生产默认来源无草稿重新生成，逐处比对旧桥（落盘候选的共边）
// 与新桥（新生成的共边），分类为 实际纠正／原本正确／无法唯一选桥／轮廓未识别，并给出仍需人工辨认的字和笔号。
//   node scripts/production/scan-ren-shoulder.mjs [--out scripts/production/ren-shoulder-scan-<date>.json] [--chars 字串]
// 运行前后比对人工数据（reviews、reviewed、bridges）哈希；只写报告文件。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {canApprove} from '../../app/lib/review-policy.mjs';
import {generate} from '../../app/lib/production-core.mjs';
import {endpointsFor} from '../../app/lib/bridge-core.mjs';
import {skeleton} from '../../app/lib/bridges/skeleton.mjs';
import {birdShoulders} from '../../app/lib/bridges/short-tailed-bird.mjs';
import {shoulderInstances,shoulderChecks,currentSeam} from '../../app/lib/bridges/ren-shoulder-apply.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const args=process.argv.slice(2);
const option=(n,f)=>{const i=args.indexOf(n);return i<0?f:args[i+1];};
const out=path.resolve(root,option('--out',`scripts/production/ren-shoulder-scan-${new Date().toISOString().slice(0,10).replace(/-/g,'')}.json`));
const only=args.find((a,i)=>args[i-1]==='--chars');
if(!out.startsWith(path.join(root,'scripts','production')+path.sep))throw Error('输出位置须在 scripts/production 内');
const ctx=createContext(root,path.join(root,'data'));
const {catalog,read,files,hash}=ctx;
const candidates=createCandidates(ctx,{canApprove});
const humanDirs=['data/reviews','data/reviewed','data/bridges'];
const snapshot=()=>{const m={};for(const d of humanDirs){const base=path.join(root,d);m[d]={};for(const f of fs.readdirSync(base).sort())if(fs.statSync(path.join(base,f)).isFile())m[d][f]=hash(fs.readFileSync(path.join(base,f)));}return m;};
const before=snapshot();
const key=b=>b.map(p=>JSON.stringify(p)).sort().join('|');
const scope=only?[...new Set(only)]:Object.keys(catalog.characters).filter(ch=>catalog.characters[ch].tier&&catalog.models[ch]?.glyph?.operator==='⿰');
const rows=[];let scanned=0;
for(const char of scope){
 let atoms,instances,input;
 try{
  atoms=skeleton(char,catalog.models);input=await candidates.inputFor(char);
  const {bridges:native}=endpointsFor(input);
  instances=shoulderInstances(atoms,char,birdShoulders(input,atoms,native));
 }catch{continue;}
 scanned++;
 if(!instances.length)continue;
 const entry=candidates.entry(char),stored=candidates.stored(char),accepted=candidates.accepted(stored);
 const oldChecks=stored?shoulderChecks({raw:stored.raw,order:stored.order,medians:stored.medians},stored.bridges,instances):[];
 const oldSeams=stored?instances.map(({slot})=>currentSeam(stored.bridges,stored.raw[stored.order[slot]],stored.raw[stored.order[slot+1]])):instances.map(()=>null);
 const generated=generate(input,entry,catalog.models,null,candidates.confirmedBi(),candidates.referenceFor(char),[candidates.previousComponentFor(char,stored?.component_template)??candidates.leftRenFor(char),...candidates.automaticComponentsFor(char)].filter(Boolean));
 const newChecks=generated.shoulder_checks??[];
 const newSeams=instances.map(({slot})=>currentSeam(generated.bridges,generated.raw[generated.order[slot]],generated.raw[generated.order[slot+1]]));
 const reviews=generated.shoulder_reviews??[];
 const perInstance=instances.map(({kind,slot},i)=>{
  const old=oldChecks[i]?.status??'no_candidate',next=newChecks[i]?.status??'missing';
  const sameSeam=oldSeams[i]&&newSeams[i]&&key(oldSeams[i])===key(newSeams[i]);
  let cls;
  if(next==='insufficient'||next==='not_applicable'||old==='insufficient')cls='轮廓未识别';
  else if(next==='ambiguous')cls='无法唯一选桥';
  else if(!sameSeam&&(old==='sharp_fold'||old==='ambiguous'))cls='实际纠正';
  else if(sameSeam&&old==='ok'&&next==='ok')cls='原本正确';
  else if(next==='sharp_fold')cls='仍尖折';
  else if(!stored)cls='无旧候选';
  else cls='其他';
  return {kind,slot,strokes:[slot+1,slot+2],old,next,old_seam:oldSeams[i],new_seam:newSeams[i],cls,old_angles:oldChecks[i]?.angles??null,new_angles:newChecks[i]?.angles??null,adopted:reviews.find(r=>r.slot===slot)?.adopted??false,candidates:reviews.find(r=>r.slot===slot)?.candidates?.length??0};
 });
 rows.push({char,tier:catalog.characters[char].tier,accepted:accepted?{decision:accepted.decision,confirmed:accepted.confirmed}:null,draft:fs.existsSync(path.join(root,'data/bridges',`wenjin-${char.codePointAt(0).toString(16)}.json`)),old_strokes:stored?.glyph?.strokes?.length??null,new_strokes:generated.glyph.strokes.length,expected:entry.count,reasons:generated.reasons,instances:perInstance});
 if(rows.length%10===0)process.stderr.write(`scanned ${scanned} chars, ${rows.length} with instances\n`);
}
const tally={};const human=[];
for(const r of rows)for(const inst of r.instances){tally[inst.cls]=(tally[inst.cls]||0)+1;
 if(['无法唯一选桥','仍尖折','轮廓未识别','其他'].includes(inst.cls))human.push({char:r.char,kind:inst.kind,strokes:inst.strokes,cls:inst.cls,next:inst.next,angles:inst.new_angles});}
const after=snapshot();
const unchanged=humanDirs.every(d=>JSON.stringify(before[d])===JSON.stringify(after[d]));
const report={schema:1,generated_at:new Date().toISOString(),scope:scope.length,scanned,chars_with_instances:rows.length,instances:rows.reduce((n,r)=>n+r.instances.length,0),tally,human_data_unchanged:unchanged,needs_human:human,rows};
fs.writeFileSync(out,JSON.stringify(report,null,1));
console.log(`扫描 ${scanned} 个 GSC 左右结构字，含接缝实例 ${rows.length} 字 ${report.instances} 处：${JSON.stringify(tally)}；人工数据哈希${unchanged?'不变':'已变化'}；仍需人工辨认 ${human.length} 处`);
console.log(`已写出 ${path.relative(root,out)}`);
if(!unchanged)process.exitCode=1;
