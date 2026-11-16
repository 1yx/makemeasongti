// Isolated before/after probe: stroke-count correctness on a fixed GSC sample.
// No writes outside this file's report; reads catalog + font-inputs (extracts missing ones via prepare.py).
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {generate} from '../../app-old/production-core.mjs';
const root=new URL('../../',import.meta.url),here=new URL('./',import.meta.url),read=p=>JSON.parse(fs.readFileSync(new URL(p,root)));
const catalog=read('data/catalog.json');
const tier=n=>Object.keys(catalog.characters).filter(c=>catalog.characters[c].tier===n);
// Fixed stratified sample: every 40th char within each tier, deterministic.
const sample=[1,2,3].flatMap(t=>tier(t).filter((_,i)=>i%40===0).slice(0,50));
const sha=p=>import('node:crypto').then(m=>m.createHash('sha256').update(fs.readFileSync(new URL(p,root))).digest('hex'));
const template=read('data/components/必.json'),rows=[];
for(const char of sample){
 const code=char.codePointAt(0).toString(16),cache=new URL('data/font-inputs/'+code+'.json',root);
 if(!fs.existsSync(cache)){
  try{execFileSync(process.env.FONT_PYTHON||'python3.9',[new URL('scripts/production/prepare.py',root).pathname,'--char',char]);}
  catch{rows.push({char,error:'prepare_failed'});continue;}
 }
 const input=read('data/font-inputs/'+code+'.json'),entry=catalog.characters[char];
 const refFile='vendor/makemeahanzi-medians/'+char+'.json',reference=fs.existsSync(new URL(refFile,root))?{...read(refFile),sha256:await sha(refFile)}:null;
 const t0=performance.now();
 let candidate;try{candidate=generate(input,entry,catalog.models,null,template,reference);}catch(e){rows.push({char,error:e.message});continue;}
 rows.push({char,tier:entry.tier,expected:entry.count,actual:candidate.glyph.strokes.length,reasons:candidate.reasons,
  method:candidate.method,has_reference:!!reference,reference_resolved:candidate.reference?.resolved??null,
  reference_attempts:candidate.reference?.attempts??null,ms:Math.round(performance.now()-t0)});
}
const summary={sample:rows.length,count_correct:rows.filter(r=>r.actual===r.expected).length,
 count_correct_with_reference:rows.filter(r=>r.has_reference&&r.actual===r.expected).length,
 count_correct_without_reference:rows.filter(r=>!r.has_reference&&r.actual===r.expected).length,
 without_reference:rows.filter(r=>!r.has_reference).length,
 errors:rows.filter(r=>r.error).length,algorithm_sha256:await sha('app-old/production-core.mjs'),rows};
fs.writeFileSync(new URL('probe-baseline.json',here),JSON.stringify(summary));
console.log(JSON.stringify({...summary,rows:undefined},null,1));
