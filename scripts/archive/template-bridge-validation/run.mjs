// Read-only production generation, without manual drafts; compare bridges with saved manual results.
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {generate} from '../../../app/lib/production-core.mjs';
import {extract,endpointsFor,validateBridges} from '../../../app/lib/bridge-core.mjs';
import {bridgeKey} from '../../../app/lib/bridges/shared.mjs';
import {createContext} from '../../../app/server/context.mjs';
import {tool} from '../../upstream-vector-validation/tool.mjs';

const root=new URL('../../../',import.meta.url),chars=[...'固团田'];
const read=p=>JSON.parse(fs.readFileSync(new URL(p,root)));
const sha=p=>crypto.createHash('sha256').update(fs.readFileSync(new URL(p,root))).digest('hex');
const snapshot=()=>Object.fromEntries(chars.flatMap(char=>{
 const code=char.codePointAt(0).toString(16);
 return [`data/bridges/wenjin-${code}.json`,`data/bridges/wenjin-${code}-log.jsonl`,`data/auto/${code}.json`,`data/reviews/${code}.json`,`data/reviewed/${char}.json`]
  .map(p=>[p,fs.existsSync(new URL(p,root))?sha(p):null]);
}));
const before=snapshot(),ctx=createContext(root.pathname,new URL('data/',root).pathname);
const sameSet=(a,b)=>JSON.stringify([...new Set(a)].sort())===JSON.stringify([...new Set(b)].sort());
const pathKey=p=>tool.svg.convertSVGPathToPaths(p).flat().map(s=>JSON.stringify([s.start,s.control||null,s.end])).sort().join(';');
const rows=[];
for(const char of chars){
 const code=char.codePointAt(0).toString(16),input=read(`data/font-inputs/${code}.json`),manualFile=`data/bridges/wenjin-${code}.json`,manual=read(manualFile);
 assert.equal(manual.hash,input.hash,'Manual bridges must use the same font outline');
 const {endpoints}=endpointsFor(input);validateBridges(manual.bridges,endpoints);
 const refFile=`vendor/makemeahanzi-medians/${char}.json`,reference=fs.existsSync(new URL(refFile,root))?{...read(refFile),sha256:sha(refFile)}:null;
 // null draft is essential: passing manual here would skip every automatic template.
 const automatic=generate(input,ctx.catalog.characters[char],ctx.catalog.models,null,ctx.template,reference);
 let bridge_validation_error=null;
 try{validateBridges(automatic.bridges,endpoints);}catch(e){bridge_validation_error=e.message;}
 const manualResult=extract({...input,cut_style:manual.cut_style||'straight',cap_precision:manual.cap_precision||'native',preserve_bridges:manual.preserve_bridges||[]},manual.bridges);
 const autoKeys=new Set(automatic.bridges.map(bridgeKey)),manualKeys=new Set(manual.bridges.map(bridgeKey));
 const missing=manual.bridges.filter(b=>!autoKeys.has(bridgeKey(b))),extra=automatic.bridges.filter(b=>!manualKeys.has(bridgeKey(b)));
 const finalFile=`data/reviewed/${char}.json`,final=read(finalFile);
 rows.push({char,input_hash:input.hash,manual_file:manualFile,manual_sha256:sha(manualFile),reference_sha256:reference?.sha256||null,
  expected_count:ctx.catalog.characters[char].count,automatic_region_count:automatic.raw.length,manual_region_count:manualResult.raw.length,
  automatic_bridge_count:automatic.bridges.length,manual_bridge_count:manual.bridges.length,
  automatic_unique_bridge_count:autoKeys.size,automatic_duplicate_bridge_count:automatic.bridges.length-autoKeys.size,
  bridge_sets_equal:missing.length===0&&extra.length===0,
  common_bridge_count:manual.bridges.filter(b=>autoKeys.has(bridgeKey(b))).length,
  bridges_equal:!bridge_validation_error&&missing.length===0&&extra.length===0,bridge_validation_error,
  missing_from_automatic:missing,extra_in_automatic:extra,
  raw_regions_equal:sameSet(automatic.raw.map(pathKey),manualResult.raw.map(pathKey)),
  automatic_glyph_equal_final:JSON.stringify(automatic.glyph)===JSON.stringify(final),
  final_file:finalFile,final_sha256:sha(finalFile),final_stroke_count:final.strokes.length,
  manual_regions_equal_final:sameSet(manualResult.strokes.map(pathKey),final.strokes.map(pathKey)),
  automatic_reasons:automatic.reasons,automatic_bridges:automatic.bridges,manual_bridges:manual.bridges});
}
assert.deepEqual(snapshot(),before,'Production drafts, logs, candidates, reviews and final glyphs must remain unchanged');
const report={generated_at:new Date().toISOString(),git_head:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),
 algorithm_sha256:ctx.algorithmHash,manual_drafts_used_for_generation:false,production_records_unchanged:true,
 comparison:'Exact endpoint coordinates; bridge order and endpoint orientation ignored',
 summary:{total:rows.length,bridges_equal:rows.filter(r=>r.bridges_equal).length,raw_regions_equal:rows.filter(r=>r.raw_regions_equal).length},rows};
fs.writeFileSync(new URL('report.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
for(const r of rows)console.log(JSON.stringify({char:r.char,match:r.bridges_equal,automatic:r.automatic_bridge_count,manual:r.manual_bridge_count,missing:r.missing_from_automatic.length,extra:r.extra_in_automatic.length,regions:[r.automatic_region_count,r.manual_region_count],raw_regions_equal:r.raw_regions_equal,bridge_validation_error:r.bridge_validation_error}));

assert.ok(rows.every(row=>row.char==='团'?row.automatic_glyph_equal_final&&!row.bridge_validation_error:row.bridges_equal&&row.raw_regions_equal),'团 must match the final glyph; 固 and 田 must match their manual drafts');
