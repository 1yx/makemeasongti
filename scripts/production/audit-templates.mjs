// Read-only. Exit nonzero when a reviewed sample cannot be reproduced.
import fs from 'node:fs';
import {transferGlyphs} from './measure-transfer.mjs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {generate,skeleton} from '../../app/lib/production-core.mjs';
import {medianDifference,strictMedianCompare,readReview} from '../../app/lib/median-compare.mjs';
import {loadFonts,extractGlyph} from '../../app/lib/font-extract.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url)),dir=path.join(root,'data');
const ctx=createContext(root,dir), c=createCandidates(ctx,{}), models=ctx.catalog.models;
const fonts=loadFonts(path.join(root,'vendor/wenjin/ttf'));
const reviewed=new Map();
for(const file of fs.readdirSync(path.join(dir,'reviews')).sort()){
 const review=ctx.read(path.join(dir,'reviews',file));
 if(review.confirmed && ['automatic_pass','reviewed_pass'].includes(review.decision))
  reviewed.set(review.char,ctx.read(path.join(dir,'reviewed',review.char+'.json')));
}
const ratchet=process.argv.includes('--regression');
// --update-baseline：把当前全部差异写成新的已知差异基线（核对过归因后使用），然后以 --regression 复验应为 0。
const update=process.argv.includes('--update-baseline');
if(ratchet&&update)throw Error('--update-baseline 不能与 --regression 同时使用');
const known=ratchet?JSON.parse(fs.readFileSync(new URL('./template-audit-baseline.json',import.meta.url))):{};
const collected={};
let failures=0, unexpected=0;
const counts=new Map(), exercised=new Set();
function record(category,label,problem){
 exercised.add(category+' '+label);
 const row=counts.get(category)??{passed:0,failed:0};
 if(problem){
   row.failed++;failures++;
   if(known[category+' '+label]!==problem)unexpected++;
   if(update)collected[category+' '+label]=problem;
   console.log(category,label,problem);
  }
 else row.passed++;
 counts.set(category,row);
}
for(const [ch,{glyph:g}] of Object.entries(models)){
 if(!['derived_component','spliced_component'].includes(g.type))continue;
 try{
  const atoms=skeleton(ch,models);
  const plan=g.operandList?.map((part,slot)=>skeleton(part,models).map(atom=>({slot,atom})));
  const expected=g.order?.flatMap(({index,strokes})=>plan[index].splice(0,strokes||plan[index].length))??plan?.flat();
  const ok=g.type==='derived_component'?
   atoms.length===g.strokes.length&&g.strokes.every(s=>s.feature!=='reference'||Number.isInteger(s.index)&&s.index>=0&&s.index<skeleton(g.source,models).length):
   expected.length===atoms.length&&expected.every(({slot,atom},i)=>atoms[i].path.includes(ch+'['+slot+']')&&
      JSON.stringify(atoms[i].origin)===JSON.stringify(atom.origin));
  record(g.type+' 索引',ch,ok?'':'笔画索引不完整');
 }catch(e){record(g.type+' 索引',ch,e.message);}
}
// Keep the first reviewed ⿰ page as a fixed cohort even if the live queue changes.
const foldPage=new Set('汁朽叶扎针亿玖纠圾计忆肌奶虹矾灯鲍趴邓犯');
let pageStrokeCount=0;
for(const [ch,final] of reviewed){
 const e=c.entry(ch),g=models[ch].glyph,input=extractGlyph(fonts,ch),ref=c.referenceFor(ch);
 // 中线只有生成端与产物是同一套规则时才逐点比（OpenSpec recompute-medians-from-outline，见 app/lib/median-compare.mjs）
 const strictMedians=strictMedianCompare(readReview(path.join(root,'data'),ch));
 const medianOk=(line,expected,strokePath)=>medianDifference(line,expected,strokePath,{strict:strictMedians,exact:true})===null;
 const build=templates=>generate(input,e,models,null,c.confirmedBi(),ref,templates);
 function compare(category,label,r,slots,expectedSource){
  const used=!expectedSource||r.component_templates?.some(t=>t.sha256===expectedSource.sha256);
  const bad=slots.filter(i=>final?.strokes?.[i]!==r.glyph.strokes?.[i]||!medianOk(r.glyph.medians?.[i],final?.medians?.[i],r.glyph.strokes?.[i]));
  const issues=[...(!used?['未采用来源']:[]),...(r.raw.length!==e.count?['笔数不符']:[]),
   ...(bad.length?['轮廓或有向中线不同，第 '+bad.map(i=>i+1).join('、')+' 笔']:[])];
  record(category,label,issues.join(' / '));
 }
 if(foldPage.delete(ch)){
  const slots=e.sequence.flatMap(([feature],i)=>feature.startsWith('横折')?[i]:[]);
  if(slots.length){
   const automatic=build(c.automaticComponentsFor(ch));
   const standalone=build([]);
   for(const slot of slots){
    const label=ch+' 第'+(slot+1)+'笔';
    compare('首批横折逐笔',label,automatic,[slot]);
    compare('首批横折逐笔（关闭部件迁移）',label,standalone,[slot]);
   }
   pageStrokeCount+=slots.length;
  }
 }
 const folds=e.sequence.flatMap(([feature],i)=>['横折','横折钩'].includes(feature)?[i]:[]);
 if(folds.length)compare('横折（无人工模板）',ch,build([]),folds);
 const all=e.sequence.map((_,i)=>i);
 // 同一模板会被多个来源重复列出（亻 槽位的所有来源都返回共享的默认亻 模板，没有 char／slot 字段），按 sha256 去重后再审计。
 const seenTemplates=new Set();
 for(const t of c.automaticComponentsFor(ch)){
  if(t.slot===undefined||t.char===undefined&&!t.references){
   if(t.slot===undefined||seenTemplates.has(t.sha256))continue;
  }
  if(seenTemplates.has(t.sha256))continue;
  seenTemplates.add(t.sha256);
  if(t.slot!==null&&t.sourceSlot!==null&&t.sourceSlot!==undefined)continue;
  const category=t.kind?.startsWith('spliced')?'拼接':t.references&&t.kind!=='correspondence'?'派生':
   t.slot===null?'局部到整体':'整体到局部';
  const targetSlots=t.slot==null?all:skeleton(ch,models).flatMap((a,i)=>a.path.includes(ch+'['+t.slot+']')?[i]:[]);
  const generated=build([t]);
  // Compare raster-corrected finals at the same stage of production. Only
  // invoke the browser if the source was used and outlines need checking.
  if(generated.component_templates?.some(used=>used.sha256===t.sha256)&&
     targetSlots.every(i=>medianOk(generated.glyph.medians?.[i],final?.medians?.[i],generated.glyph.strokes?.[i]))&&
     targetSlots.some(i=>generated.glyph.strokes[i]!==final?.strokes[i])){
   [generated.glyph]=await transferGlyphs([generated]);
  }
  compare(category,(t.char??'默认亻')+'→'+ch,generated,targetSlots,t);
 }
 if(['回','建','盯','秉'].includes(ch)){
  const draft=ctx.read(path.join(dir,'bridges',`wenjin-${ch.codePointAt(0).toString(16)}.json`));
  if(!draft)record('人工草稿复现',ch,'缺少已确认的草稿');
  else compare('人工草稿复现',ch,generate(input,e,models,draft,null,ref),all);
 }
 if(['spliced_component','derived_component'].includes(g.type)){
  const templates=c.automaticComponentsFor(ch);
  compare(g.type+' 整字',ch,build(templates),all);
 }
}
if(foldPage.size||pageStrokeCount!==16){
 console.error('首批横折回归样本不完整', [...foldPage], pageStrokeCount);
 failures++;unexpected++;
}
console.table(Object.fromEntries(counts));
const required=['局部到整体 嚭→喜','局部到整体 嚭→否','整体到局部 喜→嚭','整体到局部 否→嚭',
 '横折（无人工模板） 贝','横折（无人工模板） 页','横折（无人工模板） 口',
 '拼接 贝→页','拼接 口→言',...['回','建','盯','秉'].map(ch=>'人工草稿复现 '+ch),'派生 车→轧','派生 轧→车','局部到整体 利→禾','派生 木→禾','派生 柑→禾'];
for(const key of required)if(!exercised.has(key)){
 console.error('缺少预期样本或模板来源',key);
 failures++;unexpected++;
}
if(ratchet)console.log('基线之外的差异',unexpected);
if(update){
 const file=new URL('./template-audit-baseline.json',import.meta.url);
 fs.writeFileSync(file,JSON.stringify(Object.fromEntries(Object.entries(collected).sort(([a],[b])=>a.localeCompare(b))),null,2)+'\n');
 console.log('已更新已知差异基线',Object.keys(collected).length,'项');
}
process.exitCode=(ratchet?unexpected:failures)?1:0;
