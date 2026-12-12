import {recoverNeighbourSlots} from './enclosure-neighbours.mjs';
import {conventionChecks} from '../conventions.mjs';
import {cornerRepairPairs, CORNER_REPAIR_VERSION} from './corner-convention-repair.mjs';
import {constructCornerCuts, CORNER_CONSTRUCTION_VERSION} from './corner-construction.mjs';
import {applyExtraEndpoints} from '../bridge-core.mjs';
import {measure, rasterize} from '../../../scripts/technical-validation/raster-node.mjs';
import {BLOCKING} from './acceptance-judgment.mjs';
import {repairFoldNeighbours} from './fold-neighbors.mjs';
import {centerFallingTurn} from './fold-contour-cuts.mjs';
import {pairedFrameRecovery,frameSlotsMatch,recoverPiercedFoldRows} from './crossing-frame.mjs';
import {repairCompoundCrossing} from './compound-crossing.mjs';
import {birdShoulders,applyBirdShoulders,birdStrokeSlots} from './short-tailed-bird.mjs';
import {horizontalMedian} from './horizontal-median.mjs';
import {restoreBranchContact,restoreHookContact,restoreDividedFrame,restorePiercedFrame} from './stroke-contacts.mjs';
import {restoreCrossingRectangles,repairCrossingFromOutline,DEFERRED} from './crossing-rectangle.mjs';
import {proposeCrossingBands,bandOwnedBy,containsPoint,crossingBandsRecord,junctionWedgeCuts,serifJunctionCuts,trimSerifJog,recoveryMode,needsCrossingRecovery,acceptsCrossingRecovery} from './crossing-bands.mjs';
import {orientationPenalty,foldPenalty} from './stroke-geometry.mjs';
import {repairRectangularCounters,repairStackedCounters} from './rectangular-counter.mjs';
import {recoverOperandCounts} from './operand-counts.mjs';
import {restoreStackedFrame} from './stacked-frame.mjs';
import {compareCorrespondence,refineLocalCuts,undirectedTrajectory} from './local-cut-repair.mjs';
import {proposeEnclosureCornerCuts,enclosureCornerCandidates,hasFoldedEnclosure,cornerProbes} from './enclosure-corner-cuts.mjs';
import {refineCorrespondence,refineComponentSlots,repairCorrespondence} from './stroke-correspondence.mjs';
// 主生成流程：骨架 → 提取 → 桥搜索恢复 → 井字格精化 → 围栏精化 → 对应匹配 → 输出。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {hasRetracedSeam,inkDifference} from './ink-coverage.mjs';
import {fillJunctionFaces,singleStrokeTriangles} from './junction-faces.mjs';
import {extract,endpointsFor,mediansFor} from '../bridge-core.mjs';
import {transferBi} from '../../../scripts/radical-transfer-validation/run.mjs';
import {distance,bounds,fit,cloudCost,resample,bridgeKey,strokeOrderRules,defaultReversed,reconcileReversed,sameDirection} from './shared.mjs';
import {skeleton} from './skeleton.mjs';
import {recoverContours} from './contour-recovery.mjs';
import {recoverBridge} from './recovery.mjs';
import {recoverLocalCount, slotCountReport, slotOfRegions} from './local-count-recovery.mjs';
import * as gridTemplate from './grid-template.mjs';
import * as enclosureTemplate from './enclosure-template.mjs';
import * as wallSeparator from './wall-separator-template.mjs';
import * as finalCleanup from './final-cleanup.mjs';
import {applyVerifiedBridgeTemplate} from './verified-bridge-template.mjs';
import {applyComponentBridge,outerContour,withMedians} from './left-ren-template.mjs';
import {operandStrokes, resolveOperandPath} from './operand-scope.mjs';
import {shoulderInstances,refineShoulders,shoulderChecks,recoverShoulderSeam} from './ren-shoulder-apply.mjs';
import {OUTLINE_MEDIAN_VERSION,outlineMedianForStroke,outlineMedian} from './outline-median.mjs';
import {componentScope,refineScope} from './component-scope.mjs';
import {hasMisassignedCrossing,misplacedCrossing} from './crossing-ownership.mjs';
import {applyThreeWayCrossing} from './three-way-crossing.mjs';
import {applyDerivedTemplate} from './derived-template.mjs';
import {repairCrossingGroup} from './crossing-group.mjs';
import {refineHorizontalFolds,isHorizontalTurn,refineNativeTurnGroups,recoverFoldComponents,recoverMultipleFolds} from './horizontal-fold-template.mjs';
import {recoverFoldMedian} from './fold-median.mjs';
import {acuteFoldMedian,foldApproachDefect,foldLegsTriggered} from './acute-fold-median.mjs';
import {applyFallingHook} from './falling-hook-template.mjs';
import {applyPixelPatches} from '../../../scripts/technical-validation/pixel-patches.mjs';
import {nativeCutRepair, shapeViolations, priorViolations} from './native-cut-repair.mjs';
import {directionRepair,directionRepairEnabled} from './direction-repair.mjs';
import {junctionOwnerRepair, junctionPairRepair, projectedCutRepair} from './junction-guards.mjs';
const TWO_OPERAND = new Set(['⿰', '⿱', '⿸', '⿺', '⿿']);
import {strokeCoverage, pullMedianByCoverage, MEDIAN_PIXEL_COVERAGE} from './median-coverage.mjs';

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

const outlineSegments=path=>tool.svg.convertSVGPathToPaths(path)
 .map(p=>tool.svg.getPolygonApproximation(p,8)).flat().flatMap((poly,k,arr)=>k?[[arr[k-1],poly]]:[]);
const snapToOutline=(points,segments)=>points.map((pt,i)=>{
 const prev=points[Math.max(0,i-1)],next=points[Math.min(points.length-1,i+1)];
 let tx=next[0]-prev[0],ty=next[1]-prev[1];const norm=Math.hypot(tx,ty)||1;tx/=norm;ty/=norm;
 const px=-ty,py=tx,R=160;
 const distance=side=>{
  let best=Infinity;
  for(const [a,b] of segments){
   const ex=b[0]-a[0],ey=b[1]-a[1],den=px*ey-py*ex;
   if(Math.abs(den)<1e-9)continue;
   const t=((a[0]-pt[0])*ey-(a[1]-pt[1])*ex)/den;
   if(t*side<=0||Math.abs(t)>R)continue;
   const u=((a[0]-pt[0])*py-(a[1]-pt[1])*px)/den;
   if(u<0||u>1)continue;
   if(Math.abs(t)<best)best=Math.abs(t);
  }
  return best===Infinity?null:best;
 };
 const dPos=distance(1),dNeg=distance(-1);
 if(dPos==null||dNeg==null)return [...pt];
 const shift=Math.max(-40,Math.min(40,(dPos-dNeg)/2));
 return [pt[0]+px*shift,pt[1]+py*shift];
});

// 区域轮廓上离中线最远的点到中线的距离：粗略表示加粗中线盖不住的墨迹（龙 的竖弯钩上部斜段等）。
function coverageGap(path,median){
 if(!median?.length)return 0;
 const points=tool.svg.convertSVGPathToPaths(path).flat().flatMap(s=>{
  if(!s.control)return [s.start];
  return Array.from({length:8},(_,k)=>{const t=k/8,u=1-t;return [u*u*s.start[0]+2*u*t*s.control[0]+t*t*s.end[0],u*u*s.start[1]+2*u*t*s.control[1]+t*t*s.end[1]];});
 });
 const toSegment=(p,a,b)=>{const dx=b[0]-a[0],dy=b[1]-a[1],L=dx*dx+dy*dy||1;const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/L));return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);};
 let worst=0;
 for(const p of points){let best=Infinity;for(let k=1;k<median.length;k++){const d=toSegment(p,median[k-1],median[k]);if(d<best)best=d;if(!best)break;}if(best>worst)worst=best;}
 return worst;
}
// 已由整部件模板核对过的折笔，恢复重跑仍须覆盖折前、折后及收笔。
function losesVerifiedFold(first,second,entry){
 if(first.reasons.length||!first.component_templates?.some(t=>t.slot===null&&t.folded_contour)||first.raw.length!==entry.count)return false;
 return entry.sequence.some(([feature],slot)=>{
  if(!isHorizontalTurn(feature))return false;
  const line=first.glyph.medians[slot];
  if(!line?.length)return false;
  return resample(line).some(p=>containsPoint(first.glyph.strokes[slot],p)&&!containsPoint(second.glyph.strokes[slot],p));
 });
}

// 两遍生成：先按原流程；结果需要恢复（见 needsCrossingRecovery）时打开恢复开关重跑一遍，两遍里取合格的那个。
// 草稿路径切分由草稿决定，只跑一遍。
export function generate(input,entry,models,draft=null,template=null,reference=null,componentTemplate=null,gridSeed=null,allowLocalRepair=true){
 // 服务向每个字传入已确认的必模板，仅实际迁移时才参与生成路径选择。
 const biTemplate=models[input.char]?.glyph.operandList?.at(-1)==='必'?template:null;
 const args=[entry,models,draft,biTemplate,reference,componentTemplate];
 const neighbours=out=>recoverNeighbourSlots(input,entry,out,
  cuts=>generateWithCrossings(input,...args,cuts,allowLocalRepair),
  ()=>input.deep_recovery&&input.semantic_recovery?out:generateWithCrossings({...input,deep_recovery:true,semantic_recovery:true},...args,gridSeed,allowLocalRepair));
 const out=neighbours(generateWithCrossings(input,...args,gridSeed,allowLocalRepair));
 // 折笔中线在整字定稿前最后再处理一遍（OpenSpec measure-fold-median-legs-from-region D2′）：generateOnce 里的折笔循环在交叉修复、肩部接缝、模板与重试之前，
 // 这些步骤会用新提取的中线重建结果；收尾这一遍只对到不了笔尖（撇折）或带折笔缺陷（横撇）的笔跑同一套规则，已到笔尖的不再动。
 // 逐笔中线按轮廓量（OpenSpec recompute-medians-from-outline D2）在 generateOnce 的定稿处生效（outlineMedianPass）：模板中线、各守卫的比较与
 // 追踪中线才是同一套。新规则开启时这里的折笔收尾不做（foldMedianPass 里判），OUTLINE_MEDIANS=off 时反过来。
 const foldPass=result=>foldMedianPass(result,entry,draft);
 if(draft||gridSeed||!allowLocalRepair||biTemplate)return foldPass(out);
 // 嵌套守卫（OpenSpec nested-operand-templates D9）：套上嵌套模板或 ⿰ 范围重取的字，再跑一遍不带这些的默认路径（⿰ 槽位模板照旧、范围不重取），
 // 逐笔违例分（名形旗标、同部件先验不符、对应不确定）严格下降才让出；持平或更差留在带模板的结果上。试跑与草稿路径不做。
 const nestedGuard=result=>{
  const adopted=(result?.component_templates??[]).filter(t=>Array.isArray(t.path)||t.scope);
  if(!adopted.length||input.scope_rescue===false)return result;
  const plainInput={...input,scope_rescue:false};
  const plainNeighbours=o=>recoverNeighbourSlots(plainInput,entry,o,
   cuts=>generateWithCrossings(plainInput,...args,cuts,allowLocalRepair),
   ()=>plainInput.deep_recovery&&plainInput.semantic_recovery?o:generateWithCrossings({...plainInput,deep_recovery:true,semantic_recovery:true},...args,gridSeed,allowLocalRepair));
  const kept=(Array.isArray(componentTemplate)?componentTemplate:[componentTemplate]).filter(t=>t&&!Array.isArray(t.slot));
  const plain=plainNeighbours(generateWithCrossings(plainInput,entry,models,draft,biTemplate,reference,kept.length?kept:null,gridSeed,allowLocalRepair));
  // 违例分：名形旗标＋同部件先验不符＋对应不确定；平分时比各笔中线到参考中线（makemeahanzi）的云距离之和。
  const score=r=>{if(!r?.glyph?.medians?.length)return [Infinity,Infinity];let s=shapeViolations(entry.sequence,r.glyph);const p=priorViolations({char:input.char,glyph:r.glyph,sequence:entry.sequence,models,outline:input.path,guide:r.guide});if(p)s+=p;if(r.reasons?.includes('uncertain_stroke_correspondence'))s+=1;
   const ref=reference?.medians.length===entry.count?r.glyph.medians.reduce((sum,m,i)=>m?.length>1&&reference.medians[i]?.length>1?sum+cloudCost(resample(m),resample(reference.medians[i])):sum,0):Infinity;return [s,ref];};
  // 结构项：后加长桥替换掉原生短切刀的处数（draft-diff 的「替换原生短切刀」：共用端点、|原生| ≤ |后加|/2.5），交点守卫认它是缺陷，并入违例分；
  // 操作数之外的笔与不带模板时的中线偏差（套模板只能动操作数自己的笔，其余笔被桥搜索带偏超过 40 记下来）。
  const native=endpointsFor({...input,cap_precision:'native',cut_style:'straight'}).bridges;
  const present=r=>new Set(r.bridges.map(bridgeKey));
  const replaced=r=>{const have=present(r);return native.filter(n=>!have.has(bridgeKey(n))&&r.bridges.some(b=>distance(...b)>=distance(...n)*2.5&&b.some(p=>n.some(q=>distance(p,q)<1.5)))).length;};
  const operandStrokesOf=t=>{let nodes=null;try{nodes=skeleton(input.char,models);}catch{return new Set();}
   return new Set(Array.isArray(t.path)?operandStrokes(nodes,input.char,{path:t.path,...resolveOperandPath(models,input.char,t.path)})
    :t.slot==null?nodes.map((_,i)=>i):nodes.flatMap((atom,i)=>atom.path.includes(`${input.char}[${t.slot}]`)?[i]:[]));};
  const outside=new Set(adopted.flatMap(t=>[...operandStrokesOf(t)]));
  const moved=(r,p)=>entry.sequence.some((_,i)=>!outside.has(i)&&r.glyph.medians[i]?.length>1&&p.glyph.medians[i]?.length>1&&(()=>{const x=resample(r.glyph.medians[i]),y=resample(p.glyph.medians[i]);return Math.max(...x.map(a=>Math.min(...y.map(b=>distance(a,b)))),...y.map(a=>Math.min(...x.map(b=>distance(a,b)))))>40;})())?1:0;
  // 结构项并入违例分（每处记 1）：套模板不该以「后加长桥替换原生短切刀」为代价。操作数之外被带偏只记下来供查。
  const full=(r,p)=>{const v=score(r);return [v[0]+replaced(r),v[1],moved(r,p),replaced(r)];};
  const withTemplates=full(result,plain),without=full(plain,result);
  // 违例分（含替换原生短切刀处数）不带的严格低才让出；平分再比参考云距离（低 3% 以上）。
  // 只靠 ⿰ 补集套上的（范围没有引导线核对）再加一条：替换了原生短切刀就让出。
  const plainWins=(t,p)=>(adopted.every(x=>x.scope&&!Array.isArray(x.path))&&p[3]<t[3])||p[0]<t[0]||(p[0]===t[0]&&p[1]<t[1]*0.97);
  if(process.env.XG_DEBUG)console.error(`[nested] 套用 ${adopted.map(t=>`${t.char}→${t.component}@${Array.isArray(t.path)?t.path.join('.'):t.slot}${t.scope?'('+t.scope+')':''}`).join(' ')}：违例分 ${withTemplates[0]}（替换原生 ${withTemplates[3]}、操作数外带偏 ${withTemplates[2]}、参考云距离 ${withTemplates[1].toFixed(0)}），不带 ${without[0]}（${without[3]}、${without[2]}、${without[1].toFixed(0)}）`);
  const {scope_rescue,...rest}=plain;
  return plainWins(withTemplates,without)?{...rest,nested_fallback:{from:adopted.map(t=>t.sha256),score:[withTemplates,without]}}:result;
 };
 const guarded=nestedGuard(out);
 const repaired=process.env.CONVENTION_REPAIR==='off'?guarded:conventionRepair(input,entry,models,draft,biTemplate,reference,componentTemplate,gridSeed,allowLocalRepair,neighbours,guarded);
 // 守卫②（OpenSpec keep-native-cuts-and-stroke-direction）：对应完成后，方向语义明确的笔名与有向中线主方向相反的笔翻转方向（中线倒序、区域方向取反），
 // 只在矛盾消失、相邻笔先验不变差、名形违例不增加时采用；DIRECTION_REPAIR=off 关闭。
 const directionGuard=result=>directionRepairEnabled()&&result?.glyph?.medians?.length?directionRepair({input,entry,out:result,models}):result;
 // 交点守卫（OpenSpec complete-stroke-junction-cuts）：①′ 亻肩三角的肩块归竖（junction_owner_repair）、②′ L 角补原生端点对并删折角切刀（junction_pair_repair）、③′ 跨切刀交点的长桥去桥并投影竖刀（projected_cut_repair）；重切同守卫①走草稿路径。
 const junctionGuard=result=>{
  if(!result?.bridges?.length||result.glyph?.medians?.length!==entry.count)return result;
  const {endpoints,bridges:native}=endpointsFor({...input,cap_precision:'native',cut_style:'straight'});
  const extractWith={extract:set=>extract({...input,cap_precision:'native',cut_style:'straight'},set)};
  const countOf=set=>{const r=extractWith.extract(set);return r.log.some(l=>l.cls==='error')?-1:r.raw.length;};
  const rerun=(bridges,inp=input)=>neighbours(generateWithCrossings(inp,entry,models,{hash:inp.hash,bridges,preserve_bridges:[]},biTemplate,reference,null,gridSeed,allowLocalRepair));
  const common={input,entry,models,native,rerun,reference,structural:(a,b)=>structuralOk(a,b,entry),raster:trial=>rasterGateOk(trial,input),containsPoint};
  let current=result;
  if(process.env.JUNCTION_OWNER_REPAIR!=='off')current=junctionOwnerRepair({...common,out:current,countOf});
  // ②′ L 角补原生端点对、删同一折笔折角处的切刀（junction_pair_repair）。
  if(process.env.JUNCTION_PAIR_REPAIR!=='off')current=junctionPairRepair({...common,out:current,endpoints,extractWith});
  // ③′ 跨切刀交点的长桥：去长桥，竖类笔顶仍带别笔时投影成竖刀（projected_cut_repair）。
  if(process.env.PROJECTED_CUT_REPAIR!=='off')current=projectedCutRepair({...common,out:current});
  // 守卫采用的结果来自重切，log 是那次重切的；原结果里的模板失败记录等 info 条目补回来（按 message 去重）。
  if(current!==result){const seen=new Set((current.log??[]).map(l=>l.message));current={...current,log:[...(current.log??[]),...(result.log??[]).filter(l=>!seen.has(l.message))]};}
  return directionGuard(current);
 };
 // 守卫①（OpenSpec keep-native-cuts-and-stroke-direction）：默认路径结果里共用了被弃原生切刀端点的后加桥，逐处换回原生切刀、按草稿路径重切并照常对应，
 // 只在结构合格、栅格门禁通过且逐笔违例分（名形旗标、同部件先验笔长不符）严格下降时采用；NATIVE_CUT_REPAIR=off 关闭。
 if(process.env.NATIVE_CUT_REPAIR==='off')return foldPass(junctionGuard(repaired));
 // 切法真由部件模板接管的槽位（component_template：桥迁移采用的那个）由人工确认的来源保证：试切走草稿路径会丢掉模板记录，改动了这些槽位的笔画就不是最小修复，
 // 不采用；采用时把模板记录带过去。只借了有向中线作引导线的槽位对应模板（component_templates 里 kind 为 slot_correspondence 的）不在此列。
 const templateSlots=[repaired.component_template].filter(Boolean).map(t=>t.slot);
 let protectedStrokes=null;
 if(templateSlots.length){
  let atoms=null;
  try{atoms=skeleton(input.char,models);}catch{atoms=null;}
  if(!atoms)return junctionGuard(repaired);
  protectedStrokes=new Set(templateSlots.includes(null)?entry.sequence.map((_,i)=>i+1):templateSlots.flatMap(slot=>atoms.flatMap((atom,i)=>atom.path.includes(`${input.char}[${slot}]`)?[i+1]:[])));
 }
 return foldPass(junctionGuard(nativeCutRepair({input,entry,out:repaired,models,protectedStrokes,
  rerun:bridges=>neighbours(generateWithCrossings(input,entry,models,{hash:input.hash,bridges,preserve_bridges:[]},biTemplate,reference,null,gridSeed,allowLocalRepair)),
  structural:(before,trial)=>structuralOk(before,trial,entry),raster:trial=>rasterGateOk(trial,input),
  extractWith:{native:()=>endpointsFor({...input,cap_precision:'native',cut_style:'straight'}).bridges,extract:bridges=>extract({...input,cap_precision:'native',cut_style:'straight'},bridges)}})));
}

