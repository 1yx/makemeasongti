// Aggregate per-char candidate status into one compact, committed file.
// data/auto/*.json stay on disk (rebuildable, Git-ignored); this is the
// auditable queue snapshot for progress, stats and tolerance calibration.
// Run: node scripts/production/status.mjs   (writes data/auto-status.json)
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const catalog=read(path.join(root,'data/catalog.json'));
const rows={},algorithmHashes=new Set();
for(const char of Object.keys(catalog.characters)){
 const code=char.codePointAt(0).toString(16),p=path.join(root,'data/auto',code+'.json');
 if(!fs.existsSync(p))continue;
 const c=read(p);algorithmHashes.add(c.source?.algorithm_hash||'none');
 rows[char]={s:c.status||'not_generated',r:c.reasons||[],n:c.glyph?.strokes?.length??null,e:c.expected_count??null,
  m:c.geometry?{i:c.geometry.missing_px,o:c.geometry.overflow_px}:null,
  ...(c.method?{method:c.method}:{}),...(c.reference?.resolved!==undefined?{ref:c.reference.resolved}:{})};
}
const reviewDir=path.join(root,'data/reviews'),reviewedDir=path.join(root,'data/reviewed');
const reviews={},reviewed=new Set();
if(fs.existsSync(reviewDir))for(const f of fs.readdirSync(reviewDir))if(f.endsWith('.json')){
 const r=read(path.join(reviewDir,f));reviews[r.char]={decision:r.decision,confirmed:!!r.confirmed,revision:r.revision};
}
if(fs.existsSync(reviewedDir))for(const f of fs.readdirSync(reviewedDir))if(f.endsWith('.json'))reviewed.add(read(path.join(reviewedDir,f)).char);
const chars=Object.keys(catalog.characters);
const status={generated_at:new Date().toISOString(),total:chars.length,
 with_candidate:Object.keys(rows).length,accepted:reviewed.size,
 statuses:{},failure_reasons:{},methods:{},algorithm_hashes:[...algorithmHashes],
 accepted_by_decision:{},rows,reviews};
for(const char of chars){
 const r=rows[char];if(!r)continue;
 status.statuses[r.s]=(status.statuses[r.s]||0)+1;
 for(const reason of r.r)status.failure_reasons[reason]=(status.failure_reasons[reason]||0)+1;
 if(r.method)status.methods[r.method]=(status.methods[r.method]||0)+1;
}
for(const r of Object.values(reviews))status.accepted_by_decision[r.decision]=(status.accepted_by_decision[r.decision]||0)+1;
fs.writeFileSync(path.join(root,'data/auto-status.json'),JSON.stringify(status));
console.log(JSON.stringify({total:status.total,with_candidate:status.with_candidate,accepted:status.accepted,
 statuses:status.statuses,accepted_by_decision:status.accepted_by_decision},null,1));
