// 自动验收的共享只读判定。新候选（applyReviewGate）、旧记录读取（accepted）和历史复判
// 都把同一组输入交给这里，输出判据版本、候选修订、产物哈希、阻断原因、可疑笔号和缺测项。
// 1024 栅格几何仍是前置条件；没有几何或加粗中线覆盖面积时只能给出「证据不足」。
import crypto from 'node:crypto';
import {strokeReview} from './stroke-review.mjs';
import {misplacedCrossing} from './crossing-ownership.mjs';
import {strokeGeometryReview,undercoveredMedianChecks} from './stroke-geometry.mjs';

export const CRITERION_VERSION='2026-12-16.outline1';
// 阻断原因存在时不能自动放行，也不能由人工直接验收。
// 接缝：撇竖共边尖折或适用接缝证据不足时阻断；歧义只提示复看。中线覆盖不足的高置信命中（区域大而中线只是一段、区域只剩参考笔的一角）阻断，可疑档只进可疑笔。
export const BLOCKING=['stroke_count_mismatch','medians_incomplete','extraction_error','composite_difference','empty_strokes','fragmented_strokes','median_points_outside','median_undercovered','region_bulge','crossing_misassigned','shoulder_sharp_fold','shoulder_insufficient'];
// 软性原因只要求人工播放确认。
export const SOFT=['uncertain_stroke_correspondence','stroke_playback_review'];
export const GEOMETRY_FLAGS=['composite_difference','empty_strokes','fragmented_strokes','median_points_outside'];

const sha256=value=>crypto.createHash('sha256').update(value).digest('hex');

