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
import {applyComponentBridge} from './left-ren-template.mjs';
import {hasMisassignedCrossing} from './crossing-ownership.mjs';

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
 // 模板 1：井字格（竖×横交叉区围栏，干/于/土）
 if(!draft){
  const layout=models[input.char]?.glyph;
  const slot=layout?.operator==='⿰'?layout.operandList.indexOf('十'):-1;
  const slots=slot>=0&&atoms?atoms.flatMap((atom,i)=>atom.path.includes(`${input.char}[${slot}]`)?[i]:[]):[];
  const refined=gridTemplate.apply(input,bridges,entry,result,guide,slots.length===2?{slot,slots}:null);
  if(refined){bridges=refined.bridges;preserve_bridges=refined.result.preserve_bridges;result=refined.result;if(refined.localTen){recovery=null;search=null;}}
 }
 // 模板 2：围栏（包围结构内角，口/囚/国）
 let enclosureBridges=null;
 if(!draft){
  const refined=enclosureTemplate.apply(input,bridges,entry,result);
  if(refined){bridges=refined.bridges;preserve_bridges=refined.result.preserve_bridges;result=refined.result;enclosureBridges=refined.enclosureBridges;}
 }
 // 模板 3：墙分隔（内横/竖与外框壁接触，田）
 if(!draft){
  const refined=wallSeparator.apply(input,bridges,entry,result,enclosureBridges);
  if(refined){bridges=refined.bridges;preserve_bridges=refined.result.preserve_bridges;result=refined.result;}
 }
 // 最终精化（所有模板之后）：斜桥清理
 if(!draft){
  const refined=finalCleanup.apply(input,bridges,entry,result,preserve_bridges);
  if(refined){bridges=refined.bridges;preserve_bridges=refined.preserve_bridges;result=refined.result;}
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
 const componentSlot=componentTemplate?.slot??0;
 const leftSlots=atoms?.flatMap((atom,slot)=>atom.path.includes(`${input.char}[${componentSlot}]`)?[slot]:[]);
 if(!draft&&componentTemplate&&leftSlots?.length===2){
  let reused=applyComponentBridge(input,bridges,componentTemplate,result);
  // The old whole count can hide a joined 亻 and an extra region on the right.
  if(reused&&result.raw.length===entry.count&&reused.result.raw.length!==entry.count){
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
   component_template={char:componentTemplate.char??'亿',component:componentTemplate.component??'亻',slot:componentSlot,sha256:componentTemplate.sha256};
   if(!reused.unchanged){
    bridges=reused.bridges;
    result=reused.result;
    preserve_bridges=result.preserve_bridges;
    recovery=null;search=null;searchGuide=null;
   }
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
 if(reusedRen){
  const remaining=order.filter(i=>!reusedRen.order.includes(i));
  order=order.map((_,slot)=>{
   const i=leftSlots.indexOf(slot);
   return i<0?remaining.shift():reusedRen.order[i];
  });
  for(const [i,region] of reusedRen.order.entries())reversed[region]=reusedRen.reversed[i];
 }
 if(draft&&!recovery){
  if(draft.order!==undefined){if(!Array.isArray(draft.order)||draft.order.length!==n||new Set(draft.order).size!==n||draft.order.some(i=>!Number.isInteger(i)||i<0||i>=n))throw Error('修桥草稿顺序无效');order=draft.order;}
  if(draft.reversed!==undefined){if(!Array.isArray(draft.reversed)||draft.reversed.length!==n||draft.reversed.some(v=>typeof v!=='boolean'))throw Error('修桥草稿方向无效');reversed=draft.reversed;}
  if(draft.order&&draft.reversed){const i=reasons.indexOf('uncertain_stroke_correspondence');if(i>=0)reasons.splice(i,1);}
 }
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
  ...(component_template?{component_template}:{}),
  glyph};
}
