// Whole-character regression for the fixed 31 必 targets. Writes only this validation directory and rebuildable font caches.
import fs from 'node:fs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {generate,skeleton} from '../../app-old/production-core.mjs';
import {transferBi} from '../radical-transfer-validation/run.mjs';
import {tool} from '../upstream-vector-validation/tool.mjs';
const root=new URL('../../',import.meta.url),here=new URL('./',import.meta.url),read=p=>JSON.parse(fs.readFileSync(new URL(p,root))),sha=p=>crypto.createHash('sha256').update(fs.readFileSync(new URL(p,root))).digest('hex');
const snapshot=()=>Object.fromEntries(['reviews','reviewed','bridges'].flatMap(dir=>fs.readdirSync(new URL('data/'+dir+'/',root)).filter(f=>f.endsWith('.json')).map(f=>['data/'+dir+'/'+f,sha('data/'+dir+'/'+f)])));
const algorithm_sha256=crypto.createHash('sha256').update(['app-old/production-core.mjs','app-old/bridge-core.mjs','scripts/upstream-vector-validation/tool.mjs','scripts/radical-transfer-validation/run.mjs'].map(sha).join('\n')).digest('hex');
const before=snapshot(),pilot=read('scripts/radical-transfer-validation/inputs.json'),catalog=read('data/catalog.json'),template=read('data/components/必.json');
if(sha('data/reviewed/珌.json')!==template.source.template_sha256)throw Error('Accepted template changed');
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const key=p=>tool.svg.convertSVGPathToPaths(p).flat().map(s=>JSON.stringify([s.start,s.control||null,s.end])).sort().join(';'),cases=[];
for(const target of pilot.targets){
 const char=target.char,code=char.codePointAt(0).toString(16),cache='data/font-inputs/'+code+'.json',start=performance.now();
 if(!fs.existsSync(new URL(cache,root)))execFileSync(process.env.FONT_PYTHON||'python3.9',[new URL('scripts/production/prepare.py',root).pathname,'--char',char]);
 const input=read(cache),entry=catalog.characters[char],draftFile='data/bridges/wenjin-'+code+'.json',draft=fs.existsSync(new URL(draftFile,root))?read(draftFile):null,refFile='vendor/makemeahanzi-medians/'+char+'.json',reference=fs.existsSync(new URL(refFile,root))?{...read(refFile),sha256:sha(refFile)}:null;
 const candidate=generate(input,entry,catalog.models,draft,template,reference),component=transferBi(input,template),slots=skeleton(char,catalog.models).flatMap((s,i)=>s.path.includes('必')?[i]:[]);
 const expected=component.raw?.map(key),rawKeys=candidate.raw.map(key),actual=candidate.order.map(i=>rawKeys[i]),raw_indices=expected?.map(k=>rawKeys.indexOf(k))||[];
 const contained=raw_indices.length===5&&new Set(raw_indices).size===5&&raw_indices.every(i=>i>=0);
 const component_order_matches=candidate.raw.length===entry.count?!!expected&&slots.length===5&&slots.every((slot,i)=>actual[slot]===expected[i]):null;
 const directions_match=component_order_matches?slots.every((slot,i)=>{const a=candidate.glyph.medians[slot],b=component.medians[i];return a&&b&&distance(a[0],b[0])+distance(a.at(-1),b.at(-1))<=distance(a[0],b.at(-1))+distance(a.at(-1),b[0]);}):null;
 cases.push({char,expected_count:entry.count,sequence:entry.sequence,component:{status:component.status,flags:component.flags,error:component.error,slots,raw_indices,contained,order_matches:component_order_matches,directions_match},candidate,elapsed_ms:Math.round(performance.now()-start)});
 fs.writeFileSync(new URL('candidates.json',here),JSON.stringify({complete:false,size:1024,template_sha256:template.source.template_sha256,algorithm_sha256,cases}));
 console.log(JSON.stringify({char,count:candidate.raw.length,expected:entry.count,reasons:candidate.reasons,component_flags:component.flags,component_order_matches,elapsed_ms:cases.at(-1).elapsed_ms}));
}
if(JSON.stringify(cases.find(c=>c.char==='珌').candidate.glyph)!==JSON.stringify(read('data/reviewed/珌.json')))throw Error('Accepted whole control changed');
if(JSON.stringify(before)!==JSON.stringify(snapshot()))throw Error('Production records changed during regression');
fs.writeFileSync(new URL('candidates.json',here),JSON.stringify({complete:true,production_records_unchanged:true,size:1024,template_sha256:template.source.template_sha256,algorithm_sha256,cases}));
console.log('31 whole candidates prepared; production review records and final glyphs unchanged');
