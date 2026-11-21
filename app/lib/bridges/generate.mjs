// 主生成流程：骨架 → 提取 → 桥搜索恢复 → 井字格精化 → 围栏精化 → 对应匹配 → 输出。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {extract,endpointsFor} from '../bridge-core.mjs';
import {transferBi} from '../../../scripts/radical-transfer-validation/run.mjs';
import {distance,bounds,fit,cloudCost,resample,strokeOrderRules,defaultReversed} from './shared.mjs';
import {skeleton} from './skeleton.mjs';
import {recoverBridge} from './recovery.mjs';
import * as gridTemplate from './grid-template.mjs';
import * as enclosureTemplate from './enclosure-template.mjs';
import * as wallSeparator from './wall-separator-template.mjs';
import * as finalCleanup from './final-cleanup.mjs';
import {applyVerifiedBridgeTemplate} from './verified-bridge-template.mjs';
import {applyComponentBridge,outerContour} from './left-ren-template.mjs';
import {componentScope,refineScope} from './component-scope.mjs';
import {hasMisassignedCrossing} from './crossing-ownership.mjs';
import {applyThreeWayCrossing} from './three-way-crossing.mjs';
import {applyDerivedTemplate} from './derived-template.mjs';
import {applyFallingHook} from './falling-hook-template.mjs';
import {applyPixelPatches} from '../../../scripts/technical-validation/pixel-patches.mjs';

function refineTemplates(input,bridges,entry,result,guide){
 const junction=applyThreeWayCrossing(input,bridges,entry,guide);
 if(junction)return {bridges:junction.bridges,result:{...junction.result,bridges:junction.bridges}};
 const grid=gridTemplate.apply(input,bridges,entry,result,guide);
 if(grid){bridges=grid.bridges;result=grid.result;}
 const enclosure=enclosureTemplate.apply(input,bridges,entry);
 if(enclosure?.openFrame)return {bridges:enclosure.bridges,result:{...enclosure.result,bridges:enclosure.bridges}};
 if(enclosure){bridges=enclosure.bridges;result=enclosure.result;}
 const wall=wallSeparator.apply(input,bridges,entry,result,enclosure?.enclosureBridges);
 if(wall){bridges=wall.bridges;result=wall.result;}
 const cleaned=finalCleanup.apply(input,bridges,entry,result,result.preserve_bridges);
 if(cleaned){bridges=cleaned.bridges;result=cleaned.result;}
 const fallingHook=applyFallingHook(input,bridges,entry);
 if(fallingHook){bridges=fallingHook.bridges;result=fallingHook.result;}
 return {bridges,result:{...result,bridges}};
}

