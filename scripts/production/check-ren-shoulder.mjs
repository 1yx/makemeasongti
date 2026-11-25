// 单人旁撇竖接缝的影响评估（只读）：对样本清单里的字分别量人工验收产物的接缝判定（误拦），
// 以及按生产默认来源无草稿重新生成后的判定与采纳情况（纠正／仍尖折／歧义／不适用）。
//   node scripts/production/check-ren-shoulder.mjs [--samples scripts/production/ren-shoulder-samples-<date>.json]
//        [--limit N] [--out scripts/production/ren-shoulder-report-<date>.json] [--chars 字串]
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
import {shoulderAngles,shoulderVerdict} from '../../app/lib/bridges/ren-shoulder.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const args=process.argv.slice(2);
const option=(n,f)=>{const i=args.indexOf(n);return i<0?f:args[i+1];};
const samplesPath=path.resolve(root,option('--samples','scripts/production/ren-shoulder-samples-20261125.json'));
const out=path.resolve(root,option('--out',`scripts/production/ren-shoulder-report-${new Date().toISOString().slice(0,10).replace(/-/g,'')}.json`));
const limit=Number(option('--limit',0));
const only=args.find((a,i)=>args[i-1]==='--chars');
if(!out.startsWith(path.join(root,'scripts','production')+path.sep))throw Error('输出位置须在 scripts/production 内');
const ctx=createContext(root,path.join(root,'data'));
const {catalog,read,files}=ctx;
const candidates=createCandidates(ctx,{canApprove});
const samples=JSON.parse(fs.readFileSync(samplesPath,'utf8'));
const groups={
 human:samples.human_verified.map(i=>i.char),
 ren_left:samples.uncalibrated.ren_left.map(r=>r.char),
 bird_shoulder:samples.uncalibrated.bird_shoulder.map(r=>r.char),
};
if(only)groups.custom=[...new Set(only)];
const report={schema:1,generated_at:new Date().toISOString(),samples:path.relative(root,samplesPath),groups:{}};
for(const [name,chars] of Object.entries(groups)){
 const list=limit?chars.slice(0,limit):chars;
 const rows=[];
 for(const char of [...new Set(list)]){
  const entry=candidates.entry(char),input=await candidates.inputFor(char);
  const atoms=skeleton(char,catalog.models),{bridges:native}=endpointsFor(input);
  const instances=shoulderInstances(atoms,char,birdShoulders(input,atoms,native));
  const row={char,instances:instances.length,strokes:entry.count};
  const stored=candidates.stored(char),accepted=candidates.accepted(stored);
  if(accepted){
   const checks=shoulderChecks({raw:stored.raw,order:stored.order,medians:stored.medians},stored.bridges,instances);
   row.accepted={decision:accepted.decision,confirmed:accepted.confirmed,checks};
  }
  const templates=candidates.automaticComponentsFor(char);
  const generated=generate(input,entry,catalog.models,null,candidates.confirmedBi(),candidates.referenceFor(char),[candidates.previousComponentFor(char,stored?.component_template)??candidates.leftRenFor(char),...templates].filter(Boolean));
  row.generated={strokes:generated.glyph.strokes.length,bridges:generated.bridges.length,checks:generated.shoulder_checks??[],reviews:generated.shoulder_reviews??[],reasons:generated.reasons};
  if(accepted&&stored){
   // 生成结果与人工产物的撇、竖两笔是否一致
   row.matches_accepted=instances.map(({slot})=>({slot,strokesEqual:JSON.stringify(generated.glyph.strokes[slot])===JSON.stringify(stored.glyph.strokes[slot])&&JSON.stringify(generated.glyph.strokes[slot+1])===JSON.stringify(stored.glyph.strokes[slot+1])}));
   // 与人工产物的接缝判定对照：同一字的人工版本是否被判尖折／歧义（误拦）。
   row.accepted_sharp=(row.accepted?.checks??[]).filter(c=>c.status!=='ok'&&c.status!=='not_applicable').map(c=>c.status);
  }
  rows.push(row);
  process.stderr.write(`${name} ${char} inst ${instances.length} gen ${(generated.shoulder_checks??[]).map(c=>c.status).join('/')||'-'} adopted ${(generated.shoulder_reviews??[]).filter(r=>r.adopted).length}\n`);
 }
 const tally=f=>rows.flatMap(r=>f(r)).reduce((m,s)=>{m[s]=(m[s]||0)+1;return m;},{});
 report.groups[name]={total:rows.length,instances:tally(r=>(r.generated?.checks??[]).map(c=>c.status)),
  accepted_verdicts:tally(r=>(r.accepted?.checks??[]).map(c=>c.status)),
  adopted:rows.filter(r=>(r.generated?.reviews??[]).some(x=>x.adopted)).length,
  strokes_mismatch:rows.filter(r=>r.generated&&r.generated.strokes!==r.strokes).map(r=>r.char),
  matches_accepted:rows.flatMap(r=>r.matches_accepted??[]).reduce((m,x)=>{m[x.strokesEqual?'same':'different']=(m[x.strokesEqual?'same':'different']||0)+1;return m;},{}),
  rows};
}
fs.writeFileSync(out,JSON.stringify(report,null,1));
for(const [name,g] of Object.entries(report.groups))console.log(`${name}: ${g.total} 字，实例判定 ${JSON.stringify(g.instances)}，人工产物判定 ${JSON.stringify(g.accepted_verdicts)}，采纳修正 ${g.adopted} 字，笔数变化 ${g.strokes_mismatch.length} ${g.strokes_mismatch.join('')}，与人工产物撇竖一致 ${JSON.stringify(g.matches_accepted)}`);
console.log(`已写出 ${path.relative(root,out)}`);
