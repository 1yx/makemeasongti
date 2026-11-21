import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {generate} from '../lib/production-core.mjs';

// Keep both confirmations in memory. Only the source under test is available.
const root=fileURLToPath(new URL('../../',import.meta.url)),dir=path.join(root,'data');
const ctx=createContext(root,dir), read=ctx.read, records=new Map();
ctx.read=file=>records.get(file)??(file.startsWith(path.join(dir,'reviews')+path.sep)?null:read(file));
const candidates=createCandidates(ctx,{});
function confirm(candidate){
 candidate.revision='fixture';
 records.set(ctx.files(candidate.char,'auto'),candidate);
 records.set(ctx.files(candidate.char,'reviews'),{decision:'reviewed_pass',confirmed:true,revision:candidate.revision});
 records.set(path.join(dir,'reviewed',candidate.char+'.json'),candidate.glyph);
}
const build=async(char,templates,draft=null)=>generate(await candidates.inputFor(char),candidates.entry(char),
 ctx.catalog.models,draft,null,candidates.referenceFor(char),templates);
const input=await candidates.inputFor('车');
const grid=(a,b,c,d)=>[[a,b],[c,d],[a,c],[b,d]];
const bridges=[
 ...grid([402.432,649.216],[416.768,679.936],[327.68,649.216],[342.016,679.936]),
 ...grid([499.712,401.408],[499.712,371.712],[568.32,401.408],[568.32,371.712]),
 ...grid([499.712,201.728],[499.712,172.032],[568.32,201.728],[568.32,172.032])];
const car=await build('车',[],{hash:input.hash,bridges});
confirm(car);
const forward=candidates.automaticComponentsFor('轧').find(t=>t.char==='车');
assert.deepEqual(forward.references.map(r=>[r.target,r.source]),[[0,0],[1,1],[2,3]]);
const compound=await build('轧',[forward]);
assert.equal(compound.component_template?.char,'车');
assert.deepEqual(compound.reasons,[]);
confirm(compound);
const reverse=candidates.automaticComponentsFor('车').find(t=>t.char==='轧');
assert.deepEqual(reverse.references.map(r=>[r.target,r.source]),[[0,0],[1,1],[3,2]]);
const restored=await build('车',[reverse]);
assert.equal(restored.component_template?.sourceSlot,0);
assert.deepEqual(restored.reasons,[]);
assert.deepEqual(restored.glyph,car.glyph);
console.log('PASS: 车 → 轧 → 车, contour, stroke order and direction');

// The narrower right-falling stroke in 利 used to reject the entire match.
confirm(read(ctx.files('利','auto')));
const grain=await build('禾',[candidates.componentFor('禾','利',0,null)]);
assert.equal(grain.component_template?.char,'利');
assert.deepEqual(grain.reasons,[]);
assert.deepEqual(grain.glyph,(await build('禾',[])).glyph);
console.log('PASS: 利 → 禾 retains complete target outlines and directions');

const shell=await build('贝',[]);
confirm(shell);
const pageTemplates=candidates.automaticComponentsFor('页');
const shellPart=pageTemplates.find(t=>t.char==='贝'&&t.kind==='spliced');
assert.deepEqual(shellPart.references.map(r=>r.target),[2,3,4,5]);
const page=await build('页',pageTemplates);
assert.equal(page.component_template?.kind,'spliced');
assert.deepEqual(page.reasons,[]);
confirm(page);
const fromPage=candidates.componentFor('贝','页',1,null);
const restoredShell=await build('贝',[fromPage]);
assert.equal(restoredShell.component_template?.kind,'spliced_reverse');
assert.deepEqual(restoredShell.glyph,shell.glyph);
console.log('PASS: 贝 → 页 → 贝 with component order and directions');