// 折笔中线的收尾一遍：对撇折、横撇里追踪中线到不了笔尖或带折笔缺陷、且草稿没有整笔覆盖／手定端点的笔，跑 acuteFoldMedian（含两腿按区域量），
// 替换 glyph.medians；记下替换的笔号（fold_legs_repair）。FOLD_LEGS_REPAIR=off 时不做；中线按轮廓量开启时（OUTLINE_MEDIANS≠off）也不做——
// 折笔中线由 outlineMedianPass 按两腿各自量，不再走到帽中心再折回。模板接管的撇折也走这条门：模板仍决定轮廓与笔序，
// 只换到不了笔尖的中线（纠→纟 模板自己的两笔撇折就提前折回，136 个纟字套着它）。
function foldMedianPass(result,entry,draft){
 if(!result?.glyph?.medians?.length||process.env.FOLD_LEGS_REPAIR==='off'||process.env.OUTLINE_MEDIANS!=='off')return result;
 const medians=[...result.glyph.medians],repaired=[];
 entry.sequence.forEach(([feature],i)=>{
  if(!['撇折','横撇'].includes(feature)||!medians[i]||!result.glyph.strokes[i])return;
  if(draft?.median_overrides?.[i]||draft?.median_endpoints?.some(p=>p.stroke===i))return;
  if(!foldLegsTriggered(feature,result.glyph.strokes[i],medians[i]))return;
  const line=acuteFoldMedian(feature,result.glyph.strokes[i],medians[i],process.env.XG_DEBUG?m=>console.error('[fold-legs]',entry.sequence[i][0],'第',i+1,'笔',m):null);
  if(line){medians[i]=line;repaired.push(i+1);}
 });
 return repaired.length?{...result,glyph:{...result.glyph,medians},fold_legs_repair:[...new Set([...(result.fold_legs_repair??[]),...repaired])].sort((a,b)=>a-b)}:result;
}

// 逐笔中线按轮廓量（OpenSpec recompute-medians-from-outline）：在 generateOnce 的定稿处执行，每一笔的中线只用该笔的轮廓与笔名重新量出
// （横竖贴正、按腿量截面中点、拐角与接头按并笔几何、钩沿自身中心线、圆头尾巴弯到尖），替换追踪中线；部件模板接管的笔也替换
// （模板决定轮廓与笔序，中线由轮廓决定）；草稿整笔覆盖或手定端点的笔不动。替换前过门禁（见 outlineMedianForStroke）：不通过沿用原中线并记原因
// （median_notes）。必须在定稿处而不是 generate() 最外层：模板中线在 generateOnce 里参与槽位对应并直接当该槽位的中线，
// 后续的守卫、模板与重试拿到的都要是同一套中线。OUTLINE_MEDIANS=off 时不做，候选不记来源。
export function outlineMedianPass(result,entry,draft){
 if(!result?.glyph?.medians?.length||process.env.OUTLINE_MEDIANS==='off')return result;
 const medians=[...result.glyph.medians],replaced=[],notes={},log=[...(result.log??[])],witness=medians.map(()=>null);
 entry.sequence.forEach(([feature],i)=>{
  const old=medians[i],path=result.glyph.strokes?.[i];
  if(!path||!old?.length)return;
  if(draft?.median_overrides?.[i]||draft?.median_endpoints?.some(p=>p.stroke===i))return;
  const measured=outlineMedianForStroke(path,feature,old);
  // 区域鼓包见证随剖面一起算好了（缓存里）：中线解释不了自己那笔的区域＝别笔的墨被切给了它，判定只读这里的结果。
  // 候选只存判定要用的部分（鼓包、短腿、证据不足）；带与热区多边形是页面叠加用的，读取时由服务端从缓存的剖面附上，不进 data/auto
  witness[i]=measured.line?(({bulges,short})=>({bulges,short}))(measured.witness):{insufficient:measured.reason};
  if(measured.line){medians[i]=measured.line;replaced.push(i+1);}
  else{notes[i+1]=measured.reason;if(process.env.XG_DEBUG)console.error('[outline-median]',entry.sequence[i]?.[0],'第',i+1,'笔','沿用原中线：',measured.reason);}
 });
 if(replaced.length){
  log.push({cls:'info',message:`中线按轮廓重算（${OUTLINE_MEDIAN_VERSION}）：第 ${replaced.join('、')} 笔`});
  if(process.env.XG_DEBUG)console.error('[outline-median] 替换第',replaced.join('、'),'笔');
 }
 for(const [k,reason] of Object.entries(notes))log.push({cls:'info',message:`第 ${k} 笔中线沿用追踪中线（按轮廓量未通过：${reason}）`});
 for(const [i,w] of witness.entries())if(w?.bulges?.length)log.push({cls:'info',message:`第 ${i+1} 笔区域鼓包：${w.bulges.map(b=>`腿 ${b.leg} ${b.s}% ${b.side}半宽 ${b.h}（笔身 ${b.base}）`).join('；')}`});
 return {...result,glyph:{...result.glyph,medians},median_source:OUTLINE_MEDIAN_VERSION,median_replaced:replaced,median_notes:notes,stroke_witness:witness,log};
}

// 约定守卫：模板迁移后违反部件切法约定的（口、日 的竖不到顶底，艹、木 的交叉块归横）多是来源本身切得对、搬过来才坏（2026-12-06：
// 违反字里 81% 走了部件迁移，来源违反的只有 2 个）。退回不带模板的默认路径，只在它约定干净、笔数正确且不带新阻断时采用；
// 退不了（默认路径也违反或本就没用模板）再试角部补刀。
function conventionRepair(input,entry,models,draft,biTemplate,reference,componentTemplate,gridSeed,allowLocalRepair,neighbours,out){
 const violated=conventionViolations(out,input,entry,models);
 if(!violated.length)return out;
 if(!componentTemplate||!out.component_template)return cornerRepair(input,entry,models,draft,biTemplate,reference,gridSeed,allowLocalRepair,neighbours,out);
 const plain=neighbours(generateWithCrossings(input,entry,models,draft,biTemplate,reference,null,gridSeed,allowLocalRepair));
 const clean=plain&&plain.status!=='failed'&&plain.raw?.length===entry.count&&!conventionViolations(plain,input,entry,models).length
  &&!plain.reasons.some(r=>['stroke_count_mismatch','extraction_error','median_failed','crossing_misassigned'].includes(r))
  &&!plain.reasons.some(r=>BLOCKING.includes(r)&&!out.reasons.includes(r));
 if(process.env.XG_DEBUG)console.error('[conventions] template result violates',violated.map(h=>h.rule).join('|'),'→ default path',plain?.method,plain?.raw?.length,'clean',!!clean);
 // 默认路径约定干净就用它；否则留在带模板的结果上试角部补刀。
 return clean?{...plain,convention_fallback:{from:out.component_template,violated:violated.map(({stroke,rule})=>({stroke,rule}))}}
  :cornerRepair(input,entry,models,draft,biTemplate,reference,gridSeed,allowLocalRepair,neighbours,out);
}

// 角部补刀：口的左上、左下角该归竖却被横折或底横拿走时，先把角上成对的原生凹角端点连成桥补进当前桥集，按草稿路径重切并照常做对应；
// 没有可用端点对时再按约定构造切点（洞的内角顶点→外框边上的切分点，去掉把角分给别笔的旧桥）。两种都只在重切结果笔数正确、无提取错误、
// 约定命中消失、不带新阻断、栅格几何门禁通过时采用（corner-construction：构造的还要过 1024 栅格测量）。逐条候选试。
function cornerRepair(input,entry,models,draft,biTemplate,reference,gridSeed,allowLocalRepair,neighbours,out){
 const hits=conventionViolations(out,input,entry,models);
 const repairs=cornerRepairPairs(input,entry,models,out,hits);
 for(const repair of repairs){
  const trial=neighbours(generateWithCrossings(input,entry,models,{hash:input.hash,bridges:[...out.bridges,repair.bridge],preserve_bridges:[]},biTemplate,reference,null,gridSeed,allowLocalRepair));
  if(process.env.XG_DEBUG)console.error('[conventions] corner repair',repair.component,repair.rule,JSON.stringify(repair.bridge),'→',trial?.raw?.length+'/'+entry.count,'remaining',conventionViolations(trial,input,entry,models).map(h=>h.rule).join('|'));
  if(acceptsRepair(out,trial,hits,repair,input,entry,models,false))return {...trial,convention_repair:{version:CORNER_REPAIR_VERSION,kind:'native-pair',stroke:repair.stroke,rule:repair.rule,component:repair.component,bridge:repair.bridge}};
 }
 // 构造切点：只在角上没有原生端点对、部件框也没被邻笔撑大时才会给出候选。
 const built=constructCornerCuts(input,entry,models,out,hits).filter(cut=>!cut.failed);
 for(const cut of built){
  const stale=new Set((cut.stale||[]).map(bridgeKey));
  const input2=applyExtraEndpoints(input,cut.extra);
  const bridged=[...out.bridges.filter(b=>!stale.has(bridgeKey(b))),cut.bridge];
  const trial=neighbours(generateWithCrossings(input2,entry,models,{hash:input.hash,bridges:bridged,preserve_bridges:[]},biTemplate,reference,null,gridSeed,allowLocalRepair));
  if(process.env.XG_DEBUG)console.error('[conventions] corner construction',cut.component,cut.rule,JSON.stringify(cut.bridge),'stale',stale.size,'→',trial?.raw?.length+'/'+entry.count,'remaining',conventionViolations(trial,input,entry,models).map(h=>h.rule).join('|'));
  if(acceptsRepair(out,trial,hits,cut,input,entry,models,true))return {...trial,convention_repair:{version:CORNER_CONSTRUCTION_VERSION,kind:'constructed',stroke:cut.stroke,rule:cut.rule,component:cut.component,bridge:cut.bridge,extra:cut.extra,removed:[...stale].length,flared:!!cut.flared}};
 }
 return out;
}

// 重切结果的结构条件：笔数正确、无提取／中线／错切错误、不带原结果没有的阻断原因（角部补刀与守卫①共用）。
function structuralOk(out,trial,entry){
 if(!trial||trial.status==='failed'||trial.raw?.length!==entry.count)return false;
 if(trial.reasons.some(r=>['stroke_count_mismatch','extraction_error','median_failed','crossing_misassigned'].includes(r)))return false;
 return !trial.reasons.some(r=>BLOCKING.includes(r)&&!out.reasons.includes(r));
}

// 1024 栅格几何门禁：缺失／溢出 ≤3 像素，无空笔、碎片、中线出区。
function rasterGateOk(trial,input){
 let geometry=null;
 try{geometry=measure(trial.glyph.strokes,rasterize([input.path],1024),trial.glyph.medians,1024);}catch{return false;}
 return !!geometry&&geometry.missing_px<=3&&geometry.overflow_px<=3&&!geometry.empty_strokes.length&&!geometry.fragmented_strokes.length&&!geometry.strokes.some(s=>s.median_points_outside>0);
}

// 补刀结果的采用条件。tolerant（构造的切点）多两条：带衬线的角切口止于豁口，该笔的竖顶离框顶允许到 12%；并过 1024 栅格几何门禁。
function acceptsRepair(out,trial,hits,repair,input,entry,models,tolerant){
 if(!structuralOk(out,trial,entry))return false;
 const remaining=conventionViolations(trial,input,entry,models);
 if(remaining.length>=hits.length)return false;
 if(remaining.some(h=>h.component===repair.component&&h.stroke===repair.stroke&&/竖不到顶|竖不到底/.test(h.rule))){
  if(!tolerant||!repair.flared)return false;
  const again=conventionChecks({char:input.char,glyph:trial.glyph,sequence:entry.sequence,catalog:{models}}).hits.find(h=>h.component===repair.component&&h.stroke===repair.stroke&&/竖不到顶|竖不到底/.test(h.rule));
  if(process.env.XG_DEBUG)console.error('[conventions] flared re-check',again?.rule,again?.measure,again?.detail);
  if(!again||again.measure>0.12)return false;
 }
 if(tolerant&&!rasterGateOk(trial,input))return false;
 return true;
}