export function generate(input,entry,models,draft=null,template=null,reference=null,componentTemplate=null){
 input={...input,cap_precision:draft?.cap_precision||'native',cut_style:draft?.cut_style||'straight'};
 if(!['straight','rounded'].includes(input.cut_style))throw Error('切口样式无效');
 let bridges=endpointsFor(input).bridges,transfer=null;
 const reasons=[];
 if(draft){if(draft.hash!==input.hash)throw Error('修桥草稿来源已变化');bridges=draft.bridges;}
 else if(template&&models[input.char]?.glyph.operandList?.at(-1)==='必'){
  transfer=transferBi(input,template);
  if(transfer.strokes){
   const keys=new Set(tool.svg.convertSVGPathToPaths(transfer.outline).flat().flatMap(s=>[s.start.join(','),s.end.join(',')]));
   bridges=[...bridges.filter(b=>b.every(p=>!keys.has(p.join(',')))),...transfer.bridges];
  }
  reasons.push(...transfer.flags);
 }
 let preserve_bridges=draft?.preserve_bridges||[],result=extract({...input,preserve_bridges},bridges),recovery=null,search=null,searchGuide=null;
 preserve_bridges=result.preserve_bridges;
 let atoms=null,guide=[];
 try{
  atoms=skeleton(input.char,models);
  if(atoms.length!==entry.count||atoms.some((a,i)=>a.feature!==entry.sequence[i][0]))throw Error('Skeleton sequence mismatch');
  const target=bounds(tool.svg.convertSVGPathToPaths(input.path).flat().flatMap(s=>[s.start,s.end])),box=bounds(atoms.flatMap(a=>a.points));
  guide=atoms.map(a=>fit(a.points,box,[target[0],target[3],target[2],target[1]]));
 }catch(e){reasons.push('skeleton_layout_failed');atoms=null;}
 // 桥搜索恢复（笔数不符时）
 if(result.raw.length!==entry.count&&draft?.auto_recovery!==false){
  const referenceUsable=reference&&reference.medians.length===entry.count;
  if(referenceUsable||guide.length===entry.count){
   searchGuide=referenceUsable?'reference':'skeleton';
   search=recoverBridge(input,bridges,reference,entry.count,preserve_bridges,referenceUsable?null:guide);recovery=search?.resolved?search:null;
   if(recovery){
    try{extract({...input,preserve_bridges:recovery.preserve_bridges},recovery.bridges);}
    catch{recovery=null;search={...search,resolved:false,reason:'recovery_extraction_failed'};}
   }
   if(recovery){bridges=recovery.bridges;preserve_bridges=recovery.preserve_bridges;result=extract({...input,preserve_bridges},bridges);preserve_bridges=result.preserve_bridges;}
  }
 }
 const layout=models[input.char]?.glyph;
 if(!draft&&layout?.operator==='⿰'&&atoms){
  const needsLocalRecovery=result.log.some(l=>l.cls==='error');
  const outers=[outerContour(input,0),outerContour(input,1)];
  const scopes=outers.map((outer,slot)=>componentScope(input,outer,outers[1-slot]));
  const overlap=scopes[0]&&scopes[1]&&scopes[0].input.contours.some(path=>scopes[1].input.contours.includes(path));
  for(const [slot] of layout.operandList.entries()){
   const scope=overlap?null:scopes[slot];
   const slots=atoms.flatMap((atom,i)=>atom.path.includes(`${input.char}[${slot}]`)?[i]:[]);
   if(!scope||!slots.length)continue;
   const refined=refineScope(input,scope,bridges,slots.map(i=>entry.sequence[i]),slots.map(i=>guide[i]),
     (local,localBridges,localEntry,localResult,localGuide)=>{
      const refined=refineTemplates(local,localBridges,localEntry,localResult,localGuide).result;
      if(refined.raw.length===localEntry.count&&refined.medians.every(Boolean)&&!refined.log.some(l=>l.cls==='error'))return refined;
      if(!needsLocalRecovery)return refined;
      const localReference=reference?.medians.length===entry.count?{medians:slots.map(i=>reference.medians[i])}:null;
      const repaired=recoverBridge(local,localBridges,localReference,localEntry.count,localResult.preserve_bridges,localReference?null:localGuide);
      return repaired?.resolved?{...extract(local,repaired.bridges),bridges:repaired.bridges}:refined;
     });
   if(refined){
    bridges=refined.bridges;preserve_bridges=refined.preserve_bridges;result=refined;
    recovery=null;search=null;
   }
  }
 }else if(!draft){
  const refined=refineTemplates(input,bridges,entry,result,guide);
  bridges=refined.bridges;preserve_bridges=refined.result.preserve_bridges;result=refined.result;
 }
 if(!draft){
  const corrected=applyVerifiedBridgeTemplate(input,bridges);
  if(corrected){
   bridges=corrected;
   result=extract(input,bridges);
   preserve_bridges=result.preserve_bridges;
   recovery=null;
  }
 }
 let component_template, reusedRen;
 const componentTemplateInput=componentTemplate;
 const appliedComponents=[];
 const usedSlots=new Set();
 for(const selectedTemplate of (Array.isArray(componentTemplate)?componentTemplate:[componentTemplate])){
 if(selectedTemplate?.references)continue;
 componentTemplate=selectedTemplate;
 const componentSlot=componentTemplate?.slot===null?null:componentTemplate?.slot??0;
 const leftSlots=atoms?.flatMap((atom,slot)=>componentSlot===null||atom.path.includes(`${input.char}[${componentSlot}]`)?[slot]:[]);
 if(!draft&&componentTemplate&&!usedSlots.has(componentSlot)&&leftSlots?.length===componentTemplate.medians.length){
  let reused=applyComponentBridge(input,bridges,componentTemplate,result);
  // Repair the remaining segmentation while protecting the transferred component.
  if(reused&&reused.result.raw.length!==entry.count){
   const ref=reference?.medians.length===entry.count?reference:null;
   const repaired=recoverBridge(input,reused.bridges,ref,entry.count,reused.result.preserve_bridges,ref?null:guide,reused.protectedPoints);
   if(repaired?.resolved){
    const fixed=extract(input,repaired.bridges);
    const matched=applyComponentBridge(input,repaired.bridges,componentTemplate,fixed);
    if(matched)reused={...matched,unchanged:false};
   }
  }
  if(reused&&leftSlots.every(slot=>slot<reused.result.raw.length)){
   reusedRen=reused;
   component_template={char:componentTemplate.char??'亿',component:componentTemplate.component??'亻',sourceSlot:componentTemplate.sourceSlot,slot:componentSlot,sha256:componentTemplate.sha256};
   if(!reused.unchanged){
    bridges=reused.bridges;
    result=reused.result;
    preserve_bridges=result.preserve_bridges;
    recovery=null;search=null;searchGuide=null;
   }
  }
 }
 if(reusedRen){appliedComponents.push({template:componentTemplate,slots:leftSlots});usedSlots.add(componentSlot);reusedRen=null;}
 }
 if(appliedComponents.length&&layout?.operator==='⿰'&&result.raw.length!==entry.count){
  const outers=[outerContour(input,0),outerContour(input,1)];
  for(const slot of [0,1]){
   if(usedSlots.has(slot))continue;
   const scope=componentScope(input,outers[slot],outers[1-slot]);
   const slots=atoms.flatMap((atom,i)=>atom.path.includes(`${input.char}[${slot}]`)?[i]:[]);
   if(!scope||!slots.length)continue;
   const refined=refineScope(input,scope,bridges,slots.map(i=>entry.sequence[i]),slots.map(i=>guide[i]),
    (local,cuts,localEntry,localResult,localGuide)=>{
     if(localResult.raw.length===localEntry.count)return {...localResult,bridges:cuts};
     const repaired=recoverBridge(local,cuts,null,localEntry.count,localResult.preserve_bridges,localGuide);
     return repaired?.resolved?{...extract(local,repaired.bridges),bridges:repaired.bridges}:{...localResult,bridges:cuts};
    });
   if(refined){bridges=refined.bridges;result=refined;preserve_bridges=refined.preserve_bridges;recovery=null;search=null;}
  }
 }
 let derived=null;
 if(!draft&&atoms){
  const sources=Array.isArray(componentTemplateInput)?componentTemplateInput:[componentTemplateInput];
  for(const template of sources){
   if(!template?.references)continue;
   const fitted=applyDerivedTemplate(input,result,bridges,template,guide,entry.sequence);
   if(!fitted)continue;
   derived={...fitted,template};
   ({result,bridges}=derived);
   preserve_bridges=result.preserve_bridges;
   recovery=null;search=null;
   component_template={char:template.char,component:template.component,slot:null,sourceSlot:null,sha256:template.sha256,kind:'derived'};
   break;
  }
 }
 const n=result.raw.length;
 let order=Array.from({length:n},(_,i)=>i),reversed=Array(n).fill(false),scores=[];
 if(n!==entry.count)reasons.push('stroke_count_mismatch');
 if(result.medians.some(m=>!m))reasons.push('median_failed');
 if(result.log.some(l=>l.cls==='error'))reasons.push('extraction_error');
 let referenceMatch=null;
 if(atoms){
  if(n===entry.count&&result.medians.every(Boolean)){
   const cost=guide.map(a=>result.medians.map(b=>cloudCost(a,b)));
   order=[...new tool.Hungarian(cost.map(r=>r.map(v=>-v))).x_match];
   scores=order.map((j,i)=>cost[i][j]);
   for(let i=0;i<n;i++){const j=order[i];reversed[j]=defaultReversed(entry.sequence[i][0],result.medians[j],guide[i]);}
   if(Math.max(...scores)>96)reasons.push('uncertain_stroke_correspondence');
   if(!draft?.order&&reference?.medians.length===n){
    const target=bounds(tool.svg.convertSVGPathToPaths(input.path).flat().flatMap(s=>[s.start,s.end]));
    const referenceGuide=reference.medians.map(m=>resample(fit(m,bounds(reference.medians.flat()),target))),cost=referenceGuide.map(a=>result.medians.map(b=>cloudCost(a,resample(b))));
    const referenceOrder=[...new tool.Hungarian(cost.map(r=>r.map(v=>-v))).x_match],referenceScores=referenceOrder.map((j,i)=>cost[i][j]);
    if(Math.max(...scores)>96&&Math.max(...referenceScores)<=96){
     guide=referenceGuide;order=referenceOrder;scores=referenceScores;referenceMatch={source:'makemeahanzi-medians',sha256:reference.sha256,role:'correspondence',scores};
     for(let i=0;i<n;i++){const j=order[i];reversed[j]=defaultReversed(entry.sequence[i][0],result.medians[j],guide[i]);}
     const index=reasons.indexOf('uncertain_stroke_correspondence');if(index>=0)reasons.splice(index,1);
    }
   }
  }
 }
 if(recovery&&!referenceMatch){
  guide=recovery.guide;order=recovery.order;scores=recovery.scores;
  for(let i=0;i<n;i++){const j=order[i];reversed[j]=defaultReversed(entry.sequence[i][0],result.medians[j],guide[i]);}
  const index=reasons.indexOf('uncertain_stroke_correspondence');if(index>=0)reasons.splice(index,1);
  if(Math.max(...scores)>128)reasons.push('uncertain_stroke_correspondence');
 }
 for(const applied of appliedComponents){
  const reusedRen=applyComponentBridge(input,bridges,applied.template,result);
  if(!reusedRen)continue;
  const leftSlots=applied.slots;
  const remaining=order.filter(i=>!reusedRen.order.includes(i));
  order=order.map((_,slot)=>{
   const i=leftSlots.indexOf(slot);
   return i<0?remaining.shift():reusedRen.order[i];
  });
  for(const [i,region] of reusedRen.order.entries())reversed[region]=reusedRen.reversed[i];
 }
 if(derived){
  ({guide,order,scores}=derived);
  const referenced=new Set(derived.template.references.map(ref=>ref.target));
  for(const [slot,region] of order.entries())reversed[region]=referenced.has(slot)?derived.reversed[slot]:
   defaultReversed(entry.sequence[slot][0],result.medians[region],guide[slot]);
  const uncertain=reasons.indexOf('uncertain_stroke_correspondence');
  if(uncertain>=0)reasons.splice(uncertain,1);
 }
 if(draft&&!recovery){
  if(draft.order!==undefined){if(!Array.isArray(draft.order)||draft.order.length!==n||new Set(draft.order).size!==n||draft.order.some(i=>!Number.isInteger(i)||i<0||i>=n))throw Error('修桥草稿顺序无效');order=draft.order;}
  if(draft.reversed!==undefined){if(!Array.isArray(draft.reversed)||draft.reversed.length!==n||draft.reversed.some(v=>typeof v!=='boolean'))throw Error('修桥草稿方向无效');reversed=draft.reversed;}
  if(draft.order&&draft.reversed){const i=reasons.indexOf('uncertain_stroke_correspondence');if(i>=0)reasons.splice(i,1);}
 }
 const pixel_patches=!recovery&&draft?.pixel_patches||[];
 result.strokes=applyPixelPatches(pixel_patches.length?result.raw:result.strokes,pixel_patches);
 const glyph={char:input.char,strokes:order.map(i=>result.strokes[i]),
  medians:order.map(i=>result.medians[i]&&(reversed[i]?[...result.medians[i]].reverse():result.medians[i]))};
 if(hasMisassignedCrossing(glyph,entry.sequence))reasons.push('crossing_misassigned');
 return {...input,...result,preserve_bridges,expected_count:entry.count,code:entry.code,sequence:entry.sequence,guide,bridges,order,reversed,scores,
  stroke_order_policy:{id:'zh-cn-default-v3',rules:strokeOrderRules,sequence_source:'hanzi-chai',manual_override:!!(draft?.order&&draft?.reversed)&&!recovery},
  ...(recovery&&draft?{recovery_from_draft:draft.updated_at||null}:{}),
  reference:search
   ?searchGuide==='reference'
    ?{source:'makemeahanzi-medians',sha256:reference.sha256,role:'bridge_search',resolved:search.resolved,score:search.score,attempts:search.attempts,...(search.reason?{reason:search.reason}:{})}
    :{source:'hanzi-chai-skeleton',role:'bridge_search',resolved:search.resolved,score:search.score,attempts:search.attempts,...(search.reason?{reason:search.reason}:{})}
   :draft?.reference||referenceMatch,
  reasons:[...new Set(reasons)],review:'pending',status:reasons.length?'needs_review':'awaiting_geometry',method:recovery?(searchGuide==='reference'?'median_guided_bridge':'skeleton_guided_bridge'):draft?'saved_bridges':transfer?.strokes?'component_bridge_transfer':referenceMatch?'median_guided_correspondence':'native_vector',
  ...(pixel_patches.length?{pixel_patches}:{}),
  ...(component_template?{component_template,component_templates:[...(derived?[component_template]:[]),...appliedComponents.map(({template})=>({
   char:template.char,component:template.component,sourceSlot:template.sourceSlot,slot:template.slot,sha256:template.sha256
  }))]}:{}),
  glyph};
}
