// Isolated Phase 2 sample generation. Does not write data/auto, reviews, reviewed, or bridges.
import fs from 'node:fs';
import crypto from 'node:crypto';
import {generate} from '../../../app/lib/production-core.mjs';
const root=new URL('../../../',import.meta.url),here=new URL('./',import.meta.url),stage=process.argv[2]||'after';
if(!['before','after'].includes(stage))throw Error('Use before or after');
if(stage==='before'&&fs.existsSync(new URL('baseline.json',here)))throw Error('Baseline already exists; keep the recorded pre-change sample');
const read=p=>JSON.parse(fs.readFileSync(new URL(p,root))),sha=p=>crypto.createHash('sha256').update(fs.readFileSync(new URL(p,root))).digest('hex');
const protectedFiles=()=>Object.fromEntries(['reviewed','reviews','bridges'].flatMap(dir=>fs.readdirSync(new URL('data/'+dir+'/',root)).filter(f=>f.endsWith('.json')).map(f=>['data/'+dir+'/'+f,sha('data/'+dir+'/'+f)])));
const protectedBefore=protectedFiles(),catalog=read('data/catalog.json'),template=read('data/components/必.json'),cases=[];
for(const char of [...'国建丰不大天女也井开土王']){
 const code=char.codePointAt(0).toString(16),input=read('data/font-inputs/'+code+'.json'),refFile='vendor/makemeahanzi-medians/'+char+'.json',reference={...read(refFile),sha256:sha(refFile)},start=performance.now();
 const candidate=generate(input,catalog.characters[char],catalog.models,null,template,reference),elapsed_ms=Math.round(performance.now()-start);
 cases.push(candidate);console.log(JSON.stringify({char,count:candidate.raw.length,expected:candidate.expected_count,reasons:candidate.reasons,elapsed_ms}));
}
const inventory=fs.readdirSync(new URL('data/auto/',root)).filter(f=>f.endsWith('.json')).map(f=>{const c=read('data/auto/'+f);return {char:c.char,status:c.status,reasons:c.reasons,algorithm_hash:c.source?.algorithm_hash};});
const correspondence=[];
if(stage==='after')for(const char of [...'八儿元凡个人']){
 const input=read('data/font-inputs/'+char.codePointAt(0).toString(16)+'.json'),refFile='vendor/makemeahanzi-medians/'+char+'.json',reference={...read(refFile),sha256:sha(refFile)};
 correspondence.push({char,before:generate(input,catalog.characters[char],catalog.models),after:generate(input,catalog.characters[char],catalog.models,null,null,reference)});
}
const ren=correspondence.find(c=>c.char==='人')?.after;
const legacy_ren=ren?generate(ren,catalog.characters['人'],catalog.models,{...ren,cut_style:'rounded',preserve_bridges:[]}):null;
const result={legacy_ren,correspondence,stage,size:1024,algorithm_sha256:sha('app/lib/production-core.mjs'),catalog_sha256:sha('data/catalog.json'),reviewed_unchanged:JSON.stringify(protectedBefore)===JSON.stringify(protectedFiles()),inventory,cases};
if(!result.reviewed_unchanged)throw Error('Production records changed during validation');
fs.writeFileSync(new URL(stage==='before'?'baseline.json':'candidates-after.json',here),JSON.stringify(result));