// 结果里高置信的约定命中（口、日 竖不到顶底，艹、木 交叉块归别笔）；口的右下角只是可疑档，不触发退回。
function conventionViolations(out,input,entry,models){
 if(!out?.glyph?.strokes?.length)return [];
 return conventionChecks({char:input.char,glyph:out.glyph,sequence:entry.sequence,catalog:{models}}).hits.filter(hit=>hit.confidence==='high');
}

function generateWithCrossings(input,entry,models,draft,template,reference,componentTemplate,gridSeed,allowLocalRepair){
 const run=()=>generateOnce(input,entry,models,draft,template,reference,componentTemplate,gridSeed,allowLocalRepair);
 const previousMode=recoveryMode.on;
 try{
 if(draft){recoveryMode.on=false;return run();}
 recoveryMode.on=false;
 const first=run();
 const native=endpointsFor({...input,cap_precision:'native',cut_style:'straight'}).bridges;
 const need=needsCrossingRecovery(input,first,native,entry);
 if(process.env.XG_DEBUG)console.error('[recover] first pass',first.method,first.raw.length,'regions reasons',first.reasons.join('|'),'need',need);
 if(!need)return first;
 recoveryMode.on=true;
 let second;
 try{second=generateOnce(input,entry,models,draft,template,reference,componentTemplate,gridSeed,allowLocalRepair);}finally{recoveryMode.on=false;}
 const ok=acceptsCrossingRecovery(input,second,native,entry,first)&&!losesVerifiedFold(first,second,entry);
 if(process.env.XG_DEBUG)console.error('[recover] second pass',second.method,second.raw.length,'regions reasons',second.reasons.join('|'),'accepted',ok);
 return ok?second:first;
 }finally{recoveryMode.on=previousMode;}
}