export function judgeAcceptance({char,glyph,sequence,geometry=null,reasons=[],log=null,reference=null,guide=null,stroke_witness=null,revision=null,atoms=null,shoulder_checks=null}){
 if(!glyph||!Array.isArray(glyph.strokes)||!Array.isArray(glyph.medians)||!Array.isArray(sequence))throw Error('判定输入不完整');
 const blocking=new Set(),carried=new Set();
 // 几何、交叉、笔数和提取错误由当前输入重新计算；其余生成阶段的原因随候选携带并视为阻断。
 // 区域鼓包也按当前输入重新计算：见证在判定前按当前轮廓与中线重算（修桥、刷新中线之后可能已经干净），
 // 候选 reasons 里残留的 region_bulge 不再自带阻断——否则一次命中就永远洗不掉（绽 第 9 笔的鳞曾被误报，中线规则改对后候选仍带着它）。
 const recomputed=[...GEOMETRY_FLAGS,'crossing_misassigned','stroke_count_mismatch','extraction_error','region_bulge'];
 for(const reason of reasons){
  if(recomputed.includes(reason)||reason==='stroke_playback_review')continue;
  if(reason==='uncertain_stroke_correspondence')carried.add(reason);
  else blocking.add(reason);
 }
 if(glyph.strokes.length!==sequence.length||glyph.medians.length!==sequence.length)blocking.add('stroke_count_mismatch');
 else if(glyph.medians.some(m=>!Array.isArray(m)||m.length<2))blocking.add('medians_incomplete');
 const missing=[];
 if(!log)missing.push('log');
 else if(log.some(e=>e.cls==='error'))blocking.add('extraction_error');
 if(!geometry)missing.push('geometry');
 else{
  if(geometry.missing_px>3||geometry.overflow_px>3)blocking.add('composite_difference');
  if(geometry.empty_strokes?.length)blocking.add('empty_strokes');
  if(geometry.fragmented_strokes?.length)blocking.add('fragmented_strokes');
  if(geometry.strokes?.some(s=>s.median_points_outside>0))blocking.add('median_points_outside');
 }
 const hit=misplacedCrossing(glyph,sequence);
 if(hit)blocking.add('crossing_misassigned');
 const crossing=hit?{horizontal:hit.horizontal+1,vertical:hit.vertical+1}:null;
 // 单人旁撇竖接缝：最终候选的逐处判定（补像素前的原生区域上测得）。尖折与证据不足阻断并给出两笔笔号，歧义进入复看。
 const shoulder=[];
 for(const check of shoulder_checks??[]){
  const strokes=(check.strokes??[]).filter(n=>Number.isInteger(n)&&n>=1&&n<=sequence.length);
  if(check.status==='sharp_fold'){blocking.add('shoulder_sharp_fold');shoulder.push({strokes,rule:'撇竖接缝尖折',detail:check.reason});}
  else if(check.status==='insufficient'){blocking.add('shoulder_insufficient');shoulder.push({strokes,rule:'撇竖接缝证据不足',detail:check.reason});}
  else if(check.status==='ambiguous')shoulder.push({strokes,rule:'撇竖接缝歧义',detail:check.reason,suspect:true});
 }
 // 可疑笔只按参考形状（没有参考用骨架引导）判；播放覆盖面积不再参与判定（OpenSpec median-bridge-witness）。
 const signal=strokeReview(glyph,sequence,reference,guide);
 if(!signal){
  if(!blocking.has('stroke_count_mismatch'))missing.push('reference_or_guide');
 }
 const suspect=signal?.suspect_strokes??[];
 // 按笔名的中线形状与重复部件检查：命中笔号并入可疑笔，规则与度量单独记录。
 const geometryReview=strokeGeometryReview(glyph,sequence,{atoms});
 // 中线覆盖不足：参考来源与参考比对相同（参考中线，缺时用骨架引导）；高置信命中阻断，可疑档并入可疑笔，缺参考只记证据不足。
 const coverageHits=undercoveredMedianChecks(glyph,sequence,reference?.length===sequence.length?reference:guide);
 for(const hit of coverageHits){
  if(hit.confidence==='high')blocking.add('median_undercovered');
  else if(hit.confidence==='insufficient'&&!missing.includes('reference_or_guide'))missing.push('reference_or_guide');
 }
 // 区域鼓包见证：中线解释不了自己那笔的区域——生成时按剖面算好（候选 stroke_witness[k]，中线按轮廓量开启时才有）。
 // 单腿笔名的鼓包是桥把别笔的墨切给了它（绿 第 6 笔横），阻断；折笔腿的先进可疑笔（腿交界的厚角块还没定标，校准后改硬）。
 // 模块算不出中线的笔没有剖面，记证据不足；没有 stroke_witness 的旧候选不判也不记。
 const singleLeg=feature=>!/折|钩|弯|横撇|撇点/.test(feature??'');
 const witnessChecks=[];
 if(Array.isArray(stroke_witness)&&stroke_witness.length===sequence.length){
  for(const [k,w] of stroke_witness.entries()){
   if(!w)continue;
   if(w.insufficient){if(!missing.includes('witness'))missing.push('witness');witnessChecks.push({stroke:k+1,rule:'见证证据不足',detail:w.insufficient,confidence:'insufficient'});continue;}
   for(const b of w.bulges??[]){
    const high=singleLeg(sequence[k]?.[0]);
    if(high)blocking.add('region_bulge');
    witnessChecks.push({stroke:k+1,rule:'区域鼓包',detail:`腿 ${b.leg} ${b.s}% 处${b.side}半宽 ${b.h}，笔身 ${b.base}${high?'':'（折笔腿，待定标）'}`,confidence:high?'high':'medium'});
   }
  }
 }
 const stroke_checks=[...geometryReview.hits,...coverageHits.filter(h=>h.confidence!=='insufficient'),...witnessChecks,...shoulder.flatMap(({strokes,rule,detail})=>strokes.map(stroke=>({stroke,rule,detail})))];
 for(const {stroke} of witnessChecks)if(!suspect.includes(stroke))suspect.push(stroke);
 for(const {stroke} of stroke_checks)if(!suspect.includes(stroke))suspect.push(stroke);
 for(const {strokes} of shoulder)for(const stroke of strokes)if(!suspect.includes(stroke))suspect.push(stroke);
 suspect.sort((a,b)=>a-b);
 const requires_review=carried.size>0||suspect.length>0||missing.length>0;
 const soft=[...carried];
 if(requires_review&&!soft.includes('stroke_playback_review'))soft.push('stroke_playback_review');
 const verdict=blocking.size?'needs_review':missing.length?'insufficient':requires_review?'needs_review':'machine_pass';
 return {criterion:CRITERION_VERSION,char,revision,glyph_sha256:sha256(JSON.stringify(glyph)),
  blocking:[...BLOCKING.filter(r=>blocking.has(r)),...[...blocking].filter(r=>!BLOCKING.includes(r))],soft,suspect_strokes:suspect,stroke_checks,shoulder_checks:shoulder_checks??[],crossing,
  missing_evidence:missing,requires_review,verdict,reasons:[...BLOCKING.filter(r=>blocking.has(r)),...[...blocking].filter(r=>!BLOCKING.includes(r)),...soft]};
}

// 写入候选时的合法性校验：加粗中线覆盖面积若存在必须是 ink 以内的整数。
export function validateCoverage(geometry){
 const tau=geometry?.median_uncovered_px;
 if(tau!==undefined&&(!Number.isSafeInteger(tau)||tau<0||tau>geometry.ink_px))throw Error('加粗中线未覆盖面积无效');
}
