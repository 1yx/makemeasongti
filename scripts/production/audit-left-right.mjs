// First-pass positional transfer from the 50 reviewed representatives in GLYPHS.md.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {loadFonts,extractGlyph} from '../../app/lib/font-extract.mjs';
import {extract,endpointsFor} from '../../app/lib/bridge-core.mjs';
import {applyComponentBridge} from '../../app/lib/bridges/left-ren-template.mjs';
import {tool} from '../upstream-vector-validation/tool.mjs';
import {bridgeKey} from '../../app/lib/bridges/shared.mjs';
import {generate,skeleton} from '../../app/lib/production-core.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const ctx=createContext(root,path.join(root,'data'));
const candidates=createCandidates(ctx,{});
const {models,characters}=ctx.catalog;
const fonts=loadFonts(path.join(root,'vendor/wenjin/ttf'));
const table=fs.readFileSync(path.join(root,'GLYPHS.md'),'utf8').split('## 左右结构前 50 个部件组')[1].split(/\n## /)[0];
let groups=table.split('\n').filter(s=>/^\| \d+ \|/.test(s)).map(row=>{
 const [, ,position, , , ,source]=row.split('|').map(s=>s.trim());
 const [side,component]=position.split(' · ');
 assert.ok(side==='左'||side==='右');
 const slot=Number(side==='右');
 assert.equal(models[source].glyph.operandList[slot],component);
 let template,sourceError;
 try{template=candidates.componentFor(source,source,slot);}
 catch(error){sourceError=error.message;}
 return {source,slot,component,template,sourceError,applied:'',rejected:'',unavailable:'',inputErrors:'',exact:'',different:''};
});
assert.equal(groups.length,50);
assert.equal(new Set(groups.map(g=>g.source)).size,50);
assert.equal(new Set(groups.map(g=>g.slot+' '+g.component)).size,50);
const representatives=new Set(groups.map(g=>g.source));
const thirdPass=process.argv.includes('--third-pass');
let targets=Object.keys(models).filter(ch=>(thirdPass||characters[ch]?.tier)&&models[ch].glyph.operator==='⿰');
assert.equal(targets.length,thirdPass?5520:5371);
const outcomes={noGroup:'',sourceOnly:'',noTemplate:'',inputError:'',rejected:'',applied:''};
const errors={};
function confirmedGlyph(char){
 const review=ctx.read(ctx.files(char,'reviews'));
 if(!review?.confirmed||!['automatic_pass','reviewed_pass'].includes(review.decision))return null;
 const glyph=ctx.read(path.join(ctx.dir,'reviewed',char+'.json'));
 assert.ok(glyph&&ctx.hash(JSON.stringify(glyph))===review.glyph_sha256,'人工对照文件不一致 '+char);
 return glyph;
}

const args=process.argv.slice(2);
assert.ok(!args.length||args.length===1&&['--second-pass','--retry-rejected','--third-pass','--fourth-pass'].includes(args[0]),'用法：node scripts/production/audit-left-right.mjs [--second-pass | --retry-rejected | --third-pass | --fourth-pass]');
const retryRejected=args.includes('--retry-rejected');
if(retryRejected){
 const previous=JSON.parse(fs.readFileSync(new URL('./left-right-second-pass.json',import.meta.url)));
 const rejected=new Set(previous.outcomes.rejected);
 targets=targets.filter(ch=>rejected.has(ch));
 assert.equal(targets.length,683);
 const previousGroups=new Set(previous.groups.filter(g=>g.source_sha256).map(g=>g.source));
 groups=groups.filter(g=>previousGroups.has(g.source));
}
const fourthPass=args.includes('--fourth-pass');
const manual=new Set();
if(fourthPass){
 const seen=new Set(groups.filter(g=>g.template).map(g=>g.slot+' '+g.template.sha256));
 const add=(source,sourceSlot,target,slot)=>{
  const component=models[target].glyph.operandList[slot];
  let template;
  try{template=candidates.componentFor(target,source,sourceSlot,slot);}catch{return;}
  if(!template.box&&template.kind!=='correspondence')return;
  const key=slot+' '+template.sha256;
  if(seen.has(key))return;
  seen.add(key);
  groups.push({source:template.char??source,sourceSlot,slot,component,template,applied:'',rejected:'',unavailable:'',inputErrors:'',exact:'',different:''});
 };
 const example=new Map();
 for(const target of targets)models[target].glyph.operandList.forEach((part,slot)=>example.set(slot+' '+part,target));
 for(const source of Object.keys(characters)){
  if(!confirmedGlyph(source))continue;
  manual.add(source);
  for(const slot of [0,1]){
   if(models[source]?.glyph.operator==='⿰')add(source,slot,source,slot);
   const target=example.get(slot+' '+source);
   if(target)add(source,null,target,slot);
  }
 }
}
const secondPass=args.includes('--second-pass');
const candidateFile=fileURLToPath(new URL(fourthPass?'./left-right-fourth-pass-candidates.jsonl':thirdPass?'./left-right-third-pass-candidates.jsonl':retryRejected?'./left-right-gsc-retry-candidates.jsonl':secondPass?'./left-right-gsc-second-pass-candidates.jsonl':'./left-right-gsc-candidates.jsonl',import.meta.url));
const candidateTemp=candidateFile+'.'+process.pid+'.tmp';
fs.writeFileSync(candidateTemp,'');
let candidateCount=0;

for(const [index,char] of targets.entries()){
 const glyph=models[char].glyph;
 const matches=groups.filter(g=>glyph.operandList[g.slot]===g.component);
 const eligible=matches.filter(g=>g.source!==char);
 let status='noGroup';
 if(matches.length&&!eligible.length)status='sourceOnly';
 if(eligible.length)status='noTemplate';
 for(const g of eligible.filter(g=>!g.template))g.unavailable+=char;
 const trials=eligible.filter(g=>g.template);
 if(trials.length){
  let input,bridges,current;
  try{
   input={...extractGlyph(fonts,char),cut_style:'straight'};
   bridges=endpointsFor(input).bridges;
   current=extract(input,bridges);
  }catch(error){errors[char]=error.message;}
  const final=confirmedGlyph(char);
  status=current?'rejected':'inputError';
  const completedSlots=new Set();
  for(const g of trials){
   if(fourthPass&&completedSlots.has(g.slot))continue;
   if(!current){g.inputErrors+=char;continue;}
   const slots=skeleton(char,models).flatMap((atom,i)=>atom.path.includes(char+'['+g.slot+']')?[i]:[]);
   let strokes,medians,localBridges;
   if(g.template.kind==='correspondence'){
    // A reviewed whole glyph may supply directed medians only. Use the
    // production correspondence matcher and export only the adopted slot.
    const candidate=generate(input,characters[char],models,null,null,candidates.referenceFor(char),[g.template]);
    if(!candidate.component_templates?.some(t=>t.sha256===g.template.sha256)){
     g.rejected+=char;continue;
    }
    strokes=slots.map(i=>candidate.glyph.strokes[i]);
    medians=slots.map(i=>candidate.glyph.medians[i]);
    const edges=new Set(slots.flatMap(i=>tool.svg.convertSVGPathToPaths(candidate.raw[candidate.order[i]]).flat()
     .filter(s=>!s.control).map(s=>bridgeKey([s.start,s.end]))));
    localBridges=candidate.bridges.filter(b=>edges.has(bridgeKey(b)));
   }else{
    const result=applyComponentBridge(input,bridges,g.template,current);
    if(!result){g.rejected+=char;continue;}
    assert.equal(slots.length,result.order.length,'迁移笔数与目标部件不符 '+char);
    strokes=result.order.map(region=>result.result.strokes[region]);
    medians=result.order.map((region,j)=>result.reversed[j]?
     [...result.result.medians[region]].reverse():result.result.medians[region]);
    localBridges=result.bridges.filter(b=>b.every(p=>result.protectedPoints.has(p.join(','))));
   }
   completedSlots.add(g.slot);
   status='applied';
   g.applied+=char;
   const record={char,slot:g.slot,component:g.component,source:g.source,source_sha256:g.template.sha256,
    outline_hash:input.hash,stroke_numbers:slots.map(i=>i+1),bridges:localBridges,strokes,medians};
   fs.appendFileSync(candidateTemp,JSON.stringify(record)+'\n');
   candidateCount++;
   if(final){
    const exact=slots.every((i,j)=>final.strokes[i]===strokes[j]&&
     JSON.stringify(final.medians[i])===JSON.stringify(medians[j]));
    if(exact)g.exact+=char;else g.different+=char;
   }
  }
 }
 outcomes[status]+=char;
 if((index+1)%500===0)console.log(index+1,'/',targets.length);
}
const size=chars=>[...chars].length;
const counts=Object.fromEntries(Object.entries(outcomes).map(([key,chars])=>[key,size(chars)]));
assert.equal(Object.values(counts).reduce((a,b)=>a+b,0),targets.length);
assert.equal(candidateCount,groups.reduce((n,g)=>n+size(g.applied),0));
const report={candidates:{file:path.basename(candidateFile),count:candidateCount,sha256:ctx.hash(fs.readFileSync(candidateTemp))},algorithm_hash:ctx.algorithmHash,catalog_hash:ctx.catalogHash,total:targets.length,
 gsc:targets.filter(ch=>characters[ch]?.tier).length,sources:groups.length,usable:groups.filter(g=>g.template).length,
 reached:targets.length-counts.noGroup,counts,
 expanded:[...outcomes.applied].filter(ch=>!representatives.has(ch)).length,
 ...(fourthPass&&{manualOnly:targets.filter(ch=>manual.has(ch)&&!outcomes.applied.includes(ch)).join('')}),
 outcomes,errors,groups:groups.map(({template,...g})=>({...g,source_sha256:template?.sha256??null}))};
const file=new URL(fourthPass?'./left-right-fourth-pass.json':thirdPass?'./left-right-third-pass.json':retryRejected?'./left-right-gsc-retry.json':secondPass?'./left-right-gsc-second-pass.json':'./left-right-gsc-pass.json',import.meta.url);
fs.renameSync(candidateTemp,candidateFile);
fs.writeFileSync(fileURLToPath(file)+'.'+process.pid+'.tmp',JSON.stringify(report,null,2)+'\n');
fs.renameSync(fileURLToPath(file)+'.'+process.pid+'.tmp',file);
console.log(counts,'新增代表字以外',report.expanded);