function generateOnce(input,entry,models,draft=null,template=null,reference=null,componentTemplate=null,gridSeed=null,allowLocalRepair=true){
 input={...input,cap_precision:draft?.cap_precision||'native',cut_style:draft?.cut_style||'straight'};
 if(!['straight','rounded'].includes(input.cut_style))throw Error('切口样式无效');
 const nativeBridges=endpointsFor(input).bridges;
 let bridges=nativeBridges,transfer=null;
 // XG_DEBUG：按阶段打印桥集相对上一步的新增（+）与移除（−），定位某条桥在哪一步出现或消失。
 let traced=null;
 const trace=stage=>{if(!process.env.XG_DEBUG)return;const now=new Set(bridges.map(bridgeKey)),before=new Set((traced||[]).map(bridgeKey)),f=b=>b.map(p=>p.map(v=>+v.toFixed(1)).join(',')).join('→'),add=bridges.filter(b=>!before.has(bridgeKey(b))),del=(traced||[]).filter(b=>!now.has(bridgeKey(b)));console.error(`[trace] ${stage}: 桥 ${bridges.length} 区 ${result.raw.length}${add.length?' +'+add.map(f).join(' '):''}${del.length?' −'+del.map(f).join(' '):''}`);traced=bridges;};
 const reasons=[];
 // 部件模板匹配失败的原因（OpenSpec complete-stroke-junction-cuts 5.1）：只记进候选 log，产物不变；匹配成功不记。
 const templateNotes=[],templateScopeFailures=new Set();
 const templateLabel=t=>`${t.char}→${t.component}@${Array.isArray(t.slot)?t.slot.join('.'):t.slot}`;
 const templateFailure=(t,notes)=>({cls:'info',message:`模板 ${templateLabel(t)} 匹配失败：`+(notes.length?notes.map(n=>`${n.stage}：${n.detail}`).join('；'):'未知阶段')});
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
 trace('原生切分');
 // 交叉带补全（OpenSpec recover-crossing-bands-before-stroke-matching）：原生侧切两侧的墨迹说明这是被穿过笔画的侧切、却缺连接桥时，
 // 在任何依赖笔数与对应的步骤之前先补齐并重切；重切后按带外四臂核对归属（横的左右臂同区、穿过的笔画上下臂同区），不合格的带不补。
 let crossing_bands=null,deferredBands=[],frameProof=null;
 if(recoveryMode.on&&!draft&&!(template&&models[input.char]?.glyph.operandList?.at(-1)==='必')){
  const proposed=proposeCrossingBands(input,nativeBridges);
  // 三叉接点的楔形归穿过的笔画（友）：去掉沿穿过笔画边缘的那条桥，与补带一起重切、一起核对。
  const wedges=[...junctionWedgeCuts(input,nativeBridges),...serifJunctionCuts(input,nativeBridges)],wedgeKeys=new Set(wedges.map(b=>b.map(p=>p.join(',')).sort().join('|')));
  const hasFrame=entry.sequence.some(([name],i)=>name==='横折'&&entry.sequence[i-1]?.[0]==='竖');
  const frame=allowLocalRepair&&!template&&!gridSeed&&!wedges.length&&hasFrame&&
   pairedFrameRecovery(input,entry,nativeBridges,proposeCrossingBands(input,nativeBridges,{slantedFrame:true}).bands);
  const rows=!frame&&allowLocalRepair&&!template&&!gridSeed&&recoverPiercedFoldRows(input,entry,nativeBridges,proposed.bands);
  if(rows){
   ({bridges,result}=rows);preserve_bridges=result.preserve_bridges;crossing_bands=proposed.bands;
  }else if(frame){
   ({bridges,result,proof:frameProof}=frame);preserve_bridges=result.preserve_bridges;crossing_bands=frameProof.bands;
  }else if(proposed.added.length||wedges.length){
   const edited=bands=>[...bridges.filter(b=>!wedgeKeys.has(b.map(p=>p.join(',')).sort().join('|'))),...bands.flatMap(b=>b.connectors)];
   const withEdits=bands=>extract({...input,preserve_bridges},edited(bands));
   let trial=withEdits(proposed.bands),owned=proposed.bands.filter(b=>bandOwnedBy(b,trial.raw,containsPoint));
   if(owned.length&&owned.length<proposed.bands.length){trial=withEdits(owned);}
   if((owned.length||!proposed.bands.length)&&owned.every(b=>bandOwnedBy(b,trial.raw,containsPoint))&&trial.raw.length<=entry.count+1&&!trial.log.some(l=>l.cls==='error')){
    bridges=edited(owned);result=trial;preserve_bridges=result.preserve_bridges;crossing_bands=owned;deferredBands=proposed.bands.filter(b=>!owned.includes(b)).map(b=>bridgeKey(b.cuts[0]));
   }
  }
 }
 trace('交叉带补全');
 let atoms=null,guide=[],directionFixed=[],manualRegions=[],orderRepaired=[];
 // 包围部件的角部（OpenSpec recover-enclosure-corner-cuts）：厂·广·尸·疒·户 的顶横与撇头连成一面时，在两个角端点间补一刀，
 // 区数不足时在两个角端点间补一刀（补后不超过笔数）；重切后用横臂、撇身、角块三个探测点核对归属，其余区域须原样。默认路径与深度路径都做；
 // 区数已对的字留给整字定稿前的换刀（见下方 enclosureCornerCandidates 处）。
 let enclosureCuts=null;
 if(!draft&&entry?.count){
  const corner=proposeEnclosureCornerCuts(input,bridges,result,entry,{preserve_bridges});
  if(corner){bridges=corner.bridges;result=corner.result;preserve_bridges=result.preserve_bridges;enclosureCuts=corner.cuts;}
 }
 trace('包围角部补刀');
 try{
  atoms=skeleton(input.char,models);
  if(atoms.length!==entry.count||atoms.some((a,i)=>a.feature!==entry.sequence[i][0]))throw Error('Skeleton sequence mismatch');
  const target=bounds(tool.svg.convertSVGPathToPaths(input.path).flat().flatMap(s=>[s.start,s.end])),box=bounds(atoms.flatMap(a=>a.points));
  guide=atoms.map(a=>fit(a.points,box,[target[0],target[3],target[2],target[1]]));
 }catch(e){reasons.push('skeleton_layout_failed');atoms=null;}
 const birdPlans=draft?[]:birdShoulders(input,atoms,nativeBridges);
 // 单人旁撇竖接缝的实例（隹肩计划槽位与普通亻），用于迁移锁定后的复核试切与最终判定。
 const shoulders=draft?[]:shoulderInstances(atoms,input.char,birdPlans);
 let shoulderReviews=[];
 let birdPaths=new Map();
 if(birdPlans.length&&!transfer){
  const cuts=applyBirdShoulders(bridges,birdPlans);
  const trial=extract(input,cuts);
  const slots=birdStrokeSlots(trial,birdPlans);
  if(slots.size===2*birdPlans.length){
   birdPaths=slots;bridges=cuts;result=trial;preserve_bridges=trial.preserve_bridges;
  }
 }
 trace('隹肩');
 const layout=models[input.char]?.glyph;
 const outers=!draft&&layout?.operator==='⿰'&&atoms
  ?[outerContour(input,0),outerContour(input,1)]:null;
 const scopes=outers?.map((outer,slot)=>componentScope(input,outer,outers[1-slot]));
 const overlap=scopes?.[0]&&scopes[1]&&scopes[0].input.contours.some(path=>scopes[1].input.contours.includes(path));
 // Connected ink can span both operands. Try all guided crossings together
 // on the native cuts before a count-only search moves either operand's cuts.
 if(scopes&&(overlap||!scopes.every(Boolean))&&result.raw.length!==entry.count){
  const grid=gridTemplate.apply(input,bridges,entry,result,guide);
  if(grid?.result.raw.length===entry.count){
   bridges=grid.bridges;result=grid.result;preserve_bridges=result.preserve_bridges;
  }
 }
 trace('井字格模板');
 // 桥搜索恢复（笔数不符时）
 if((result.raw.length!==entry.count||(input.deep_recovery&&!draft&&result.log.some(l=>l.cls==='error')))&&draft?.auto_recovery!==false){
  const referenceUsable=reference&&reference.medians.length===entry.count;
  if(referenceUsable||guide.length===entry.count){
   searchGuide=referenceUsable?'reference':'skeleton';
   search=recoverBridge(input,bridges,reference,entry.count,preserve_bridges,referenceUsable?null:guide,undefined,undefined,undefined,entry.sequence);recovery=search?.resolved?search:null;
   if(recovery){
    try{extract({...input,preserve_bridges:recovery.preserve_bridges},recovery.bridges);}
    catch{recovery=null;search={...search,resolved:false,reason:'recovery_extraction_failed'};}
   }
   if(recovery){bridges=recovery.bridges;preserve_bridges=recovery.preserve_bridges;result=extract({...input,preserve_bridges},bridges);preserve_bridges=result.preserve_bridges;}
  }
 }
 trace('桥搜索');
 // 整字搜索耗尽后按槽位局部恢复：只在偏差槽位里试加、删、换桥的组合（OpenSpec recover-canonical-stroke-count）。
 const pathVerticesOf=path=>{const out=[];const re=/([MLQCZ])([^MLQCZ]*)/g;let m;while((m=re.exec(path))){const nums=(m[2].match(/-?\d+(?:\.\d+)?/g)||[]).map(Number),step=m[1]==='Q'?4:m[1]==='C'?6:2;if(m[1]==='Z')continue;for(let i=0;i+1<nums.length;i+=step)out.push(m[1]==='Q'?[nums[i+2],nums[i+3]]:m[1]==='C'?[nums[i+4],nums[i+5]]:[nums[i],nums[i+1]]);}return out.filter(p=>p.every(Number.isFinite));};
let countSlots=null,outline_crossing=null;
let shoulderSeam=null;
 // 只在深度重算（页面／drive 的显式 retry）里启用：默认路径的行为与既有回归保持不变。
 // 有可用参考中线时整字搜索已按参考进行，后面的对应／折中线阶段也都围着参考；局部恢复只在骨架引导的场合接手。
 if(!draft&&input.deep_recovery&&result.raw.length!==entry.count&&guide.length===entry.count&&searchGuide!=='reference'&&draft?.auto_recovery!==false){
  const scoped=scopes?.every(Boolean);
  const slotIndices=scoped?layout.operandList.map((_,slot)=>atoms.flatMap((atom,i)=>atom.path.includes(`${input.char}[${slot}]`)?[i]:[])):null;
  const local=recoverLocalCount(input,bridges,entry,result,guide,{slots:slotIndices,scopes:scoped?scopes:null});
  if(local?.resolved){
   try{
    const next=extract({...input,preserve_bridges:local.preserve_bridges},local.bridges);
    if(next.raw.length===entry.count&&!next.log.some(l=>l.cls==='error')){bridges=local.bridges;preserve_bridges=next.preserve_bridges;result=next;recovery=local;search={resolved:true,attempts:(search?.attempts??0)+local.attempts,score:local.score,local:true};searchGuide=searchGuide??'skeleton';}
    else search={...(search??{}),local:{reason:'local_extraction_mismatch',...local}};
   }catch{search={...(search??{}),local:{reason:'local_extraction_failed',...local}};}
  }else if(local)search={...(search??{}),local:{reason:local.reason,slots:local.slots,attempts:local.attempts,best:local.best??null}};
 }
 trace('局部笔数恢复');
 if(scopes){
  // The two components can have opposite count errors that cancel in the
  // whole glyph. Resolve each against its own stroke sequence. Confirmed
  // component transfers below retain priority when a source is available.
  const recoverFoldScopes=entry.sequence.some(([feature])=>isHorizontalTurn(feature));
  const needsLocalRecovery=result.log.some(l=>l.cls==='error');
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
  if(recoverFoldScopes&&!overlap&&scopes.every(Boolean)){
   const trial=recoverFoldComponents(input,bridges,entry,scopes,atoms,guide,reference);
   if(trial){
    result=trial;bridges=result.bridges;preserve_bridges=result.preserve_bridges;
    recovery=null;search=null;
   }
  }
 trace('槽位精化');
 }else if(!draft){
  const refined=refineTemplates(input,bridges,entry,result,guide);
  bridges=refined.bridges;preserve_bridges=refined.result.preserve_bridges;result=refined.result;
  // 桥搜索结果被整字重切替换后，它的笔序与区域不再对应（承：搜索得到 8 区，重切回 10 区），作废。
  // 整字重切后区域数不再等于笔数时，桥搜索得到的笔序与区域不再对应（承：搜索得到 8 区，重切回 10 区），作废。
  if(result.raw.length!==entry.count)recovery=null;
 }
 trace('整字模板重切');
 if(!draft){
  const corrected=applyVerifiedBridgeTemplate(input,bridges);
  if(corrected){
   bridges=corrected;
   result=extract(input,bridges);
   preserve_bridges=result.preserve_bridges;
   recovery=null;
  }
 }
 trace('已验证桥模板');
 if(!draft&&result.raw.length!==entry.count&&guide.length===entry.count&&entry.sequence.filter(([f])=>isHorizontalTurn(f)).length>=2){
  const grid=gridTemplate.apply(input,bridges,entry,result,guide,true);
  const folded=recoverMultipleFolds(input,grid?.bridges??bridges,entry,guide);
  if(folded){
   ({bridges,result}=folded);preserve_bridges=result.preserve_bridges;
   recovery=null;search=null;
  }
 }
 trace('多折恢复');
 if(!draft){
  const folded=refineHorizontalFolds(input,bridges,result,entry,reference,guide);
  if(folded){
   ({bridges,result}=folded);
   preserve_bridges=result.preserve_bridges;
   recovery=null;search=null;
  }
 }
 trace('横折精化');
 if(!draft){
  const row=gridTemplate.restoreHorizontalRow(input,bridges,nativeBridges,entry);
  if(row){
   ({bridges,result}=row);preserve_bridges=result.preserve_bridges;
   recovery=null;search=null;
  }
 }
 trace('横行恢复');
 if(!draft){
  const grouped=refineNativeTurnGroups(input,bridges,entry);
  if(grouped){({bridges,result}=grouped);preserve_bridges=result.preserve_bridges;recovery=null;search=null;}
 }
 trace('原生折组');
 if(!draft&&!gridSeed){
  const rows=gridTemplate.restoreFramedRows(input,bridges,entry);
  if(rows){({bridges,result}=rows);preserve_bridges=result.preserve_bridges;recovery=null;search=null;}
 }
 trace('框行');
 if(gridSeed){
  bridges=gridSeed;result=extract(input,bridges);preserve_bridges=result.preserve_bridges;
  recovery=null;search=null;
 }
 trace('井字种子');
 let component_template, reusedRen;
 const componentTemplateInput=componentTemplate;
 const appliedComponents=[];
 const usedSlots=new Set();
 // 已套模板的端点保护点累加（D6）：后一份模板与笔数不符时的桥搜索都不得动它们。
 let protectedAll=new Set();
 for(const selectedTemplate of (Array.isArray(componentTemplate)?componentTemplate:[componentTemplate])){
 if(selectedTemplate?.references)continue;
 componentTemplate=selectedTemplate;
 const componentSlot=componentTemplate?.slot===null?null:componentTemplate?.slot??0;
 // 嵌套模板（OpenSpec nested-operand-templates）的槽位是下标路径：笔按骨架路径取；它的笔已被先套的更大操作数全部接住时不再套。
 const nested=Array.isArray(componentSlot);
 const leftSlots=nested
  ? operandStrokes(atoms,input.char,{path:componentSlot,...resolveOperandPath(models,input.char,componentSlot)})
  : atoms?.flatMap((atom,slot)=>componentSlot===null||atom.path.includes(`${input.char}[${componentSlot}]`)?[slot]:[]);
 const slotKey=nested?componentSlot.join('.'):componentSlot;
 const covered=nested&&appliedComponents.some(a=>leftSlots.length&&leftSlots.every(s=>a.slots.includes(s)));
 // 操作数（这些笔与它们的引导线）：范围按引导线归属取、范围一致性校验都要它。
 const operand={strokes:leftSlots,guide,rescue:input.scope_rescue!==false};
 if(!draft&&componentTemplate&&!covered&&!usedSlots.has(slotKey)&&leftSlots?.length===componentTemplate.medians?.length){
  const notes=[];
  let reused=applyComponentBridge(input,bridges,componentTemplate,result,notes,models[input.char]?.glyph,operand);
  // Repair the remaining segmentation while protecting the transferred component.
  if(reused&&reused.result.raw.length!==entry.count){
   const ref=reference?.medians.length===entry.count?reference:null;
   const repaired=recoverBridge(input,reused.bridges,ref,entry.count,reused.result.preserve_bridges,ref?null:guide,new Set([...protectedAll,...reused.protectedPoints??[]]));
   if(repaired?.resolved){
    const fixed=extract(input,repaired.bridges);
    const matched=applyComponentBridge(input,repaired.bridges,componentTemplate,fixed,notes,models[input.char]?.glyph,operand);
    if(matched)reused={...matched,unchanged:false};
   }
  }
  if(!reused&&notes.length){const entry=templateFailure(componentTemplate,notes);if(!templateNotes.some(n=>n.message===entry.message))templateNotes.push(entry);if(notes.some(n=>n.stage==='scope'))templateScopeFailures.add(templateLabel(componentTemplate));}
  if(process.env.XG_DEBUG&&notes.length)console.error(`[template] ${templateLabel(componentTemplate)} 匹配失败：${notes.map(n=>n.stage+'：'+n.detail).join('；')}`);
  if(reused&&leftSlots.every(slot=>slot<reused.result.raw.length)){
   reusedRen=reused;
   protectedAll=new Set([...protectedAll,...reused.protectedPoints??[]]);
   component_template={char:componentTemplate.char??'亿',component:componentTemplate.component??'亻',sourceSlot:componentTemplate.sourceSlot,slot:componentSlot,sha256:componentTemplate.sha256,
    ...(nested?{path:componentSlot}:{}),...(reused.rescope?{scope:reused.rescope}:{})};
   if(process.env.XG_DEBUG&&(nested||reused.rescope))console.error(`[template] 采用 ${templateLabel(componentTemplate)}${reused.rescope?'（'+reused.rescope+'）':''} 范围区域 [${(reused.regions??[]).map(i=>i+1).join(',')}] 中线代价 ${(reused.cost??NaN).toFixed(1)}（比尺度 ${(reused.costRatio??NaN).toFixed(3)}）引导点在内 ${(reused.inside??NaN).toFixed(2)}`);
   if(!reused.unchanged){
    bridges=reused.bridges;
    result=reused.result;
    preserve_bridges=result.preserve_bridges;
    recovery=null;search=null;searchGuide=null;
   }
  }
 }
 if(reusedRen){appliedComponents.push({template:componentTemplate,slots:leftSlots,medians:reusedRen.guide,foldedContour:reusedRen.foldedContour,
   paths:reusedRen.order.map(i=>reusedRen.result.raw[i]),reversed:reusedRen.reversed,operand,...(reusedRen.rescope?{scope:reusedRen.rescope}:{})});usedSlots.add(slotKey);reusedRen=null;}
 }
 trace('部件模板');
 if(appliedComponents.length&&layout?.operator==='⿰'&&(result.raw.length!==entry.count||input.deep_recovery)){
  const outers=[outerContour(input,0),outerContour(input,1)];
  for(const slot of [0,1]){
   if(usedSlots.has(slot))continue;
   const scope=componentScope(input,outers[slot],outers[1-slot]);
   const slots=atoms.flatMap((atom,i)=>atom.path.includes(`${input.char}[${slot}]`)?[i]:[]);
   if(!scope||!slots.length)continue;
   const refined=refineScope(input,scope,bridges,slots.map(i=>entry.sequence[i]),slots.map(i=>guide[i]),
    (local,cuts,localEntry,localResult,localGuide)=>{
     if(localResult.raw.length===localEntry.count){
      if(!input.deep_recovery)return {...localResult,bridges:cuts};
      const lines=reference?.medians.length===entry.count?slots.map(i=>reference.medians[i]):localGuide;
      const seed=lines.map(m=>fit(m,bounds(lines.flat()),bounds(localGuide.flat())));
      if(localResult.medians.some(m=>!m))return {...localResult,bridges:cuts};
      const cost=seed.map(g=>localResult.medians.map(m=>cloudCost(resample(g),resample(m))));
      const order=new tool.Hungarian(cost.map(row=>row.map(v=>-v))).x_match;
      const truncated=order.some((j,i)=>{
       if(localEntry.sequence[i][0]!=='横')return false;
       const [left,,right]=bounds(localResult.medians[j]),expected=bounds(seed[i]);
       return right-left<.35*(expected[2]-expected[0]);
      });
      if(truncated){
       const alternative=recoverContours(local,cuts,localEntry.count,seed,{medians:lines});
       if(alternative)return {...alternative.result,bridges:alternative.bridges};
      }
      return {...localResult,bridges:cuts};
     }
     const repaired=recoverBridge(local,cuts,null,localEntry.count,localResult.preserve_bridges,localGuide);
     return repaired?.resolved?{...extract(local,repaired.bridges),bridges:repaired.bridges}:{...localResult,bridges:cuts};
    });
   if(refined){bridges=refined.bridges;result=refined;preserve_bridges=refined.preserve_bridges;recovery=null;search=null;}
  }
 }
 trace('部件槽位精化');
 // 槽位对应模板：右半边等槽位的整字来源模板（sourceSlot 为空）在部件与相邻部件相连、取不到范围时，
 // 仍借用它的有向中线——同一种字体的来源比 makemeahanzi 参考可靠：把该槽位各笔的参考中线换成按剩余区域包围盒缩放的来源中线，
// 后续的整体对应与方向照常按参考中线决定。已由桥模板接管的槽位不重复处理。
 const slotTemplates=[];
 if(!draft&&atoms&&guide.length===entry.count){
  const taken=new Set(appliedComponents.flatMap(a=>a.slots));
  const takenRegions=new Set(appliedComponents.flatMap(a=>a.paths.map(path=>result.raw.indexOf(path))));
  for(const t of (Array.isArray(componentTemplateInput)?componentTemplateInput:[componentTemplateInput])){
   // 带来源槽位的模板（腐 ⿸府肉 收 俯→府@0）取不到槽位范围时退到这里，用它在该槽位的有向中线做对应（OpenSpec complete-stroke-junction-cuts 5.3）。
   // 模板中线是第一次用到才量的（componentBridgeTemplate），先看 count，不动 medians
   if(!t||t.references||t.slot==null||usedSlots.has(Array.isArray(t.slot)?t.slot.join('.'):t.slot)||!((t.count??(Array.isArray(t.medians)?t.medians.length:0))>0))continue;
   // 只给 ⿰ 以外的两操作数结构用（⿰ 字的产物不因这条退回而变），且默认关：实验里按包围盒贴附的来源中线跨结构太粗
   // （腐 6 笔偏、鹰 7→14、遮 ✓→3 笔偏），SLOT_GUIDE_FALLBACK=on 才开；关着时只保留「列出并尝试匹配、记录失败原因」。
   // 嵌套模板（槽位是路径）不走这条对应：它取不到范围时同样只在这条退回开着时才借中线。
   const scopeUnavailable=process.env.SLOT_GUIDE_FALLBACK==='on'&&(t.sourceSlot!=null||Array.isArray(t.slot))&&layout?.operator!=='⿰'&&TWO_OPERAND.has(layout?.operator)&&templateScopeFailures.has(templateLabel(t));
   if(Array.isArray(t.slot)?!scopeUnavailable:t.sourceSlot!=null&&!scopeUnavailable)continue;
   const slots=atoms.flatMap((atom,i)=>atom.path.includes(`${input.char}[${t.slot}]`)?[i]:[]);
   if(!slots.length||slots.length!==(t.count??t.medians.length)||slots.some(i=>taken.has(i))||(t.count==null&&t.medians.some(m=>!m||m.length<2)))continue;
   let box;
   if(scopeUnavailable){
    // 取不到范围：按骨架该槽位各笔的包围盒缩放来源中线，不依赖区域划分。
    box=bounds(slots.map(i=>guide[i]).flat());
   }else{
    const remaining=result.raw.map((_,r)=>r).filter(r=>!takenRegions.has(r));
    if(remaining.length!==slots.length)continue;
    box=bounds(remaining.flatMap(r=>tool.svg.convertSVGPathToPaths(result.raw[r]).flat().flatMap(seg=>[seg.start,seg.end])));
   }
   const from=bounds(t.medians.flat());
   slots.forEach((i,k)=>{guide[i]=resample(fit(t.medians[k],from,box));});
   usedSlots.add(t.slot);
   slotTemplates.push({char:t.char,component:t.component,slot:t.slot,sourceSlot:t.sourceSlot,sha256:t.sha256,kind:'slot_correspondence',...(scopeUnavailable?{fallback:'scope_unavailable'}:{})});
   if(scopeUnavailable)templateNotes.push({cls:'info',message:`模板 ${templateLabel(t)} 取不到槽位范围，退到槽位对应模板`});
  }
 }
 let derived=null, pendingSplice=null;
 if(!draft&&atoms){
  const available=Array.isArray(componentTemplateInput)?componentTemplateInput:[componentTemplateInput];
  // When direct endpoint mapping fails, verify the same component against the
  // target segmentation using the confirmed stroke order and directions.
  const equivalent=available.filter(t=>t&&!t.references&&(t.sourceSlot===null||t.slot===null))
   .map(t=>withMedians(t,{references:t.medians.map((_,index)=>({target:index,source:index})),kind:'correspondence'}));
  const parts=[...new Map(available.filter(t=>t?.kind==='spliced'&&!usedSlots.has(t.slot)).map(t=>[t.slot,t])).values()];
  const sources=[...equivalent,...available.filter(t=>t?.kind!=='spliced')];
  if(parts.length){
   const targetBox=bounds(endpointsFor(input).endpoints.map(e=>e.point));
   const ref=reference?.medians.length===entry.count?reference.medians:null;
   const seed=ref?ref.map(m=>fit(m,bounds(ref.flat()),targetBox)):guide;
   const medians=[],references=[],cuts=[];
   for(const part of parts){
    const from=bounds(part.medians.flat()),to=bounds(part.references.flatMap(r=>seed[r.target]));
    for(const r of part.references){
     references.push({source:medians.length,target:r.target});
     medians.push(fit(part.medians[r.source],from,to));
    }
    cuts.push(...part.bridges.map(b=>fit(b,from,to)));
   }
   sources.unshift({...parts[0],slot:null,parts,seed,medians,references,bridges:cuts});
  }
  for(const template of sources){
   if(!template?.references||usedSlots.has(template.slot))continue;
   let fitted;
   if(template.slot===null){
    let seed=template.seed??guide;
    if(['correspondence','spliced_reverse'].includes(template.kind)&&reference?.medians.length===entry.count){
     const sourceBox=bounds(reference.medians.flat());
     const targetBox=bounds(endpointsFor(input).endpoints.map(e=>e.point));
     seed=reference.medians.map(line=>fit(line,sourceBox,targetBox));
    }
    fitted=applyDerivedTemplate(input,result,bridges,withMedians(template,{alignStrokeBounds:seed!==guide}),seed,entry.sequence);
    if(!fitted&&template.sourceSlot!=null&&seed===guide&&reference?.medians.length===entry.count){
     const targetBox=bounds(endpointsFor(input).endpoints.map(e=>e.point));
     const sourceBox=bounds(reference.medians.flat());
     const referenced=new Set(template.references.map(ref=>ref.target));
     const referenceGuide=reference.medians.map((line,i)=>referenced.has(i)?fit(line,sourceBox,targetBox):guide[i]);
     fitted=applyDerivedTemplate(input,result,bridges,withMedians(template,{alignStrokeBounds:true}),referenceGuide,entry.sequence,false);
    }
   }else{
    const scope=componentScope(input,outerContour(input,template.slot),outerContour(input,1-template.slot));
    const slots=atoms.flatMap((atom,i)=>atom.path.includes(`${input.char}[${template.slot}]`)?[i]:[]);
    if(!scope||!slots.length)continue;
    const localSequence=slots.map(i=>entry.sequence[i]);
    let localFit;
    const refined=refineScope(input,scope,bridges,localSequence,slots.map(i=>guide[i]),
     (local,cuts,_,current,localGuide)=>{
      const localReference=reference?.medians.length===entry.count?slots.map(i=>reference.medians[i]):null;
      const localBox=bounds(localGuide.flat());
      const seed=localReference?.map(m=>fit(m,bounds(localReference.flat()),localBox))??localGuide;
      localFit=applyDerivedTemplate(local,current,cuts,template,seed,localSequence);
      return localFit?{...localFit.result,bridges:localFit.bridges}:{...current,bridges:cuts};
     });
    if(!localFit)continue;
    const wholeTemplate=template.references?withMedians(template,{references:template.references.map(ref=>({...ref,target:slots[ref.target]}))}):template;
    const referenceLines=reference?.medians.length===entry.count?reference.medians:null;
    const opposite=componentScope(input,outerContour(input,1-template.slot),outerContour(input,template.slot));
    const otherLines=referenceLines?.filter((_,i)=>!slots.includes(i));
    const referenceBox=referenceLines&&bounds((opposite?otherLines:referenceLines).flat());
    const targetBox=opposite?.box??bounds(endpointsFor(input).endpoints.map(e=>e.point));
    const wholeGuide=guide.map((line,i)=>{
     const localIndex=slots.indexOf(i);
     if(localIndex>=0)return localFit.guide[localIndex];
     return referenceLines?fit(referenceLines[i],referenceBox,targetBox):line;
    });
    fitted=applyDerivedTemplate(input,refined??result,refined?.bridges??bridges,wholeTemplate,wholeGuide,entry.sequence,false);
    if(fitted)fitted.references=wholeTemplate.references;
   }
   if(!fitted){
    if(template.parts)pendingSplice=template;
    continue;
   }
   derived={...fitted,template};
   ({result,bridges}=derived);
   preserve_bridges=result.preserve_bridges;
   recovery=null;search=null;
   component_template={char:template.char,component:template.component,slot:template.slot,sourceSlot:template.sourceSlot,sha256:template.sha256,kind:template.kind??'derived'};
   if(template.parts)component_template={...component_template,slot:template.parts[0].slot};
   break;
  }
 }
 trace('派生模板');
 if(!draft&&!derived&&result.raw.length===entry.count){
  for(const cycle of singleStrokeTriangles(bridges,result.raw)){
   const target=result.raw[cycle.i];
   if(appliedComponents.some(a=>a.paths.includes(target)))continue;
   const cuts=bridges.filter(b=>!cycle.cuts.includes(b));
   const next=extract(input,cuts);
   if(next.raw.length!==entry.count||next.log.some(e=>e.cls==='error')||next.medians.some(m=>!m))continue;
   if(result.raw.some(p=>p!==target&&!next.raw.includes(p)))continue;
   if(inkDifference(input.path,next.raw)+4>=inkDifference(input.path,result.raw))continue;
   const restored=next.raw.findIndex(p=>!result.raw.includes(p));
   if(restored<0)continue;
   // This cleanup belongs to crossing repair. Preserve the existing
   // correspondence for unrelated corners and already continuous strokes.
   const joinsCrossing=next.raw.some((p,j)=>j!==restored&&misplacedCrossing({
    strokes:[next.raw[restored],p],medians:[next.medians[restored],next.medians[j]],
   },[['竖折'],['撇']])?.sharedCut);
   if(!joinsCrossing)continue;
   bridges=cuts;result=next;preserve_bridges=next.preserve_bridges;recovery=null;search=null;
   break;
  }
 }
 trace('单笔三角');
 // Resolve enclosed junction faces only after choosing all cuts; speculative
 // extractions during the bridge search do not need to rebuild their medians.
 if(!draft&&input.deep_recovery||draft?.recover_junctions){
  const restored=fillJunctionFaces(input,bridges,result.raw);
  if(restored.some((p,i)=>p!==result.raw[i])){
   input={...input,recover_junctions:true};
   const changed=new Map(result.raw.map((p,i)=>[p,restored[i]]));
   result={...result,raw:restored,strokes:result.strokes.map((p,i)=>restored[i]===result.raw[i]?p:restored[i]),
    medians:restored.map((p,i)=>p===result.raw[i]?result.medians[i]:mediansFor([p])[0])};
   for(const applied of appliedComponents)applied.paths=applied.paths.map(p=>changed.get(p)??p);
  }
 }
 let recoveredContours=null;
 let rejectedComponents=[];
 if(input.deep_recovery&&!draft&&!derived&&guide.length===entry.count&&(result.raw.length!==entry.count||result.log.some(l=>l.cls==='error')||inkDifference(input.path,result.raw)>90||result.raw.some(hasRetracedSeam))){
  const protectedSlots=new Map(appliedComponents.flatMap(a=>a.paths.map((p,i)=>[p,a.slots[i]])));
  const slots=layout?.operator==='⿰'?atoms.map(a=>a.path.includes(input.char+'[0]')?0:1):null;
  let alternative=recoverContours(input,bridges,entry.count,guide,reference,protectedSlots,slots);
  if(!alternative&&protectedSlots.size&&result.raw.length!==entry.count){
   const independent=recoverContours(input,bridges,entry.count,guide,reference,new Map(),slots);
   if(independent&&inkDifference(input.path,independent.result.raw)<=64){
    let rebuilt=independent;
    for(const applied of appliedComponents){
     const restoreNotes=[];
     const restored=applyComponentBridge(input,rebuilt.bridges,applied.template,rebuilt.result,restoreNotes,models[input.char]?.glyph,applied.operand);
     if(!restored&&restoreNotes.length)templateNotes.push(templateFailure(applied.template,restoreNotes));
     if(restored?.result.raw.length===entry.count&&restored.result.medians.every(Boolean)&&
        !restored.result.log.some(e=>e.cls==='error')&&inkDifference(input.path,restored.result.raw)<=64){
      rebuilt={...rebuilt,result:restored.result,bridges:restored.bridges};
     }
    }
    // A cut required on the neighbouring operand can change a shared stroke.
    // Only report a source as transferred if all its outlines actually survive.
    for(let i=appliedComponents.length-1;i>=0;i--){
     const applied=appliedComponents[i];
     if(applied.paths.every(p=>rebuilt.result.raw.includes(p)))continue;
     rejectedComponents.push({char:applied.template.char,component:applied.template.component,slot:applied.template.slot});
     appliedComponents.splice(i,1);
    }
    const retained=appliedComponents.at(-1)?.template;
    component_template=retained?{char:retained.char,component:retained.component,slot:retained.slot,sourceSlot:retained.sourceSlot,sha256:retained.sha256}:undefined;
    alternative=rebuilt;
   }
  }
  if(alternative&&inkDifference(input.path,alternative.result.raw)<=64){
   input={...input,recover_junctions:true};
   recoveredContours={matched:alternative.matched,total:entry.count,maximum_distance:alternative.maximum_distance};
   ({bridges,result}=alternative);preserve_bridges=result.preserve_bridges;recovery=null;search=null;
   reasons.push('uncertain_stroke_correspondence');
  }
 }
 trace('轮廓恢复');
 if(!draft&&!gridSeed&&!derived){
  const frame=restoreStackedFrame(input,entry,bridges,appliedComponents.flatMap(a=>a.paths));
  if(frame){({bridges,result}=frame);preserve_bridges=result.preserve_bridges;recovery=null;search=null;}
 }
 trace('叠框');
 if(birdPaths.size&&!derived){
  let cuts=applyBirdShoulders(bridges,birdPlans),next=extract(input,cuts);
  const locked=new Map(birdPaths);
  for(const a of appliedComponents)a.paths.forEach((p,i)=>locked.set(p,a.slots[i]));
  const retained=r=>[...locked.keys()].every(p=>r.raw.includes(p));
  if(retained(next)&&next.raw.length!==entry.count&&guide.length===entry.count){
   const alternative=recoverContours(input,cuts,entry.count,guide,reference,locked);
   if(alternative&&retained(alternative.result)){
    cuts=alternative.bridges;next=alternative.result;
   }
  }
  if(retained(next)&&!next.log.some(e=>e.cls==='error')&&next.medians.every(Boolean)&&
     Math.abs(next.raw.length-entry.count)<=Math.abs(result.raw.length-entry.count)){
   bridges=cuts;result=next;preserve_bridges=next.preserve_bridges;
   recovery=null;search=null;
  }
 }
 trace('隹肩锁定');
 const n=result.raw.length;
 let order=Array.from({length:n},(_,i)=>i),reversed=Array(n).fill(false),scores=[];
 if(n!==entry.count)reasons.push('stroke_count_mismatch');
 if(result.medians.some(m=>!m))reasons.push('median_failed');
 if(result.log.some(l=>l.cls==='error'))reasons.push('extraction_error');
 let referenceMatch=null;
 if(atoms){
  if(n===entry.count&&result.medians.every(Boolean)){
   // 名形矛盾（横槽位配到竖向中线、竖槽位配到横向中线）计罚分：冉 的中竖、中横曾被参考中线的代价对调。
   const orientPen=recoveryMode.on?1:0;
   // 折笔名槽位分到没有折转的中线（质 的横折、摊 的横撇）计名形罚分，默认路径也生效。
   const cost=guide.map((a,i)=>result.medians.map(b=>cloudCost(a,b)+orientPen*orientationPenalty(entry.sequence[i][0],b)+foldPenalty(entry.sequence[i][0],b)));
   order=[...new tool.Hungarian(cost.map(r=>r.map(v=>-v))).x_match];
   scores=order.map((j,i)=>cost[i][j]);
   for(let i=0;i<n;i++){const j=order[i];reversed[j]=defaultReversed(entry.sequence[i][0],result.medians[j],guide[i]);}
   if(Math.max(...scores)>96)reasons.push('uncertain_stroke_correspondence');
   if(!draft?.order&&reference?.medians.length===n){
    const target=bounds(tool.svg.convertSVGPathToPaths(input.path).flat().flatMap(s=>[s.start,s.end]));
    const referenceGuide=reference.medians.map(m=>resample(fit(m,bounds(reference.medians.flat()),target))),cost=referenceGuide.map((a,i)=>result.medians.map(b=>cloudCost(a,resample(b))+orientPen*orientationPenalty(entry.sequence[i][0],b)+foldPenalty(entry.sequence[i][0],b)));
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
 if(input.deep_recovery&&!draft&&!derived&&!pendingSplice&&!appliedComponents.length&&
    reasons.includes('uncertain_stroke_correspondence')&&n===entry.count&&
    guide.length===n&&result.medians.every(m=>m?.length)){
  const referenceLines=reference?.medians;
  const outlineBox=bounds(tool.svg.convertSVGPathToPaths(input.path).flat().map(s=>s.start));
  const sourceBox=referenceLines?.length===n&&bounds(referenceLines.flat());
  const comparison=sourceBox?referenceLines.map(m=>fit(m,sourceBox,outlineBox)):guide;
  const refined=refineCorrespondence(order,reversed,result.medians,comparison,entry.sequence);
  if(refined.order.some((j,i)=>j!==order[i])){
   order=refined.order;reversed=refined.reversed;
   scores=order.map((j,i)=>cloudCost(resample(comparison[i]),resample(result.medians[j])));
  }
 }
 if(!derived&&pendingSplice&&!reasons.length&&n===entry.count){
  // Reuse correspondence on an already validated target split. Other
  // strokes keep the assembly established by normal generation.
  const t=pendingSplice;
  const fitted=applyDerivedTemplate(input,result,bridges,t,t.seed,entry.sequence,false,order);
  if(fitted){
   derived={...fitted,template:t};
   const {char,component,slot,sourceSlot,sha256,kind}=t.parts[0];
   component_template={char,component,slot,sourceSlot,sha256,kind};
  }
 }
 if(derived){
  ({guide,order,scores}=derived);
  const referenced=new Set((derived.references??derived.template.references).map(ref=>ref.target));
  for(const [slot,region] of order.entries()){
   if(derived.template===pendingSplice&&!referenced.has(slot))continue;
   reversed[region]=referenced.has(slot)?derived.reversed[slot]:
   defaultReversed(entry.sequence[slot][0],result.medians[region],guide[slot]);
  }
  const uncertain=reasons.indexOf('uncertain_stroke_correspondence');
  if(uncertain>=0)reasons.splice(uncertain,1);
 }
 const transferredSlots=new Set();
 for(const applied of appliedComponents){
  const regions=applied.paths.map(path=>result.raw.indexOf(path));
  if(regions.some(i=>i<0))continue;
  const remaining=order.filter(i=>!regions.includes(i));
  order=order.map((_,slot)=>{
   const i=applied.slots.indexOf(slot);
   return i<0?remaining.shift():regions[i];
  });
  for(const [i,region] of regions.entries()){
   reversed[region]=applied.reversed[i];
   transferredSlots.add(applied.slots[i]);
  }
 }
 // 部件模板同时携带中线：模板接管的折笔用模板按本字部件包围盒贴附后的有向中线
 // （纟 的撇折：描迹中线在折尖处直角折进笔尖，纠→纟 模板的中线走到笔尖再折回）；区域被后续步骤改动、或贴附中线落在区域外超过 6px 时沿用描迹中线。
 const templateMedian=slot=>{
  const feature=entry.sequence[slot]?.[0];
  if(feature!=='撇折'&&feature!=='横撇')return null;
  const region=order[slot],applied=appliedComponents.find(a=>a.slots.includes(slot));
  const i=applied?.slots.indexOf(slot),fitted=i>=0?applied.medians?.[i]:null;
  if(!fitted?.length||fitted.length<2||result.raw[region]!==applied.paths[i])return null;
  // 按包围盒贴附只是粗对位（折段右端会伸出区域）：再以描迹中线的两个端点为准做相似变换（缩放、旋转、平移），
  // 描迹中线在笔画两端是准的，只是折尖处折早了；模板中线两端对上之后折尖自然落到本字的笔尖上。
  const traced0=result.medians[region];
  // 描迹中线按区域方向存放，先转成笔顺方向再与模板中线的端点对齐。
  const traced=traced0?.length>=2?(reversed[region]?[...traced0].reverse():traced0):null;
  if(feature==='横撇')return applied.foldedContour&&applied.template.slot===null&&traced?centerFallingTurn(result.raw[region],traced):null;
  if(!traced)return null;
  const a=fitted[0],b=fitted.at(-1),c=traced[0],d=traced.at(-1);
  const la=Math.hypot(b[0]-a[0],b[1]-a[1]),lc=Math.hypot(d[0]-c[0],d[1]-c[1]);
  if(la<1||lc<1)return null;
  const k=lc/la,da=Math.atan2(d[1]-c[1],d[0]-c[0])-Math.atan2(b[1]-a[1],b[0]-a[0]),cos=Math.cos(da),sin=Math.sin(da);
  const mapped=fitted.map(([x,y])=>{const ux=x-a[0],uy=y-a[1];return [c[0]+k*(ux*cos-uy*sin),c[1]+k*(ux*sin+uy*cos)];});
  const polys=tool.svg.convertSVGPathToPaths(applied.paths[i]).map(p=>tool.svg.getPolygonApproximation(p,4));
  const inside=(pt,m)=>polys.filter(poly=>tool.svg.polygonContainsPoint(poly,[pt[0]+m,pt[1]])||tool.svg.polygonContainsPoint(poly,[pt[0]-m,pt[1]])||tool.svg.polygonContainsPoint(poly,[pt[0],pt[1]+m])||tool.svg.polygonContainsPoint(poly,[pt[0],pt[1]-m])).length%2===1;
  // 落在区域外超过 6px 的点多于一个（描迹端点本身可能贴边）就放弃。
  if(mapped.filter(pt=>!inside(pt,6)).length>1)return null;
  return mapped.map(pt=>[...pt]);
 };
 if(!derived&&birdPaths.size){
  const assignments=new Map();
  for(const [path,slot] of birdPaths){
   const region=result.raw.indexOf(path);
   if(region>=0&&slot<n&&!transferredSlots.has(slot)&&!transferredSlots.has(order.indexOf(region)))assignments.set(slot,region);
  }
  const assignedRegions=new Set(assignments.values());
  const movable=order.filter((region,slot)=>!transferredSlots.has(slot)&&!assignedRegions.has(region));
  order=order.map((region,slot)=>transferredSlots.has(slot)?region:assignments.get(slot)??movable.shift());
  for(const [slot,region] of assignments){
   reversed[region]=defaultReversed(entry.sequence[slot][0],result.medians[region],guide[slot]);
   transferredSlots.add(slot);
  }
 }
 // 部件迁移可能带入来源的肩部切法；在锁定前按目标轮廓复核每处接缝，只在唯一合格时换成平顺切口。
 if(!draft&&shoulders.length&&n===entry.count){
  const refined=refineShoulders(input,entry,{bridges,result,order,reversed},shoulders);
  if(refined){
   shoulderReviews=refined.reviews;
   if(refined.result){
    ({bridges,result,order,reversed}=refined);preserve_bridges=result.preserve_bridges;
    if(guide.length===n&&result.medians.every(m=>m?.length))scores=order.map((j,i)=>cloudCost(resample(guide[i]),resample(result.medians[j])));
   }
  }
 }
 trace('肩部复核');
 const uncertainty=reasons.indexOf('uncertain_stroke_correspondence');
 // 模板接管的槽位由人工确认的来源保证，不按参考中线（另一种字体）的代价判不确定：其余槽位都在 96 以内就解除。
 if(uncertainty>=0&&order.every((region,slot)=>transferredSlots.has(slot)||!(scores[slot]>96)))reasons.splice(uncertainty,1);
 let editedLocally=false;
 if(allowLocalRepair&&input.deep_recovery&&!gridSeed&&!draft&&!derived&&n===entry.count&&result.medians.every(m=>m?.length)&&
    (uncertainty>=0||recoveredContours)){
  const better=refineLocalCuts(input,entry,{result,bridges,order,reversed},reference,guide,transferredSlots);
  if(better){
   editedLocally=true;
   ({result,bridges,order,reversed}=better);preserve_bridges=result.preserve_bridges;
   scores=order.map((j,i)=>cloudCost(resample(guide[i]),resample(result.medians[j])));
  }
 }
 trace('局部换刀');
 // 角部补刀的晚一步放在整字定稿前（接触／交叉修复之后），见下方 enclosureCornerCandidates 处。
 if(allowLocalRepair&&input.semantic_recovery&&!draft&&!gridSeed&&!derived&&n===entry.count&&guide.length===n&&result.medians.every(m=>m?.length)){
  const source=reference?.medians.length===n?reference.medians:guide;
  const target=bounds(tool.svg.convertSVGPathToPaths(input.path).flat().map(s=>s.start)),from=bounds(source.flat());
  const semanticGuide=source.map(m=>resample(fit(m,from,target)));
  const locked=new Map([...transferredSlots].map(i=>[i,result.raw[order[i]]]));
  const before=compareCorrespondence(entry,result,semanticGuide,locked,{order,reversed});
  if(before.scores.some(v=>v>110)){
   const protectedPaths=new Map([...locked].map(([i,p])=>[p,i]));
   const slots=layout?.operator==='⿰'&&atoms?atoms.map(a=>a.path.includes(input.char+'[0]')?0:1):null;
   const other=recoverContours(input,bridges,n,guide,reference,protectedPaths,slots,undirectedTrajectory);
   if(other){
    const next=compareCorrespondence(entry,other.result,semanticGuide,locked);
    const gains=next.scores.map((v,i)=>before.scores[i]-v);
    if(Math.max(...gains)>40&&gains.reduce((s,v)=>s+v,0)>60&&Math.min(...gains)>-32&&
       inkDifference(input.path,other.result.raw)<=inkDifference(input.path,result.raw)+2){
     editedLocally=true;
     ({result,bridges}=other);preserve_bridges=result.preserve_bridges;
     for(const i of locked.keys())next.reversed[next.order[i]]=reversed[order[i]];
     ({order,reversed,scores}=next);guide=semanticGuide;recovery=null;search=null;
     input={...input,recover_junctions:true};
     if(!reasons.includes('uncertain_stroke_correspondence'))reasons.push('uncertain_stroke_correspondence');
    }
   }
  }
 }
 trace('语义轮廓恢复');
 if(allowLocalRepair&&input.semantic_recovery&&!draft&&!gridSeed&&!derived&&n===entry.count&&result.medians.every(m=>m?.length)&&guide.length===n){
  const source=reference?.medians.length===n?reference.medians:guide;
  const paired=recoverOperandCounts(input,entry,{result,bridges,order,reversed},scopes,atoms,source,transferredSlots);
  if(paired){
   editedLocally=true;
   ({result,bridges,order,reversed,scores,guide}=paired);preserve_bridges=result.preserve_bridges;
   recovery=null;search=null;
   if(!reasons.includes('uncertain_stroke_correspondence'))reasons.push('uncertain_stroke_correspondence');
  }
 }
 if(input.semantic_recovery&&!draft&&!gridSeed&&!derived&&n===entry.count){
  for(const refine of [repairRectangularCounters,repairStackedCounters,gridTemplate.restoreFoldHead,restoreDividedFrame,restorePiercedFrame]){
   const refined=refine(input,entry,{result,bridges,order,reversed},transferredSlots);
   if(!refined)continue;
   ({result,bridges,order,reversed}=refined);preserve_bridges=result.preserve_bridges;
   recovery=null;search=null;
   if(guide.length===n)scores=order.map((j,i)=>cloudCost(resample(guide[i]),resample(result.medians[j])));
  }
 }
 trace('笔数配对');
 let deferredCrossing=false;
 // 派生模板（derived）接管的整字只允许交叉矩形修复：模板沿用来源的切法，交叉错切仍是缺陷（低 的氐横左段并在竖提里）。
 if(!draft&&!gridSeed&&n===entry.count){
  for(const refine of [restoreBranchContact,restoreHookContact,restoreCrossingRectangles]){
   if(derived&&refine!==restoreCrossingRectangles)continue;
   const contact=refine(input,entry,{result,bridges,order,reversed},transferredSlots);
   if(contact===DEFERRED)deferredCrossing=true;
   if(!contact||contact===DEFERRED)continue;
   ({result,bridges,order,reversed}=contact);preserve_bridges=result.preserve_bridges;
   recovery=null;search=null;
   if(guide.length===n)scores=order.map((j,i)=>cloudCost(resample(guide[i]),resample(result.medians[j])));
  }
 }
 trace('语义精化');
 // 折笔折角处的三角面（乳 横撇的笔头）：三条桥围成的面整体落在一笔内部，提取器沿三条切边绕行、把面排除在外（补面只能沿桥拼回），
// 追踪中线只走两瓣中的一瓣（横撇只描到撇段和笔头，没走横段）。三条边都贴着同一笔、去掉后笔数不变、其余区域逐字不变时
// 删去这三条桥：笔画复原、中线由追踪器走完整段折笔；补面后区域已相同时只去掉多余的桥。
 if(!draft&&!gridSeed&&!derived&&n===entry.count){
  const protectedPaths=new Set(appliedComponents.flatMap(a=>a.paths));
  const polygonsOf=path=>tool.svg.convertSVGPathToPaths(path).map(p=>tool.svg.getPolygonApproximation(p,4));
  const outside=(polys,pt)=>polys.filter(poly=>tool.svg.polygonContainsPoint(poly,pt)).length%2!==1;
  const extent=points=>{const b=bounds(points);return (b[2]-b[0])*(b[3]-b[1]);};
  const regionExtent=path=>extent(tool.svg.convertSVGPathToPaths(path).flat().flatMap(s=>[s.start,s.end]));
  const notched=extract({...input,recover_junctions:false},bridges);
  for(const cycle of notched.raw.length===n?singleStrokeTriangles(bridges,notched.raw):[]){
   const target=notched.raw[cycle.i];
   if(protectedPaths.has(target))continue;
   const old=notched.medians[cycle.i];
   if(!old?.length||extent(old)*4>regionExtent(target))continue;
   const cuts=bridges.filter(b=>!cycle.cuts.includes(b));
   const next=extract(input,cuts);
   if(next.raw.length!==n||next.log.some(e=>e.cls==='error')||next.medians.some(m=>!m))continue;
   const replaced=result.raw.findIndex(p=>!next.raw.includes(p)),restored=next.raw.findIndex(p=>!result.raw.includes(p));
   if(replaced!==restored||restored>=0&&next.raw.some((p,j)=>j!==restored&&p!==result.raw[j]))continue;
   const fresh=restored>=0?next.raw[restored]:result.raw[cycle.i],freshPolygons=polygonsOf(fresh),median=next.medians[restored>=0?restored:cycle.i];
   if(median.some(pt=>outside(freshPolygons,pt))||extent(median)*2<regionExtent(fresh))continue;
   const center=cycle.cuts.flat().reduce((c,p)=>[c[0]+p[0]/6,c[1]+p[1]/6],[0,0]);
   if(outside(freshPolygons,center))continue;
   bridges=cuts;result=next;preserve_bridges=next.preserve_bridges;recovery=null;search=null;
   if(restored>=0){
    const slot=order.indexOf(restored);
    if(slot>=0)reversed[restored]=defaultReversed(entry.sequence[slot][0],median,reversed[restored]?[...old].reverse():old);
    if(guide.length===n)scores=order.map((j,i)=>cloudCost(resample(guide[i]),resample(result.medians[j])));
   }
   if(process.env.XG_DEBUG)console.error('[notch]',input.char,'stroke',cycle.i,'removed',JSON.stringify(cycle.cuts.map(b=>b.map(p=>p.map(Math.round)))));
   break;
  }
 }
 trace('三角面');
 // 折角切刀（②′）：横撇等折笔在折角处被原生切刀切成两段，一段单独成区、中线没有转折，另一段并进了邻笔（乳 默认路径：B–C 切开横撇，
 // 撇段并在竖钩里）。两桥互换：去掉折角切刀，补回一条被删的原生切刀把并进邻笔的那一段分回来；其余区域逐字不变，
 // 新中线有转折且盖住整段，邻笔仍是完整的一笔；所有可行组合按两笔覆盖率里较低者择优。
 if(!draft&&!gridSeed&&!derived&&n===entry.count){
  const turns=line=>{if(!line||line.length<3)return 0;let worst=0;for(let k=2;k<line.length;k++){const a=[line[k-1][0]-line[k-2][0],line[k-1][1]-line[k-2][1]],b=[line[k][0]-line[k-1][0],line[k][1]-line[k-1][1]];const c=(a[0]*b[0]+a[1]*b[1])/((Math.hypot(...a)*Math.hypot(...b))||1);worst=Math.max(worst,Math.acos(Math.max(-1,Math.min(1,c))));}return worst*180/Math.PI;};
  const native=endpointsFor(input).bridges;
  const present=b=>bridges.some(c=>c.every(p=>b.some(q=>distance(p,q)<0.05)));
  const polygonsOf=path=>tool.svg.convertSVGPathToPaths(path).map(p=>tool.svg.getPolygonApproximation(p,4));
  const outside=(polys,pt)=>polys.filter(poly=>tool.svg.polygonContainsPoint(poly,pt)).length%2!==1;
  const extent=points=>{const b=bounds(points);return (b[2]-b[0])*(b[3]-b[1]);};
  const regionExtent=path=>extent(tool.svg.convertSVGPathToPaths(path).flat().flatMap(s=>[s.start,s.end]));
  const onOutline=(path,point)=>tool.svg.convertSVGPathToPaths(path).flat().some(s=>distance(s.start,point)<0.05||distance(s.end,point)<0.05);
  // 折笔：排除直笔与只有钩的笔画名。
  const isFold=feature=>!/^(横|竖|撇|捺|点|平撇|平点|竖钩|横钩|斜钩|弯钩|卧钩|竖弯|提)$/.test(feature);
  search:for(const [slot,region] of order.entries()){
   const [feature]=entry.sequence[slot];
   if(!isFold(feature)||transferredSlots.has(slot))continue;
   const target=result.raw[region],median=result.medians[region];
   if(!median?.length||turns(median)>=40)continue;
   const candidates=[];
   for(const f of native){
    if(!present(f)||!f.every(p=>onOutline(target,p)))continue;
    for(const extra of native){
     if(present(extra)||extra.every(p=>onOutline(target,p)))continue;
     const cuts=bridges.filter(b=>!b.every(p=>f.some(q=>distance(p,q)<0.05))).concat([extra]);
     const next=extract(input,cuts);
     if(next.raw.length!==n||next.log.some(e=>e.cls==='error')||next.medians.some(m=>!m))continue;
     const changed=next.raw.filter(p=>!result.raw.includes(p)),replaced=result.raw.filter(p=>!next.raw.includes(p));
     if(changed.length!==2||replaced.length!==2)continue;
     const core=[(median[0][0]+median.at(-1)[0])/2,(median[0][1]+median.at(-1)[1])/2];
     const fresh=changed.find(p=>!outside(polygonsOf(p),core)),neighbor=changed.find(p=>p!==fresh);
     const freshMedian=next.medians[next.raw.indexOf(fresh)],neighborMedian=next.medians[next.raw.indexOf(neighbor)];
     if(turns(freshMedian)<60)continue;
     const score=Math.min(extent(freshMedian)/regionExtent(fresh),extent(neighborMedian)/regionExtent(neighbor));
     if(score<0.5)continue;
     candidates.push({score,cuts,next,fresh,neighbor,f,extra});
    }
   }
   if(!candidates.length)continue;
   const best=candidates.sort((a,b)=>b.score-a.score)[0];
   if(process.env.XG_DEBUG)console.error('[fold]',input.char,'slot',slot+1,'remove',JSON.stringify(best.f.map(p=>p.map(Math.round))),'add',JSON.stringify(best.extra.map(p=>p.map(Math.round))),'of',candidates.length);
   // 其余槽位按原区域路径对回新区；本槽位与并进邻笔的那一笔取两块新区。
   const neighborSlot=order.findIndex((r,k)=>k!==slot&&r!==region&&!best.next.raw.includes(result.raw[r]));
   for(const [k,r] of order.entries()){if(k!==slot&&best.next.raw.includes(result.raw[r]))order[k]=best.next.raw.indexOf(result.raw[r]);}
   order[slot]=best.next.raw.indexOf(best.fresh);
   if(neighborSlot>=0)order[neighborSlot]=best.next.raw.indexOf(best.neighbor);
   bridges=best.cuts;result=best.next;preserve_bridges=result.preserve_bridges;recovery=null;search=null;
   for(const [k,r] of order.entries())if(k===slot||k===neighborSlot)reversed[r]=defaultReversed(entry.sequence[k][0],result.medians[r],reversed[r]!==undefined&&r<reversed.length?[...median].reverse():undefined);
   if(guide.length===n)scores=order.map((j,i)=>cloudCost(resample(guide[i]),resample(result.medians[j])));
   break search;
  }
 }
 trace('折角切刀');
 if(!draft&&!derived&&!gridSeed&&n===entry.count&&refineComponentSlots(atoms,order,reversed,result.medians,transferredSlots)){
  if(guide.length===n)scores=order.map((region,slot)=>cloudCost(resample(guide[slot]),resample(result.medians[region])));
 }
 if(draft&&!recovery){
  if(draft.order!==undefined){if(!Array.isArray(draft.order)||draft.order.length!==n||new Set(draft.order).size!==n||draft.order.some(i=>!Number.isInteger(i)||i<0||i>=n))throw Error('修桥草稿顺序无效');order=draft.order;}
  if(draft.reversed!==undefined){if(!Array.isArray(draft.reversed)||draft.reversed.length!==n||draft.reversed.some(v=>typeof v!=='boolean'))throw Error('修桥草稿方向无效');reversed=draft.reversed;}
  // 草稿的方向标记相对的是重新提取的追踪中线（design D13）：切分或重新提取变了、标记没跟着改，修桥区就把它画反（凫 第 2 笔）。按当前追踪中线与参考中线核对，
  // 旧标记画反、按规则取的是对的，就重取——人工在修桥页改过的方向若与参考方向相反，同样以规则为准（任务 7.3 ②）
  if(draft.reversed!==undefined){
   // 参考方向与修桥区（bridgeState）同一个定义：这一笔按轮廓量的中线的走向（只由轮廓与笔名决定）
   const directionGuide=order.map((region,slot)=>{try{const r=outlineMedian(result.strokes[region],entry.sequence[slot][0]);return r?.points?.length>=2?r.points:null;}catch{return null;}});
   const checked=reconcileReversed(order,reversed,entry.sequence.map(s=>s[0]),result.medians,directionGuide);reversed=checked.reversed;directionFixed=checked.fixed;
   // 草稿里记着 direction_manual（页面上明确翻转过的区域）是人工的决定：不取回
   manualRegions=Array.isArray(draft.direction_manual)?draft.direction_manual.filter(region=>Number.isInteger(region)&&region>=0&&region<n):[];
   for(const region of manualRegions)reversed[region]=draft.reversed[region];
   directionFixed=directionFixed.filter(slot=>!manualRegions.includes(order[slot-1]));
  }
  if(draft.order&&draft.reversed){const i=reasons.indexOf('uncertain_stroke_correspondence');if(i>=0)reasons.splice(i,1);}
 }
 // 名形不符就试换对位（glyph-stroke-correspondence）：第 10 笔「横」对到了竖区域、第 11 笔「竖」对到了横区域（飕）这类错，两笔对调后名形都对了、
 // 参考中线也说换后更像，就换；换过的笔号随候选返回（order_repaired）并带原因进复看。人工在修桥页录过笔顺的草稿（order_manual）不换。
 // 放在这里：之后的补中线、交叉修补、按轮廓量中线、见证都拿对过的对位算。
 if(!draft?.order_manual&&n===entry.count&&reference?.medians.length===n&&result.medians.every(m=>m?.length>=2)){
  const target=bounds(tool.svg.convertSVGPathToPaths(input.path).flat().flatMap(s=>[s.start,s.end]));
  const referenceGuide=reference.medians.map(m=>resample(fit(m,bounds(reference.medians.flat()),target)));
  const repaired=repairCorrespondence(order,entry.sequence,result.medians,referenceGuide);
  if(repaired.swapped.length){
   order=repaired.order;orderRepaired=repaired.swapped;
   for(const [a,b] of repaired.swapped){
    const [i,j]=[a-1,b-1];
    reversed[order[i]]=defaultReversed(entry.sequence[i][0],result.medians[order[i]],referenceGuide[i]);
    reversed[order[j]]=defaultReversed(entry.sequence[j][0],result.medians[order[j]],referenceGuide[j]);
   }
   if(guide.length===n)scores=order.map((j,i)=>cloudCost(resample(guide[i]),resample(result.medians[j])));
   directionFixed=directionFixed.filter(slot=>!repaired.swapped.some(([a,b])=>slot===a||slot===b));
   reasons.push('order_repaired');
  }
 }
 if(!recovery&&reference?.medians.length===n&&result.medians.every(Boolean)){
  // 提取中线覆盖不足的笔画（如 L 形折笔的薄横头未被追踪）改用参考中线，并沿垂直方向贴附到区域轮廓，
  // 消除参考字体与文津形状差异带来的偏移，逐笔动画才能按实际笔迹揭示。
  const target=bounds(tool.svg.convertSVGPathToPaths(input.path).flat().flatMap(s=>[s.start,s.end]));
  const referenceGuide=reference.medians.map(m=>resample(fit(m,bounds(reference.medians.flat()),target)));
  const cost=referenceGuide.map(a=>result.medians.map(b=>cloudCost(a,resample(b))));
  const extentOf=points=>{const b=bounds(points);return (b[2]-b[0])*(b[3]-b[1]);};
  for(let i=0;i<n;i++){
   const j=order[i];
   if(cost[i][j]>192||birdPaths.has(result.raw[j]))continue;
   const regionExtent=extentOf(tool.svg.convertSVGPathToPaths(result.raw[j]).flat().flatMap(s=>[s.start,s.end]));
   // 中线采样点落在区域外（撇折等折笔的追踪中线切了拐角）时，也改用贴附到轮廓的参考中线。
   const regionPolygons=tool.svg.convertSVGPathToPaths(result.raw[j]).map(path=>tool.svg.getPolygonApproximation(path,4));
   const medianOutside=result.medians[j].some(point=>regionPolygons.filter(poly=>tool.svg.polygonContainsPoint(poly,point)).length%2!==1);
   // 中间采样点贴边不足 1.5px（撇折拐角，栅格化后常落在填充外）在 deep 路径下也触发替换。
   const nearEdge=input.semantic_recovery&&result.medians[j].some((point,k)=>k>0&&k<result.medians[j].length-1&&[[1.5,0],[-1.5,0],[0,1.5],[0,-1.5]].some(d=>regionPolygons.filter(poly=>tool.svg.polygonContainsPoint(poly,[point[0]+d[0],point[1]+d[1]])).length%2!==1));
   // 区域里有离中线超过 80（加粗中线半宽的两倍）的墨迹（拢 的竖弯钩上部斜段没被描到）时也换：播放时这段不在加粗中线的覆盖内。
   const gap=coverageGap(result.raw[j],result.medians[j]);
   const byGap=gap>80;
   if(regionExtent>8*extentOf(result.medians[j])||medianOutside||nearEdge||byGap){
    const fold=entry.sequence[i][0]==='横折'&&recoverFoldMedian(result.raw[j],result.medians[j]);
    if(fold){
     result.medians[j]=reversed[j]?[...fold].reverse():fold;
     continue;
    }
    const segments=outlineSegments(result.raw[j]);
    const snapped=snapToOutline(snapToOutline(referenceGuide[i],segments),segments);
    const polygons=tool.svg.convertSVGPathToPaths(result.raw[j]).map(path=>tool.svg.getPolygonApproximation(path,4));
    // 草稿与 deep 路径下，贴附后的参考中线必须整体落在区域内才替换，否则宁可保留追踪中线（灾 草稿曾把捺换成大半在区外的参考中线）；提的短斜段也须核对，避免换入出区的参考线。
    const inside=(point,margin)=>(!margin||[[3,0],[-3,0],[0,3],[0,-3],[2,2],[-2,2],[2,-2],[-2,-2]].every(d=>polygons.filter(poly=>tool.svg.polygonContainsPoint(poly,[point[0]+d[0],point[1]+d[1]])).length%2===1))&&polygons.filter(poly=>tool.svg.polygonContainsPoint(poly,point)).length%2===1;
    if((draft||input.deep_recovery||byGap||entry.sequence[i][0]==='提')&&!snapped.every(point=>inside(point,nearEdge&&!medianOutside)))continue;
    // 因覆盖缺口而换时，换后的缺口必须更小。
    if(byGap&&coverageGap(result.raw[j],snapped)>=gap)continue;
    result.medians[j]=snapped;
    reversed[j]=false;
   }
  }
 }
 const pixel_patches=!recovery&&draft?.pixel_patches||[];
 result.strokes=applyPixelPatches(pixel_patches.length?result.raw:result.strokes,pixel_patches);
 // 撇折、横撇中线按「沿中心线走到折尖区域正中，再折回」重建（追踪中线会提前转弯或在折尖绕圈）；草稿整笔覆盖或手定端点的笔不动。
 // 其中「两腿按区域量」接管过的笔挂在提取结果上（fold_legs_repair，随 ...result 进候选；恢复／桥搜索的第二遍沿用第一遍已修好的中线却不再触发，记录得跟着结果走）。
 for(let i=0;i<n;i++){
  if(!['撇折','横撇'].includes(entry.sequence[i]?.[0])||!result.medians[order[i]]||draft?.median_overrides?.[i]||draft?.median_endpoints?.some(p=>p.stroke===i))continue;
  const logs=[];
  const line=acuteFoldMedian(entry.sequence[i][0],result.raw[order[i]],result.medians[order[i]],m=>logs.push(m));
  // 记录同时挂在提取结果上：恢复／桥搜索的第二遍会沿用第一遍已修好的中线却不再触发，记录要跟着结果走。
  if(line){result.medians[order[i]]=line;if(logs.includes('fold_legs_adopted')){result.fold_legs_repair=[...new Set([...(result.fold_legs_repair??[]),i+1])].sort((a,b)=>a-b);if(process.env.XG_DEBUG)console.error('[fold-legs] early loop adopted stroke',i+1,logs.join('>'));}}
 }
 let glyph={char:input.char,strokes:order.map(i=>result.strokes[i]),
  medians:order.map(i=>result.medians[i]&&(reversed[i]?[...result.medians[i]].reverse():result.medians[i]))};
 if(!recovery)for(const {stroke,point,xy} of draft?.median_endpoints??[]){
  const line=glyph.medians[stroke];
  if(line&&(point===0||point===line.length-1))line[point]=xy;
 }
 const crossing=misplacedCrossing(glyph,entry.sequence);
 if((input.deep_recovery||crossing?.sharedCut)&&!draft&&!derived){
  if(crossing&&![crossing.horizontal,crossing.vertical].some(i=>transferredSlots.has(i))){
   const fix=gridTemplate.repairCrossing(input,result,bridges,order,crossing);
   if(fix){
    const lines=[...glyph.medians],paths=[...glyph.strokes],directions=Array(n);
    for(let i=0;i<n;i++)directions[fix.order[i]]=reversed[order[i]];
    for(const i of [crossing.horizontal,crossing.vertical]){
     const j=fix.order[i],m=fix.result.medians[j];
     directions[j]=defaultReversed(entry.sequence[i][0],m,guide[i]);
     lines[i]=directions[j]?[...m].reverse():m;paths[i]=fix.result.strokes[j];
    }
    const candidateGlyph={char:input.char,strokes:paths,medians:lines};
    if(!hasMisassignedCrossing(candidateGlyph,entry.sequence)){
     glyph=candidateGlyph;result=fix.result;bridges=fix.bridges;order=fix.order;reversed=directions;
     preserve_bridges=result.preserve_bridges;
    }
   }
  }
 }
 if((crossing||appliedComponents.length)&&input.deep_recovery&&!gridSeed&&!draft&&!derived&&
    reference?.medians.length===entry.count&&glyph.medians.length===entry.count&&glyph.medians.every(m=>m?.length)){
  const trial=repairCrossingGroup(input,entry,bridges,glyph,reference,cuts=>
   generate(input,entry,models,null,template,reference,componentTemplateInput,cuts));
  if(trial&&appliedComponents.every(a=>trial.component_templates?.some(t=>t.sha256===a.template.sha256))&&
     [...transferredSlots].every(i=>trial.glyph.strokes[i]===glyph.strokes[i]&&
       JSON.stringify(trial.glyph.medians[i])===JSON.stringify(templateMedian(i)??glyph.medians[i])))return trial;
 }
 if(hasMisassignedCrossing(glyph,entry.sequence)){
  // 先按几何补齐交叉矩形；补好后整字不再被判错切就采用，不再走井字格重生成（井字格路径不跑 restore 序列，低 伪 的横外段曾因此回到撇／竖里）。
  let crossingFix=null;
  if(n===entry.count&&!draft&&!gridSeed){
   const fix=restoreCrossingRectangles(input,entry,{result,bridges,order,reversed},transferredSlots,true);
   if(fix&&fix!==DEFERRED){
    const lines=fix.order.map(i=>fix.result.medians[i]&&(fix.reversed[i]?[...fix.result.medians[i]].reverse():fix.result.medians[i]));
    const repaired={char:input.char,strokes:fix.order.map(i=>fix.result.strokes[i]),medians:lines};
    if(lines.every(Boolean)&&!hasMisassignedCrossing(repaired,entry.sequence))crossingFix={fix,repaired};
   }
  }
  if(crossingFix){
   ({result,bridges,order,reversed}=crossingFix.fix);preserve_bridges=result.preserve_bridges;glyph=crossingFix.repaired;recovery=null;search=null;
   if(guide.length===n)scores=order.map((j,i)=>cloudCost(resample(guide[i]),resample(result.medians[j])));
  }else{
  if(input.deep_recovery&&!draft&&!gridSeed){
   const seed=gridTemplate.nativeCrossingGrid(input,bridges,!!crossing?.sharedCut);
   if(seed){
    const trial=generate(input,entry,models,null,template,reference,componentTemplateInput,seed);
    if(trial.raw.length===entry.count&&trial.medians.every(Boolean)&&!trial.log.some(e=>e.cls==='error')&&
       !trial.reasons.includes('crossing_misassigned')&&appliedComponents.every(a=>trial.component_templates?.some(t=>t.sha256===a.template.sha256)))return trial;
   }
  }
  // An improved trajectory score alone cannot justify a newly broken crossing.
  if(editedLocally&&!gridSeed){
   const previous=generate(input,entry,models,null,template,reference,componentTemplateInput,null,false);
   if(previous.raw.length===entry.count&&!previous.log.some(e=>e.cls==='error')&&
      !previous.reasons.includes('crossing_misassigned')&&
      appliedComponents.every(a=>previous.component_templates?.some(t=>t.sha256===a.template.sha256)))return previous;
  }
  reasons.push('crossing_misassigned');
  }
 }
 // 按追踪中线检测到错切、但后处理后的中线让最终整字不再被判错切时（往 的竖中线绕进横的外段），同样按几何补齐交叉矩形。
 if(deferredCrossing&&!reasons.includes('crossing_misassigned')&&n===entry.count&&!draft&&!gridSeed){
  const fix=restoreCrossingRectangles(input,entry,{result,bridges,order,reversed},transferredSlots,true);
  if(fix&&fix!==DEFERRED){
   const lines=fix.order.map(i=>fix.result.medians[i]&&(fix.reversed[i]?[...fix.result.medians[i]].reverse():fix.result.medians[i]));
   const repaired={char:input.char,strokes:fix.order.map(i=>fix.result.strokes[i]),medians:lines};
   if(lines.every(Boolean)&&!hasMisassignedCrossing(repaired,entry.sequence)){
    ({result,bridges,order,reversed}=fix);preserve_bridges=result.preserve_bridges;glyph=repaired;recovery=null;search=null;
    if(guide.length===n)scores=order.map((j,i)=>cloudCost(resample(guide[i]),resample(result.medians[j])));
   }
  }
 }
 // 既有 crossing 修复未能解除错切时，再按几何补齐交叉矩形；只有新整字不再被判错切才采用。
 if(reasons.includes('crossing_misassigned')&&n===entry.count&&!draft&&!gridSeed&&!derived){
  const fix=restoreCrossingRectangles(input,entry,{result,bridges,order,reversed},transferredSlots,true);
  if(fix&&fix!==DEFERRED){
   const lines=fix.order.map(i=>fix.result.medians[i]&&(fix.reversed[i]?[...fix.result.medians[i]].reverse():fix.result.medians[i]));
   const repaired={char:input.char,strokes:fix.order.map(i=>fix.result.strokes[i]),medians:lines};
   if(lines.every(Boolean)&&!hasMisassignedCrossing(repaired,entry.sequence)){
    ({result,bridges,order,reversed}=fix);preserve_bridges=result.preserve_bridges;glyph=repaired;
    reasons.splice(reasons.indexOf('crossing_misassigned'),1);recovery=null;search=null;
   }
  }
 }
 trace('交叉修复');
 if(n===entry.count){
  const medians=[...result.medians];
  for(const [slot,region] of order.entries()){
   if(transferredSlots.has(slot)||draft?.median_endpoints?.some(p=>p.stroke===slot))continue;
   const line=glyph.medians[slot];
   const corrected=horizontalMedian(entry.sequence[slot][0],result.raw[region],line);
   if(corrected===line)continue;
   glyph.medians[slot]=corrected;
   medians[region]=reversed[region]?[...corrected].reverse():corrected;
  }
  result={...result,medians};
 }
 // 中线采样点落在区域外（捺脚、撇折拐角等处，经 系 灾 的 1 点越界）时，沿中线向内收进本笔轮廓并再多收 5px，
 // 使栅格化后边缘像素也在填充内；只动真正出区的点，区域内的中线不变（已验收字的中线不受影响）。
 glyph={...glyph,medians:glyph.medians.map((line,slot)=>templateMedian(slot)??line)};
 // 中线采样点按像素覆盖收点（与审查页栅格「像素覆盖 ≥50% 才算填充」同口径，阈值见 MEDIAN_PIXEL_COVERAGE）：
 // 之前按多边形偶奇判定「严格出区」才收，贴边 0.25 单位但所在像素只覆盖 43% 的点（焚 第 12 笔）会漏到审查端。
 const manualEndpoints=new Set((draft?.median_endpoints??[]).map(p=>p.stroke)),pulled=[];
 try{
  const polygonsOf=path=>tool.svg.convertSVGPathToPaths(path).map(p=>tool.svg.getPolygonApproximation(p,4));
  const outside=(polys,pt)=>polys.filter(poly=>tool.svg.polygonContainsPoint(poly,pt)).length%2!==1;
  const medians=glyph.medians.map((line,i)=>{
   if(!line||!glyph.strokes[i])return line;
   let coverage,polys;
   // 上游解析不支持的路径（含三次曲线）不收，维持原中线。
   try{coverage=strokeCoverage(glyph.strokes[i]);polys=polygonsOf(glyph.strokes[i]);}catch{return line;}
   // 收点目标按 3px 边距判定，再向内多收 4px。
   const settled=q=>!outside(polys,q)&&[[3,0],[-3,0],[0,3],[0,-3],[2,2],[-2,2],[2,-2],[-2,-2]].every(d=>!outside(polys,[q[0]+d[0],q[1]+d[1]]));
   // 语义恢复路径下，贴边不足 1.5px 的中间采样点也收（撇折拐角栅格化后常落在填充外）。
   const margin=input.semantic_recovery?1.5:0;
   const pulledLine=pullMedianByCoverage(line,coverage,settled,{manualEndpoint:manualEndpoints.has(i),
    extraInterior:pt=>outside(polys,pt)||margin>0&&[[margin,0],[-margin,0],[0,margin],[0,-margin]].some(d=>outside(polys,[pt[0]+d[0],pt[1]+d[1]]))});
   if(!pulledLine)return line;
   pulled.push(i+1);
   return pulledLine.line;
  });
  glyph={...glyph,medians};
 }catch{}
 if(pulled.length)result.log.push({cls:'info',message:`中线按像素覆盖收点（阈值 ${MEDIAN_PIXEL_COVERAGE}，端点 ≤4 单位）：第 ${pulled.join('、')} 笔`});
 // 草稿里的整笔中线覆盖（修桥区无法逐点拖动拐角时用）：采样点须全部落在本笔轮廓内才采用。
 // 草稿里的整笔中线覆盖（修桥区无法逐点拖动拐角时用）：采样点须全部落在该笔区域原始轮廓内才采用。
 for(const [stroke,line] of Object.entries(draft?.median_overrides??{})){
  const i=Number(stroke);
  if(!Array.isArray(line)||line.length<2||!glyph.medians[i])continue;
  try{
   // 用区域原始轮廓判定（最终笔画路径里的接口面小环会被奇偶规则当成孔）。
   const region=result.raw[order[i]];
   const polys=tool.svg.convertSVGPathToPaths(region).map(path=>tool.svg.getPolygonApproximation(path,4));
   if(line.every(pt=>polys.filter(poly=>tool.svg.polygonContainsPoint(poly,pt)).length%2===1))glyph.medians[i]=line.map(pt=>[...pt]);
  }catch{}
 }
 if(recoveredContours)reasons.push('uncertain_stroke_correspondence');
 // 缺原生角点的交叉错切（OpenSpec repair-crossing-stroke-ownership，诿 的横右段并进竖）：所有对应与中线阶段之后、笔序已是最终状态时，
 // 按横带上下缘与竖缘的实际轮廓交点构造端点补交叉矩形；只收「不再错切、笔数不变、其余笔区域逐笔不变」的结果，否则原桥不动。
 if(allowLocalRepair&&reasons.includes('crossing_misassigned')&&!draft&&glyph.strokes.length===entry.count&&glyph.medians.every(Boolean)){
  // 以最终笔序的 glyph 为准（此处的 result／order 未必还是最终对应）：按槽位恒等映射构造状态，修好后再把 result／order 换成修后的切分。
  // 方向标志按槽位从候选的 per-region reversed 带过来，未动的笔保持原来的播放方向。
  const glyphState={bridges,result:{raw:glyph.strokes,strokes:glyph.strokes,medians:glyph.medians,preserve_bridges},order:glyph.strokes.map((_,k)=>k),reversed:glyph.strokes.map((_,k)=>!!reversed[order[k]])};
  const fix=repairCrossingFromOutline(input,entry,glyphState);
  if(fix){
   const lines=fix.order.map(i=>fix.result.medians[i]&&(fix.reversed[i]?[...fix.result.medians[i]].reverse():fix.result.medians[i]));
   const repaired={char:input.char,strokes:fix.order.map(i=>fix.result.strokes[i]),medians:lines};
   // 其余笔区域不变：重提会重新序列化路径，按轮廓顶点集合比较而不是字符串。
   const sameOutline=(a,b)=>{const va=pathVerticesOf(a),vb=pathVerticesOf(b);return va.length===vb.length&&va.every(p=>vb.some(q=>Math.abs(q[0]-p[0])<0.01&&Math.abs(q[1]-p[1])<0.01));};
   const others=glyph.strokes.every((path,k)=>k===fix.slot_pair[0]||k===fix.slot_pair[1]||sameOutline(fix.result.raw[fix.order[k]],path));
   if(lines.every(Boolean)&&others&&!hasMisassignedCrossing(repaired,entry.sequence)){
    ({result,bridges,order,reversed}=fix);preserve_bridges=result.preserve_bridges;glyph=repaired;
    if(guide.length===n)scores=order.map((j,slot)=>cloudCost(resample(guide[slot]),resample(result.medians[j])));
    reasons.splice(reasons.indexOf('crossing_misassigned'),1);
    outline_crossing=fix.added;
   }
  }
 }
 // 撇竖接缝证据不足（亻 槽位两笔不像撇竖，僎）：所有阶段之后在最终 glyph 上按槽位枚举接点对与错刀组合重提，只收两笔 medianShape 成立、
 // 笔数不变、其余笔按引导线认领的结果；无解时把证据记进候选（OpenSpec recover-supported-ren-shoulder-seams）。
 if(!draft&&shoulders.length&&glyph.strokes.length===entry.count&&glyph.medians.every(Boolean)){
  const checks=shoulderChecks({raw:result.raw,order,medians:result.medians},bridges,shoulders);
  for(const check of checks.filter(c=>c.kind==='亻'&&c.status==='insufficient')){
   const glyphState={bridges,result:{raw:glyph.strokes,strokes:glyph.strokes,medians:glyph.medians,preserve_bridges},order:glyph.strokes.map((_,k)=>k),reversed:glyph.strokes.map((_,k)=>!!reversed[order[k]])};
   const fix=recoverShoulderSeam(input,entry,glyphState,{kind:check.kind,slot:check.slot,strokes:check.strokes},guide);
   shoulderSeam=fix.resolved?{slot:check.slot,strokes:check.strokes,attempts:fix.attempts,edits:fix.edits}:{slot:check.slot,strokes:check.strokes,reason:fix.reason,attempts:fix.attempts,candidate_cuts:fix.candidate_cuts,removable:fix.removable,failures:fix.failures};
   if(fix.resolved){
    const lines=fix.order.map(i=>fix.result.medians[i]&&(fix.reversed[i]?[...fix.result.medians[i]].reverse():fix.result.medians[i]));
    glyph={char:input.char,strokes:fix.order.map(i=>fix.result.strokes[i]),medians:lines};
    ({result,bridges,order,reversed}=fix);preserve_bridges=result.preserve_bridges;
    if(guide.length===n)scores=order.map((j,slot)=>cloudCost(resample(guide[slot]),resample(result.medians[j])));
    break;
   }
  }
 }
 // 包围部件的角部（OpenSpec recover-enclosure-corner-cuts）最后一步：接触／交叉修复按原生刀重建桥集，会把早先补的角刀丢掉（屑）；
 // 整字定稿前再按「补角刀、去掉一条拆开折笔的刀」试一次，只按受影响槽位的轨迹代价增益采纳，未变槽位的笔画与已调中线原样保留。
 if(allowLocalRepair&&!draft&&glyph.strokes.length===entry.count&&result.medians.every(m=>m?.length)&&enclosureCornerCandidates(input,bridges,{terminal:hasFoldedEnclosure(entry)}).length){
  const priorOrder=[...order],priorRaw=[...result.raw],priorBridges=[...bridges];
  const fix=refineLocalCuts(input,entry,{result,bridges,order,reversed},reference,guide,transferredSlots,{cornerOnly:true});
  if(fix){
   const added=fix.bridges.filter(b=>!bridges.some(x=>bridgeKey(x)===bridgeKey(b))),removed=bridges.filter(b=>!fix.bridges.some(x=>bridgeKey(x)===bridgeKey(b)));
   const strokes=[...glyph.strokes],medians=[...glyph.medians];
   fix.order.forEach((j,i)=>{if(fix.result.raw[j]===priorRaw[priorOrder[i]])return;strokes[i]=fix.result.strokes[j];medians[i]=fix.result.medians[j]&&fix.reversed[j]?[...fix.result.medians[j]].reverse():fix.result.medians[j];});
   glyph={...glyph,strokes,medians};
   ({result,bridges,order,reversed}=fix);preserve_bridges=result.preserve_bridges;
   if(guide.length===entry.count)scores=order.map((j,i)=>cloudCost(resample(guide[i]),resample(result.medians[j])));
   if(added.length===1){const cand=enclosureCornerCandidates(input,priorBridges,{terminal:hasFoldedEnclosure(entry)}).find(c=>bridgeKey(c.cut)===bridgeKey(added[0]));enclosureCuts=[...(enclosureCuts??[]).filter(k=>bridges.some(b=>bridgeKey(b)===bridgeKey(k.added))),{added:added[0],removed:removed[0]??null,...(cand?{probes:cornerProbes(cand)}:{})}];}
  }
 }
 trace('包围角部终步');
 if(!draft&&!gridSeed&&allowLocalRepair&&n===entry.count&&!pixel_patches.length&&glyph.medians.every(m=>m?.length>=2)){
  const fix=repairCompoundCrossing(input,entry,{raw:result.raw,order,bridges,guide,bands:crossing_bands??[],lines:glyph.medians},transferredSlots);
  if(fix){
   const directions=Array(n),strokes=[...glyph.strokes],lines=[...glyph.medians];
   fix.order.forEach((region,slot)=>{
    if(!fix.slots.includes(slot)){directions[region]=reversed[order[slot]];return;}
    const line=fix.result.medians[region];
    directions[region]=defaultReversed(entry.sequence[slot][0],line,guide[slot]);
    strokes[slot]=fix.result.strokes[region];
    lines[slot]=directions[region]?[...line].reverse():line;
   });
   glyph={...glyph,strokes,medians:lines};
   ({result,order,bridges}=fix);
   crossing_bands=[...(crossing_bands??[]),fix.band];
   reversed=directions;
   preserve_bridges=result.preserve_bridges;
   if(guide.length===n)scores=order.map((j,i)=>cloudCost(resample(guide[i]),resample(result.medians[j])));
  }
 }
 if(!draft&&!gridSeed&&allowLocalRepair&&!pixel_patches.length&&n===entry.count){
  const fixed=repairFoldNeighbours(input,entry,{result,bridges,order,reversed,guide},transferredSlots);
  if(fixed){
   const lines=[...glyph.medians],strokes=[...glyph.strokes];
   fixed.order.forEach((region,slot)=>{
    if(fixed.result.raw[region]===result.raw[order[slot]]&&fixed.reversed[region]===reversed[order[slot]])return;
    const line=fixed.result.medians[region];
    strokes[slot]=fixed.result.strokes[region];
    lines[slot]=fixed.reversed[region]?[...line].reverse():line;
   });
   ({result,bridges,order,reversed}=fixed);glyph={...glyph,strokes,medians:lines};
   preserve_bridges=result.preserve_bridges;
   if(guide.length===n)scores=order.map((j,i)=>cloudCost(resample(guide[i]),resample(result.medians[j])));
  }
 }
 // 两个槽位的偏差可能相抵：整字笔数凑对也要逐槽位核对，偏差的候选继续按笔数不符阻断。
 if(!draft&&input.deep_recovery&&scopes?.every(Boolean)&&guide.length===entry.count){
  // 相抵偏差的阻断只在槽位归属没有歧义时启用：两盒不重叠、每个区域都唯一落在一个盒里。
  const finalRegions={raw:glyph.strokes};
  const boxes=scopes.map(scope=>scope.box);
  const disjoint=boxes.every(Boolean)&&boxes[0][2]<=boxes[1][0]+1;
  // 有区域落不进任何槽位（槽位轮廓不完整）就不报，避免把归属失败当成槽位偏差（鸺 的休、儆 的敬）。
  const report=disjoint&&!slotOfRegions(finalRegions,scopes).includes(-1)?slotCountReport(finalRegions,scopes,atoms,input.char,layout.operandList):null;
  countSlots=report;
  if(report?.some(x=>x.actual!==x.expected))reasons.push('stroke_count_mismatch');
 }
 if(frameProof&&!frameSlotsMatch(frameProof,glyph.strokes,entry.sequence))reasons.push('crossing_misassigned');
 // 直笔的起笔／收笔不绕行衬尖（丫 的竖从笔身起笔）。
 glyph={...glyph,medians:glyph.medians.map((line,k)=>line?trimSerifJog(entry.sequence[k]?.[0],line):line)};
 // 逐笔中线按轮廓量（OpenSpec recompute-medians-from-outline D2）：定稿前替换每一笔的中线，后续的守卫、模板与重试拿到的都是同一套中线。
 const outlined=outlineMedianPass({glyph,log:result.log},entry,draft);
 glyph=outlined.glyph;result.log=outlined.log;
 for(const key of ['median_source','median_replaced','median_notes','stroke_witness'])if(outlined[key]!==undefined)result[key]=outlined[key];
 // 人工翻转过方向的区域（direction_manual）：按轮廓量换了中线之后再按这个方向存——与修桥区展示的方向一致（否则播放面板又按规则的走向画了）
 if(manualRegions.length&&order.length===glyph.medians.length)glyph={...glyph,medians:glyph.medians.map((line,slot)=>{const region=order[slot];if(!manualRegions.includes(region)||!line||line.length<2)return line;const traced=result.medians[region],shown=traced?.length>=2?(reversed[region]?[...traced].reverse():traced):null;return shown&&!sameDirection(line,shown)?[...line].reverse():line;})};
 // 区域方向标记 reversed[区域] 不随中线替换而变：它是修桥区的约定——相对重新提取的追踪中线要不要反转，这里返回的就是这么算的；
 // 按新中线重算会把追踪中线与书写方向相反的笔倒过来（刷新脚本的回归，见 app/server/candidate-directions.mjs）。
 trace('定稿');
 return {...input,...result,...(templateNotes.length?{log:[...(result.log??[]),...templateNotes]}:{}),...(deferredBands.length?{deferred_bands:deferredBands}:{}),...(rejectedComponents.length?{rejected_components:rejectedComponents}:{}),...(recoveredContours?{contour_correspondence:recoveredContours}:{}),...(crossing_bands?.length?{crossing_bands:crossingBandsRecord(crossing_bands)}:{}),...(enclosureCuts?.length?{enclosure_cuts:enclosureCuts}:{}),preserve_bridges,expected_count:entry.count,code:entry.code,sequence:entry.sequence,guide,bridges,order,reversed,scores,
  stroke_order_policy:{id:'zh-cn-default-v3',rules:strokeOrderRules,sequence_source:'hanzi-chai',manual_override:!!(draft?.order&&draft?.reversed)&&!recovery},...(directionFixed.length?{direction_fixed:directionFixed}:{}),direction_manual:Array.isArray(draft?.direction_manual)?draft.direction_manual:[],
  ...(orderRepaired.length?{order_repaired:orderRepaired}:{}),...(draft?.order_manual?{order_manual:true}:{}),
  ...(recovery&&draft?{recovery_from_draft:draft.updated_at||null}:{}),
  reference:search
   ?searchGuide==='reference'
    ?{source:'makemeahanzi-medians',sha256:reference.sha256,role:'bridge_search',resolved:search.resolved,score:search.score,attempts:search.attempts,...(search.reason?{reason:search.reason}:{}),...(search.local?{local:search.local}:{})}
    :{source:'hanzi-chai-skeleton',role:'bridge_search',resolved:search.resolved,score:search.score,attempts:search.attempts,...(search.reason?{reason:search.reason}:{}),...(search.local?{local:search.local}:{})}
   :draft?.reference||referenceMatch,
  ...(!draft&&shoulders.length?{shoulder_checks:shoulderChecks({raw:result.raw,order,medians:result.medians},bridges,shoulders),shoulder_reviews:shoulderReviews}:{}) ,
  reasons:[...new Set(reasons)],review:'pending',status:reasons.length?'needs_review':'awaiting_geometry',method:recovery?(searchGuide==='reference'?'median_guided_bridge':'skeleton_guided_bridge'):draft?'saved_bridges':transfer?.strokes?'component_bridge_transfer':referenceMatch?'median_guided_correspondence':'native_vector',
  ...(pixel_patches.length?{pixel_patches}:{}),
  ...(countSlots?{count_slots:countSlots}:{}),
 ...(shoulderSeam?{shoulder_seam:shoulderSeam}:{}),
 ...(outline_crossing?{outline_crossing:outline_crossing}:{}),
  ...(component_template||slotTemplates.length?{component_template,component_templates:[...slotTemplates,...(derived?.template.parts?.map(({char,component,slot,sourceSlot,sha256,kind})=>({char,component,slot,sourceSlot,sha256,kind}))??(derived?[component_template]:[])),...appliedComponents.map(({template,foldedContour,scope})=>({
   ...(foldedContour?{folded_contour:true}:{}),
   char:template.char,component:template.component,sourceSlot:template.sourceSlot,slot:template.slot,sha256:template.sha256,
    // 嵌套模板记路径（OpenSpec nested-operand-templates D8）；⿰ 的范围收不全改走补集／引导线时记 scope。
    ...(Array.isArray(template.slot)?{path:template.slot}:{}),...(scope?{scope}:{})
  }))]}:{}),
  glyph};
}
