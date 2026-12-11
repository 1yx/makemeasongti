import assert from 'node:assert/strict';
import {assertMedianLikeProduct} from './helpers/medians.mjs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {extract,endpointsFor} from '../lib/bridge-core.mjs';
import {applyComponentBridge} from '../lib/bridges/left-ren-template.mjs';
import {bridgeKey} from '../lib/bridges/shared.mjs';
import {generate,skeleton} from '../lib/production-core.mjs';
import {outlineMedianForStroke} from '../lib/bridges/outline-median.mjs';

// Keep both confirmations in memory. Only the source under test is available.
const root=fileURLToPath(new URL('../../',import.meta.url)),dir=path.join(root,'data');
const ctx=createContext(root,dir), read=ctx.read, records=new Map();
ctx.read=file=>records.get(file)??(file.startsWith(path.join(dir,'reviews')+path.sep)?null:read(file));
const candidates=createCandidates(ctx,{});
function confirm(candidate){
 candidate.revision='fixture';
 records.set(ctx.files(candidate.char,'auto'),candidate);
 records.set(ctx.files(candidate.char,'reviews'),{decision:'reviewed_pass',confirmed:true,glyph_sha256:ctx.hash(JSON.stringify(candidate.glyph)),revision:candidate.revision});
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

// Rebuilding with identical reviewed outlines/medians changes the candidate revision.
records.set(ctx.files('页','auto'),{...page,revision:'regenerated'});
const top=await build('顶',candidates.automaticComponentsFor('顶'));
assert.equal(top.component_template?.char,'页');
assert.deepEqual(top.reasons,[]);
assert.equal(top.raw.length,8);
const [wall,fold]=top.glyph.medians.slice(4,6);
assert.ok(wall.every(([x])=>x<520)&&wall[0][1]>580&&wall.at(-1)[1]<180);
assert.ok(fold[0][0]<580&&fold.some(([x,y])=>x>820&&y>550)&&fold.at(-1)[1]<180);
console.log('PASS: 页 → 顶 retains detached strokes and the full fold');

confirm(read(ctx.files('劝','auto')));
const checkedLi=read(ctx.files('勒','auto'));
const liTemplate=candidates.componentFor('勒','劝',1);
const li=await build('勒',[liTemplate]);
for(const slot of [9,10]){
 // Pixel patches in the approved whole glyph are applied after bridge extraction.
 assert.equal(li.glyph.strokes[slot],checkedLi.raw[checkedLi.order[slot]]);
 // 存档候选的中线是老算法的（刷新前）：开关关闭且未刷新时逐点相同，否则验同向与在本笔内
 assertMedianLikeProduct(li.glyph.medians[slot],checkedLi.glyph.medians[slot],li.glyph.strokes[slot],`勒 第 ${slot+1} 笔中线`,{exact:true,char:'勒'});
}
console.log('PASS: 劝 → 勒 transfers both crossing strokes and their ordered medians');

// These sources include detached strokes, holes and a seam between components.
for (const [source, slot, count, cutCount] of [
 ['汁',0,3,0], ['忆',0,3,0], ['盯',0,5,7], ['刊',1,2,0], ['饥',0,3,1], ['则',0,4,1],
 ['翔',1,6,2], ['纹',0,3,1], ['柑',0,4,5], ['押',0,3,8], ['雉',0,5,7], ['雉',1,8,15],
]) {
 const candidate=read(ctx.files(source,'auto'));
 confirm(candidate);
 const part=candidates.componentFor(source,source,slot);
 const start=slot===0?0:candidate.order.length-count;
 // 模板中线按轮廓量现量（OpenSpec template-correspondence-style-gap-allowance）：同一笔的轮廓与笔名量出的中线，量不出才退回产物中线；各笔方向仍是书写顺序
 assert.deepEqual(part.names,candidate.sequence.slice(start,start+count).map(s=>s[0]),source);
 assert.deepEqual(part.medians,candidate.glyph.medians.slice(start,start+count).map((m,i)=>outlineMedianForStroke(candidate.glyph.strokes[start+i],candidate.sequence[start+i][0],m).line??m),source);
 assert.equal(part.bridges.length,cutCount,source);
 assert.equal(part.component,ctx.catalog.models[source].glyph.operandList[slot]);
}
console.log('PASS: reviewed component extraction preserves stroke order and direction across disconnected and crossing components');

for(const [source,target,count] of [['针','钓',5],['酌','酗',7]]){
 confirm(read(ctx.files(source,'auto')));
 const targetInput={...await candidates.inputFor(target),cut_style:'straight'};
 const native=endpointsFor(targetInput).bridges;
 const template=candidates.componentFor(target,source,0);
 const match=applyComponentBridge(targetInput,native,template,extract(targetInput,native));
 assert.ok(match,source+' → '+target);
 const confirmed=read(ctx.files(target,'auto'));
 const final=read(path.join(dir,'reviewed',target+'.json'));
 const local=cuts=>cuts.filter(b=>b.every(p=>match.protectedPoints.has(p.join(',')))).map(bridgeKey).sort();
 assert.deepEqual(local(match.bridges),local(confirmed.bridges));
 assert.equal(match.order.length,count);
 for(const [i,region] of match.order.entries()){
  assert.equal(match.result.strokes[region],final.strokes[i]);
  const line=match.reversed[i]?[...match.result.medians[region]].reverse():match.result.medians[region];
  // 刷新过中线的产物（验收记录带 median_refresh）存的中线是按自己的轮廓量的，不是迁移来的模板中线：模板中线按同一规则在产物轮廓上重量过再比
  // （与 scripts/production/check-transfer-targets.mjs 同口径，按数据判不按开关）；没刷新过的产物存的就是迁移来的中线，照旧直接比
  const stored=read(ctx.files(target,'reviews'))?.median_refresh?outlineMedianForStroke(final.strokes[i],candidates.entry(target).sequence[i][0],line).line??line:line;
  assert.deepEqual(structuredClone(stored.map(p=>p.map(v=>v+0))),final.medians[i]);
 }
}
for(const char of ['施','的']){
 const actual=await build(char,[]);
 const final=read(path.join(dir,'reviewed',char+'.json'));
 // 轮廓与笔序须与已验收产物逐点相同；中线按轮廓量开启后换了来源（冻结产物里是老算法的），逐笔验同向与在本笔内
 assert.deepEqual(structuredClone(actual.glyph.strokes),final.strokes,char+' 的完整轮廓与笔序');
 actual.glyph.medians.forEach((m,i)=>assertMedianLikeProduct(m,final.medians[i],actual.glyph.strokes[i],`${char} 第 ${i+1} 笔中线`,{exact:true,char}));
}
console.log('PASS: 针 → 钓、酌 → 酗 preserve reviewed cuts and ordered strokes; 施、的 reproduce both complete glyphs');

// The horizontal head of right 卩 belongs to the hook, not the vertical.
confirm(read(ctx.files('卯','auto')));
const sealReview=read(path.join(dir,'reviewed','卯.json'));
const sealBuilt=await build('卯',[]);
// 轮廓与笔序须与已验收产物逐点相同；中线按轮廓量开启后换了来源（冻结产物里是老算法的），逐笔验同向与在本笔内
assert.deepEqual(structuredClone(sealBuilt.glyph.strokes),sealReview.strokes);
sealBuilt.glyph.medians.forEach((m,i)=>assertMedianLikeProduct(m,sealReview.medians[i],sealBuilt.glyph.strokes[i],`卯 第 ${i+1} 笔中线`,{exact:true,char:'卯'}));
for(const char of '卬印即却卸叩'){
 const source=candidates.componentFor(char,'卯',1);
 const actual=await build(char,[source]);
 assert.ok(actual.component_templates?.some(t=>t.sha256===source.sha256),char);
 const [hook,vertical]=actual.glyph.medians.slice(-2);
 const head=hook.findIndex(([x,y])=>x-hook[0][0]>100&&Math.abs(y-hook[0][1])<35);
 assert.ok(head>0&&hook.slice(head+1).some(([,y])=>hook[head][1]-y>300),char+' 横折钩');
 assert.ok(vertical[0][1]-vertical.at(-1)[1]>600&&Math.abs(vertical[0][0]-vertical.at(-1)[0])<20,char+' 竖');
}

// Rebuild without a target draft. Verify both explicit selection and the
// default source list, including the pixel corrections of the real browser.
{
 const {transferGlyphs}=await import('../../scripts/production/measure-transfer.mjs');
 for(const char of '嚭喜否')confirm(read(ctx.files(char,'auto')));
 const cases=[];
 for(const char of '喜否嚭'){
  const sources=char==='嚭'?['喜','否']:['嚭'];
  const defaults=candidates.automaticComponentsFor(char);
  for(const source of sources){
   const template=defaults.find(t=>t.char===source);
   assert.ok(template,source+' → '+char);
   cases.push({char,sources:[template],candidate:await build(char,[template]),whole:char!=='嚭'});
  }
  const candidate=await build(char,defaults);
  assert.deepEqual(candidate.reasons,[],char);
  cases.push({char,sources:sources.map(s=>defaults.find(t=>t.char===s)),candidate,whole:true});
 }
 const glyphs=await transferGlyphs(cases.map(v=>v.candidate));
 for(const [i,{char,sources,candidate,whole}] of cases.entries()){
  const final=read(path.join(dir,'reviewed',char+'.json'));
  for(const t of sources)assert.ok(candidate.component_templates?.some(used=>used.sha256===t.sha256),t.char+' → '+char);
  const slots=skeleton(char,ctx.catalog.models).flatMap((atom,j)=>whole||atom.path.includes(`${char}[${sources[0].slot}]`)?[j]:[]);
  for(const j of slots){
   assert.equal(glyphs[i].strokes[j],final.strokes[j],char+' stroke '+(j+1));
   assertMedianLikeProduct(glyphs[i].medians[j],final.medians[j],glyphs[i].strokes[j],char+' median '+(j+1),{exact:true,char});
  }
 }
 console.log('PASS: 嚭 ⇄ 喜、否, explicit and default sources, geometry and ordered medians');
}

// Two stacked 夕 share a narrow contact. Both 横撇 must keep their own
// horizontal head and falling tail when the confirmed source is available.
{
 const char='夥';
 confirm(read(ctx.files('够','auto')));
 const template=candidates.componentFor(char,'够',1,1);
 const baseline=await build(char,[]);
 const defaults=candidates.automaticComponentsFor(char);
 assert.ok(defaults.some(t=>t.sha256===template.sha256));
 for(const sources of [[],[template],defaults]){
  const candidate=sources.length?await build(char,sources):baseline;
  assert.equal(candidate.raw.length,14);
  if(sources.length)assert.ok(candidate.component_templates?.some(t=>t.sha256===template.sha256));
  assert.deepEqual(candidate.glyph.strokes.slice(0,8),baseline.glyph.strokes.slice(0,8));
  assert.deepEqual(candidate.glyph.medians.slice(0,8),baseline.glyph.medians.slice(0,8));
  const frame=candidate.glyph.medians[1];
  assert.ok(frame[0][0]<180&&frame.some(([x,y])=>x>420&&y>750)&&frame.at(-1)[1]<450);
  for(const [i,top] of [[9,720],[12,325]]){
   const line=candidate.glyph.medians[i],start=line[0],end=line.at(-1);
   assert.ok(Math.abs(start[1]-top)<20);
   assert.ok(line.some(([x,y])=>x>start[0]+130&&Math.abs(y-start[1])<32));
   assert.ok(end[0]<start[0]-130&&end[1]<start[1]-320);
  }
 }
 // An unusable source must leave the independent recovery available.
 const rejected={...template,bridges:[],sha256:'unusable-source'};
 const fallback=await build(char,[rejected]);
 assert.equal(fallback.component_templates?.some(t=>t.sha256===rejected.sha256)??false,false);
 assert.deepEqual(fallback.glyph,baseline.glyph);

}

// 帀 adds a separate horizontal above 巾; it shares the entire hooked
// stroke across the central vertical, including its left-hand head.
{
 const char='师',source='帅';
 confirm(read(ctx.files(source,'auto')));
 const final=read(path.join(dir,'reviewed',source+'.json'));
 const sourceBuilt=await build(source,[]);
 assert.deepEqual(structuredClone(sourceBuilt.glyph.strokes),final.strokes);
 sourceBuilt.glyph.medians.forEach((m,i)=>assertMedianLikeProduct(m,final.medians[i],sourceBuilt.glyph.strokes[i],`${source} 第 ${i+1} 笔中线`,{exact:true,char:source}));
 const both=candidates.automaticComponentsFor(char).filter(t=>t.char===source);
 assert.deepEqual(both.map(t=>t.slot).sort(),[0,1]);
 for(const templates of [[],both.filter(t=>t.slot===1),both]){
  const r=await build(char,templates);
  assert.equal(r.raw.length,6);
  assert.deepEqual(r.reasons,[]);
  for(const t of templates)assert.ok(r.component_templates.some(used=>used.sha256===t.sha256));
  const [top,left,hook,stem]=r.glyph.medians.slice(2);
  assert.ok(top.at(-1)[0]-top[0][0]>500&&top.every(p=>p[1]>730));
  assert.ok(left.every(p=>p[0]<500)&&left[0][1]-left.at(-1)[1]>450);
  assert.ok(hook[0][0]<500&&hook.some(([x,y])=>x>845&&y>550)&&hook.at(-1)[1]<150);
  assert.ok(stem[0][1]>700&&stem.at(-1)[1]<0);
 }
}
