import assert from 'node:assert/strict';
import {outlineMedianForStroke} from '../lib/bridges/outline-median.mjs';
import {directionMismatches} from '../server/candidate-directions.mjs';
import {assertMedianLikeProduct} from './helpers/medians.mjs';
// 与已验收产物比：轮廓与笔序逐点相同；中线按轮廓量开启后换了来源（冻结产物里是老算法的），逐笔验同向与在本笔内
const assertGlyphLikeProduct=(candidate,char)=>{const final=JSON.parse(fs.readFileSync(`data/reviewed/${char}.json`));assert.deepEqual(candidate.glyph.strokes,final.strokes);candidate.glyph.medians.forEach((m,i)=>assertMedianLikeProduct(m,final.medians[i],candidate.glyph.strokes[i],`${char} 第 ${i+1} 笔中线`,{exact:true,char}));};
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import net from 'node:net';
import {createHash} from 'node:crypto';
import {generate} from '../lib/production-core.mjs';
import {endpointsFor} from '../lib/bridge-core.mjs';
import {bridgeKey} from '../lib/bridges/shared.mjs';
import {CRITERION_VERSION,judgeAcceptance} from '../lib/bridges/acceptance-judgment.mjs';
import {skeleton} from '../lib/bridges/skeleton.mjs';
async function freePort(){const probe=net.createServer();await new Promise((resolve,reject)=>{probe.once('error',reject);probe.listen(0,'127.0.0.1',resolve);});const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));return port;}
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'songti-production-')),port=Number(process.env.PRODUCTION_TEST_PORT)||await freePort(),base='http://127.0.0.1:'+port;
const child=spawn(process.execPath,['app/server/index.mjs'],{env:{...process.env,PORT:String(port),DATA_DIR:dir},stdio:['ignore','pipe','pipe']});
const call=async(route,body,origin=base)=>{const response=await fetch(base+route,body?{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(body)}:{});return {status:response.status,value:await response.json()};};
try{
 await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>reject(Error('Server exited '+code)));child.stdout.once('data',resolve);});
 const catalog=await call('/api/catalog');assert.equal(catalog.value.gsc_count,8105);assert.equal(catalog.value.total,8105);
 assert.equal(catalog.value.rows.length,20);
 const sample=(await call('/api/transfer-sample')).value;
 const sampleList=(await call('/api/catalog?operator=⿰')).value;
 assert.equal(sampleList.total,20);
 assert.deepEqual(sampleList.rows.map(r=>r.char),sample.map(r=>r.char));
 assert.equal(new Set(sample.map(r=>r.source)).size,19);
 const firstSample=(await call('/api/transfer-sample?round=1')).value;
 assert.equal(firstSample.length,20);
 assert.ok(firstSample.every(row=>!sample.some(next=>next.char===row.char)));
 const item=sample[0], checkedSample={char:item.char,revision:item.revision,decision:'needs_repair',note:'接点测试'};
 assert.equal((await call('/api/transfer-sample',{...checkedSample,revision:'stale'})).status,400);
 assert.equal((await call('/api/transfer-sample',checkedSample)).status,200);
 assert.equal((await call('/api/transfer-sample')).value[0].review.note,checkedSample.note);
 assert.ok(!fs.existsSync(path.join(dir,'reviews',item.char.codePointAt(0).toString(16)+'.json')));
 const secondPage=await call('/api/catalog?offset=20');assert.equal(secondPage.value.rows.length,20);assert.ok(!catalog.value.rows.some(a=>secondPage.value.rows.some(b=>a.char===b.char)));
 assert.equal(catalog.value.rows[0].status,'not_generated');
 const biFirst=await call('/api/catalog?batch=bi31'),biLast=await call('/api/catalog?batch=bi31&offset=20');assert.equal(biFirst.value.total,31);assert.equal(biFirst.value.rows.length,20);assert.equal(biLast.value.rows.length,11);assert.equal(biFirst.value.rows[0].char,'㧙');assert.ok([...biFirst.value.rows,...biLast.value.rows].some(r=>r.tier===0),'Include non-GSC regression targets');
 assert.equal((await call('/api/catalog?batch=unknown')).status,400);
 assert.equal((await call('/api/character?char=not-a-character')).status,400);
 assert.equal((await call('/api/generate',{char:'一'},'http://invalid.example')).status,403);
 const generated=await call('/api/generate',{char:'一'});assert.equal(generated.status,200);assert.equal(generated.value.glyph.strokes.length,1);
 const wood=await call('/api/generate',{char:'朽'});
 assert.equal(wood.status,200);
 const right=bridge=>bridge.every(([x])=>x>500);
 const source=JSON.parse(fs.readFileSync('data/font-inputs/673d.json'));
 assert.deepEqual(wood.value.bridges.filter(right).map(bridgeKey).sort(),[...endpointsFor(source).bridges].filter(right).map(bridgeKey).sort());
 const [k,m,n,o,r,p,q]=[[284.672,621.568],[219.136,621.568],[202.752,591.872],[219.136,410.624],[284.672,591.872],[284.672,468.992],[284.672,490.496]];
 assert.deepEqual(wood.value.bridges.filter(bridge=>!right(bridge)).map(bridgeKey).sort(),[[k,m],[m,o],[n,r],[r,k],[p,q]].map(bridgeKey).sort());
 assert.equal(wood.value.glyph.strokes.length,8);
 assert.ok(wood.value.reasons.includes('stroke_count_mismatch'));
 const freshHalf=(await call('/api/generate',{char:'半'})).value;
 const catalogData=JSON.parse(fs.readFileSync('data/catalog.json'));
 const oldHalf={...freshHalf,...generate(freshHalf,catalogData.characters['半'],catalogData.models,{
   hash:freshHalf.hash,auto_recovery:false,bridges:[
    [[475.136,514.048],[475.136,484.352]],[[543.744,484.352],[543.744,514.048]],
    [[475.136,514.048],[543.744,514.048]],[[475.136,484.352],[543.744,484.352]],
    [[475.136,277.504],[543.744,277.504]],
   ],
 }),revision:'legacy-half',status:'machine_pass',reasons:[]};
 fs.mkdirSync(path.join(dir,'reviews'),{recursive:true});
 fs.mkdirSync(path.join(dir,'reviewed'),{recursive:true});
 fs.writeFileSync(path.join(dir,'auto/534a.json'),JSON.stringify(oldHalf));
 fs.writeFileSync(path.join(dir,'reviewed/半.json'),JSON.stringify(oldHalf.glyph));
 fs.writeFileSync(path.join(dir,'reviews/534a.json'),JSON.stringify({
  revision:oldHalf.revision,decision:'automatic_pass',confirmed:false,
  glyph_sha256:createHash('sha256').update(JSON.stringify(oldHalf.glyph)).digest('hex'),
 }));
 const rejectedHalf=(await call('/api/character?char=半')).value;
 assert.equal(rejectedHalf.accepted,false);
 assert.equal(rejectedHalf.review,'pending');
 assert.equal(rejectedHalf.candidate.status,'stale');
 assert.ok(rejectedHalf.candidate.reasons.includes('crossing_misassigned'));
 const rebuiltHalf=(await call('/api/generate',{char:'半'})).value;
 assert.equal(rebuiltHalf.glyph.strokes.length,5);
 assert.ok(!rebuiltHalf.reasons.includes('crossing_misassigned'));
 assert.ok(rebuiltHalf.glyph.medians[4].at(-1)[1]<0);
 const revision=generated.value.revision,body={char:'一',revision};
 assert.equal((await call('/api/review',{...body,decision:'reviewed_pass',confirmed:true})).status,400,'Do not approve before geometry checks');
 assert.equal((await call('/api/check',{...body,revision:'stale',metrics:{}})).status,400);
 assert.equal((await call('/api/check',{...body,metrics:{ink_px:-1,strokes:[]}})).status,400);
 // 存档候选的逐笔 median_points 是老中线的点数；/api/check 按候选核对点数，中线按轮廓量后点数不同，按新生成的候选更新
 const stored=JSON.parse(fs.readFileSync('data/auto/4e00.json')).geometry;
 const measured={...stored,strokes:stored.strokes.map((s,i)=>({...s,median_points:generated.value.glyph.medians[i].length}))};
 // 证据缺口不自动放行：候选缺提取日志 → 判 insufficient、不落盘；覆盖面积不再是证据项（median-bridge-witness：并集覆盖不参与判定）。
 // 生成的候选带 stroke_witness（判定前按当前轮廓重算，不信存下来的旧值——往里塞证据不足会被重算覆盖，见 acceptance-judgment 的单元测试）
 const witnessFile=path.join(dir,'auto/4e00.json');
 // 开关关闭（OUTLINE_MEDIANS=off）时没有 stroke_witness，这两句只在新规则开启时验
 if(process.env.OUTLINE_MEDIANS!=='off'){
 assert.ok(Array.isArray(generated.value.stroke_witness),'生成的候选带 stroke_witness');
 assert.ok(generated.value.stroke_witness.every(w=>!w||Array.isArray(w.bulges)||typeof w.insufficient==='string'));
 }
 const logKept=JSON.parse(fs.readFileSync(witnessFile)).log;
 const withLog=log=>{const c=JSON.parse(fs.readFileSync(witnessFile));c.log=log;fs.writeFileSync(witnessFile,JSON.stringify(c));};
 withLog(null);
 const insufficient=(await call('/api/check',{...body,metrics:measured})).value;
 assert.equal(insufficient.status,'needs_review');
 assert.equal(insufficient.automatic_review.verdict,'insufficient');
 assert.ok(insufficient.automatic_review.missing_evidence.includes('log'));
 assert.equal((await call('/api/character?char=一')).value.review,'pending','Evidence gaps never save an automatic approval');
 withLog(logKept);
 measured.median_uncovered_px=1491;
 assert.ok(measured,'First run the browser pilot to obtain real measurements');
 assert.equal((await call('/api/check',{...body,metrics:measured})).value.status,'machine_pass');
 assert.equal((await call('/api/character?char=一')).value.review,'automatic_pass');
 assert.ok(fs.existsSync(path.join(dir,'reviewed/一.json')),'Automatic checks must write the final glyph immediately');
 // 共享判定：接口回读的判定与用同一输入直接计算的结果逐字段相同，并带判据版本、修订和产物哈希。
 const judged=(await call('/api/character?char=一')).value.candidate;
 assert.deepEqual(judged.automatic_review,judgeAcceptance({char:'一',glyph:judged.glyph,sequence:catalogData.characters['一'].sequence,geometry:judged.geometry,
  reasons:judged.reasons,log:judged.log,reference:JSON.parse(fs.readFileSync('vendor/makemeahanzi-medians/一.json')).medians,guide:judged.guide,revision:judged.revision,atoms:skeleton('一',catalogData.models)}));
 assert.equal(judged.automatic_review.criterion,CRITERION_VERSION);
 assert.equal(judged.automatic_review.glyph_sha256,createHash('sha256').update(JSON.stringify(judged.glyph)).digest('hex'));
 // 人工退回优先于自动落盘：退回后即使几何与判定全部通过也不写自动产物、不改人工记录。
 const san=(await call('/api/generate',{char:'三'})).value;
 assert.equal(san.glyph.strokes.length,3);
 assert.equal((await call('/api/review',{char:'三',revision:san.revision,decision:'needs_review',confirmed:true,reason:'人工审查需修复'})).status,200);
 const sanStored=JSON.parse(fs.readFileSync('data/auto/4e09.json')).geometry;
 const sanMetrics={...sanStored,strokes:sanStored.strokes.map((s,i)=>({...s,median_points:san.glyph.medians[i].length})),median_uncovered_px:500};
 assert.equal((await call('/api/check',{char:'三',revision:san.revision,metrics:sanMetrics})).value.status,'machine_pass');
 const sanAfter=(await call('/api/character?char=三')).value;
 assert.equal(sanAfter.candidate.status,'machine_pass');
 assert.equal(sanAfter.accepted,false);
 assert.equal(sanAfter.review,'needs_review','A human rejection outranks a passing automatic check');
 assert.ok(!fs.existsSync(path.join(dir,'reviewed','三.json')),'No automatic product after a human rejection');
 assert.equal((await call('/api/generate',{char:'一'})).value.accepted,true,'Accepted candidates skip generation');
 const frozenFile=path.join(dir,'auto/4e00.json'),frozen=JSON.parse(fs.readFileSync(frozenFile));frozen.source.algorithm_hash='old';fs.writeFileSync(frozenFile,JSON.stringify(frozen));
 assert.notEqual((await call('/api/character?char=一')).value.status,'stale','An accepted artifact stays accepted after algorithm changes');
 assert.equal((await call('/api/review',{...body,decision:'reviewed_pass',confirmed:false})).status,400,'Unconfirmed request rejected even for auto-accepted chars');
 assert.equal((await call('/api/review',{...body,decision:'reviewed_pass',confirmed:true})).status,200);
 assert.equal((await call('/api/character?char=一')).value.review,'automatic_pass','Human confirmation keeps decision=automatic_pass');
 assert.equal((await call('/api/character?char=一')).value.confirmed,true,'Human confirmation sets confirmed=true');
 assert.equal((await call('/api/generate',{char:'一'})).value.revision,revision);
 assert.equal((await call('/api/character?char=一')).value.review,'automatic_pass','Identical regeneration preserves review');
 assert.equal((await call('/api/character?char=一')).value.confirmed,true,'Identical regeneration preserves confirmed');
 const warningFile=path.join(dir,'auto/4e00.json'),warningCandidate=JSON.parse(fs.readFileSync(warningFile));
 warningCandidate.status='needs_review';warningCandidate.reasons=['uncertain_stroke_correspondence'];fs.writeFileSync(warningFile,JSON.stringify(warningCandidate));
 assert.equal((await call('/api/review',{...body,decision:'reviewed_pass',confirmed:false})).status,400,'An advisory still requires explicit human confirmation');
 const warningReview=await call('/api/review',{...body,decision:'reviewed_pass',confirmed:true});assert.equal(warningReview.status,200);assert.deepEqual(warningReview.value.confirmed_warnings,['uncertain_stroke_correspondence']);
 warningCandidate.reasons.push('composite_difference');fs.writeFileSync(warningFile,JSON.stringify(warningCandidate));
 assert.equal((await call('/api/review',{...body,decision:'reviewed_pass',confirmed:true})).status,400,'A geometry failure cannot be overridden');
 warningCandidate.reasons=['uncertain_stroke_correspondence'];warningCandidate.geometry.missing_px=4;fs.writeFileSync(warningFile,JSON.stringify(warningCandidate));
 assert.equal((await call('/api/review',{...body,decision:'reviewed_pass',confirmed:true})).status,400,'Geometry values themselves must meet the limit');
 await call('/api/generate',{char:'一'});await call('/api/check',{...body,metrics:measured});
 const exported=JSON.parse(fs.readFileSync(path.join(dir,'reviewed/一.json')));assert.deepEqual(Object.keys(exported),['char','strokes','medians']);
 const repairBase=base;
 const id='production-'+'一'.codePointAt(0).toString(16);
 const repairState=await(await fetch(repairBase+'/api/state?id='+id)).json();assert.equal(repairState.char,'一');assert.deepEqual(repairState.order,generated.value.order);
 const edited=await fetch(repairBase+'/api/edit',{method:'POST',headers:{Origin:repairBase,'Content-Type':'application/json'},body:JSON.stringify({id,bridges:repairState.bridges,order:repairState.order,reversed:[!repairState.reversed[0]]})});assert.equal(edited.status,200);
 const editLogs=char=>fs.readFileSync(path.join(dir,'bridges',`wenjin-${char.codePointAt(0).toString(16)}-log.jsonl`),'utf8').trim().split('\n').map(JSON.parse);
 const directionLog=editLogs('一').at(-1);
 assert.equal(directionLog.schema,2);assert.equal(directionLog.order_changed,false,'Unchanged order fields must not count as edits');assert.equal(directionLog.reversed_changed,true);
 assert.deepEqual(directionLog.before.reversed,repairState.reversed);assert.deepEqual(directionLog.after.reversed,[!repairState.reversed[0]]);
 const repaired=await call('/api/generate',{char:'一',force:true});assert.equal(repaired.value.method,'saved_bridges');assert.notEqual(repaired.value.revision,revision);
{
  // 只改了一个方向标记：按轮廓量的刷新以规则为准（recompute 任务 7.3 ②）——标记按规则重取，产物中线与已验收的相同，字仍是已验收；重取记在候选的 median_refresh.flags_reset 上，页面上给人看
  const afterFlip=(await call('/api/character?char=一')).value;
  assert.equal(afterFlip.review,'automatic_pass','A direction-only edit is overridden by the rule and keeps the accepted artifact');
  assert.deepEqual(afterFlip.candidate.median_refresh.flags_reset,[1],'The overridden direction is recorded');
 }
 // 候选内容变了（不是只改版本号：版本号会被加载时的刷新按内容重算），旧验收不再沿用
 const file=path.join(dir,'auto/4e00.json'),changed=JSON.parse(fs.readFileSync(file));changed.glyph.medians[0][0][0]+=1;changed.revision='changed';fs.writeFileSync(file,JSON.stringify(changed));
 assert.equal((await call('/api/character?char=一')).value.review,'pending','A changed candidate invalidates an old approval');
 assert.equal((await call('/api/review',{...body,decision:'reviewed_pass',confirmed:true})).status,400);
 changed.source.algorithm_hash='old-algorithm';fs.writeFileSync(file,JSON.stringify(changed));
 assert.equal((await call('/api/character?char=一')).value.status,'stale');
 assert.equal((await call('/api/check',{...body,revision:'changed',metrics:measured})).status,400,'Outdated algorithms require regeneration');
 fs.mkdirSync(path.join(dir,'bridges'),{recursive:true});fs.writeFileSync(path.join(dir,'bridges/wenjin-4e00.json'),JSON.stringify({hash:'wrong-source'}));
 const failed=await call('/api/generate',{char:'一'});assert.equal(failed.value.status,'failed');assert.ok(failed.value.error);
 assert.equal((await call('/api/character?char=一')).value.status,'failed','Generation failures must persist');
 const dingDraft=JSON.parse(fs.readFileSync('data/bridges/wenjin-4e01.json'));
 fs.writeFileSync(path.join(dir,'bridges/wenjin-4e01.json'),JSON.stringify(dingDraft));
 const ding=await call('/api/generate',{char:'丁'});assert.deepEqual(ding.value.preserve_bridges,dingDraft.preserve_bridges);
 assert.ok(!ding.value.glyph.strokes[1].includes(' C '),'Preserve the flat start, not a generated cap');
 const dingState=await(await fetch(repairBase+'/api/state?id='+'production-'+'丁'.codePointAt(0).toString(16))).json();
 assert.deepEqual(dingState.preserve_bridges,dingDraft.preserve_bridges);
 assert.equal((await fetch(repairBase+'/api/edit',{method:'POST',headers:{Origin:repairBase,'Content-Type':'application/json'},body:JSON.stringify({id:dingState.id,bridges:dingState.bridges,preserve_bridges:dingState.preserve_bridges,order:dingState.order,reversed:dingState.reversed})})).status,200);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'bridges/wenjin-4e01.json'))).preserve_bridges,dingDraft.preserve_bridges,'Saving a draft must preserve the cut policy');
 // 整笔中线覆盖是草稿专属字段（按笔序槽位）：页面保存不丢，笔序变了按区域改挂到新槽位，重建时按笔序方向生效。
 const dingFile=path.join(dir,'bridges/wenjin-4e01.json'),dingLine=[...ding.value.glyph.medians[0]].reverse();
 fs.writeFileSync(dingFile,JSON.stringify({...JSON.parse(fs.readFileSync(dingFile)),median_overrides:{0:dingLine}}));
 assert.deepEqual((await call('/api/generate',{char:'丁'})).value.glyph.medians[0],dingLine,'A whole-stroke median override replaces the play-direction median');
 const editDing=async extra=>{const response=await fetch(repairBase+'/api/edit',{method:'POST',headers:{Origin:repairBase,'Content-Type':'application/json'},body:JSON.stringify({id:dingState.id,bridges:dingState.bridges,preserve_bridges:dingState.preserve_bridges,order:dingState.order,reversed:dingState.reversed,...extra})});assert.equal(response.status,200);return response;};
 await editDing({});
 assert.deepEqual(JSON.parse(fs.readFileSync(dingFile)).median_overrides,{0:dingLine},'Saving a draft must keep whole-stroke median overrides');
 const dingOrder=[...dingState.order].reverse(),dingSlot=dingOrder.indexOf(dingState.order[0]);
 await editDing({order:dingOrder});
 assert.deepEqual(JSON.parse(fs.readFileSync(dingFile)).median_overrides,{[dingSlot]:dingLine},'A reordered draft re-keys overrides by region');
 assert.deepEqual((await call('/api/generate',{char:'丁'})).value.glyph.medians[dingSlot],dingLine,'The override follows its stroke after reordering');
 // 厂 的角部现在在原生桥之后就分开（OpenSpec recover-enclosure-corner-cuts），不再走参考搜索；参考来源保留改用仍走参考搜索的 国。
 const chang=(await call('/api/generate',{char:'国'})).value;assert.equal(chang.method,'median_guided_bridge');assert.equal(chang.glyph.strokes.length,8);
 const changState=await(await fetch(repairBase+'/api/state?id='+'production-'+'国'.codePointAt(0).toString(16))).json();
 assert.deepEqual(changState.reference,chang.reference);
 assert.equal((await fetch(repairBase+'/api/edit',{method:'POST',headers:{Origin:repairBase,'Content-Type':'application/json'},body:JSON.stringify({id:changState.id,bridges:changState.bridges,preserve_bridges:changState.preserve_bridges,order:changState.order,reversed:changState.reversed})})).status,200);
 assert.deepEqual((await call('/api/generate',{char:'国'})).value.reference,chang.reference,'Saving and regenerating retain the median source hash');
 const changFile=path.join(dir,'auto/56fd.json'),oldReference=JSON.parse(fs.readFileSync(changFile));oldReference.reference.sha256='old-reference';fs.writeFileSync(changFile,JSON.stringify(oldReference));
 assert.equal((await call('/api/character?char=国')).value.status,'stale','Reference changes invalidate a candidate');
 const gongInput=JSON.parse(fs.readFileSync('data/font-inputs/5de5.json'));
 fs.writeFileSync(path.join(dir,'bridges/wenjin-5de5.json'),JSON.stringify({hash:gongInput.hash,bridges:[],order:[0],reversed:[false],updated_at:'test-draft'}));
 const gong=(await call('/api/generate',{char:'工'})).value;assert.equal(gong.glyph.strokes.length,3);
 const gongState=await(await fetch(repairBase+'/api/state?id='+'production-'+'工'.codePointAt(0).toString(16))).json();
 assert.equal(gongState.strokes.length,3,'Repair pane must show the recovered candidate instead of the old mismatched draft');
 assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'bridges/wenjin-5de5.json'))).bridges.length,0,'Keep the original draft until save');
 const uncutResponse=await fetch(repairBase+'/api/edit',{method:'POST',headers:{Origin:repairBase,'Content-Type':'application/json'},body:JSON.stringify({id:gongState.id,bridges:[],preserve_bridges:[],auto_recovery:false})});
 assert.equal(uncutResponse.status,200);const uncutState=await uncutResponse.json();assert.equal(uncutState.raw.length,1);assert.equal(uncutState.auto_recovery,false);
 const manualGong=(await call('/api/generate',{char:'工'})).value;
 assert.equal(manualGong.raw.length,1,'Saving an uncut glyph must not recreate automatic bridges');assert.ok(manualGong.reasons.includes('stroke_count_mismatch'));
 assert.equal((await(await fetch(repairBase+'/api/state?id='+gongState.id)).json()).auto_recovery,false,'Reload retains manual mode');
 assert.equal((await fetch(repairBase+'/api/edit',{method:'POST',headers:{Origin:repairBase,'Content-Type':'application/json'},body:JSON.stringify(gongState)})).status,200);
 assert.equal((await call('/api/generate',{char:'工'})).value.raw.length,3,'Undo restores the previous segmentation');
 await call('/api/generate',{char:'七'});
 const qiId='production-'+'七'.codePointAt(0).toString(16);
 const qiBridges=[[[361.472,445.44],[361.472,475.136]],[[429.056,457.728],[429.056,486.4]],[[361.472,475.136],[429.056,486.4]],[[361.472,445.44],[429.056,457.728]]];
 const editQi=async extra=>{const response=await fetch(repairBase+'/api/edit',{method:'POST',headers:{Origin:repairBase,'Content-Type':'application/json'},body:JSON.stringify({id:qiId,bridges:qiBridges,order:[0,1],auto_recovery:false,...extra})});assert.equal(response.status,200);return response.json();};
 const qi=await editQi({});assert.equal(qi.raw.length,2);
 const second=qi.reversed[1]?[...qi.medians[1]].reverse():qi.medians[1];assert.ok(second[0][1]>second.at(-1)[1],'New cuts must default the vertical bend hook to top-down');
 assert.equal((await editQi({reversed:[false,false]})).reversed[1],false,'Explicit manual direction remains authoritative');
 await call('/api/generate',{char:'入'});
 const ruId='production-'+'入'.codePointAt(0).toString(16);
 const ruResponse=await fetch(repairBase+'/api/edit',{method:'POST',headers:{Origin:repairBase,'Content-Type':'application/json'},body:JSON.stringify({id:ruId,bridges:[[[520.192,521.216],[485.376,688.128]]],auto_recovery:false})});
 assert.equal(ruResponse.status,200);const ruDefault=await ruResponse.json(),ruMedians=ruDefault.order.map(i=>ruDefault.reversed[i]?[...ruDefault.medians[i]].reverse():ruDefault.medians[i]);
 assert.ok(ruMedians[0][0][0]>ruMedians[0].at(-1)[0],'Bridge editor defaults 入 to 撇 first');
 assert.ok(ruMedians[1][0][0]<ruMedians[1].at(-1)[0],'Bridge editor defaults 入 to 捺 second');
 const initialRen=(await call('/api/generate',{char:'人'})).value;
 fs.writeFileSync(path.join(dir,'bridges/wenjin-4eba.json'),JSON.stringify({...initialRen,preserve_bridges:[],cut_style:'rounded',median_overrides:{0:initialRen.glyph.medians[0]}}));
 const ren=(await call('/api/generate',{char:'人',force:true})).value;
 const renMetrics={median_uncovered_px:2251,ink_px:111393,missing_px:68,overflow_px:0,empty_strokes:[],fragmented_strokes:[],strokes:[{stroke:1,area_px:60522,components_4:1,median_points_outside:0,median_points:13},{stroke:2,area_px:50931,components_4:1,median_points_outside:0,median_points:15}]};
 // 逐笔 median_points 按候选的中线点数（中线按轮廓量后与写死的 13 不同）
 renMetrics.strokes.forEach((s,i)=>{s.median_points=ren.glyph.medians[i].length;});
 assert.equal((await call('/api/check',{char:'人',revision:ren.revision,metrics:renMetrics})).status,200);
 assert.equal((await call('/api/repair',{char:'人',revision:'old',metrics:renMetrics})).status,400);
 assert.equal((await call('/api/repair',{char:'人',revision:ren.revision,metrics:renMetrics})).status,400,'No improvement must preserve the existing candidate');
 assert.equal((await call('/api/character?char=人')).value.candidate.revision,ren.revision);
 const filledMetrics=structuredClone(renMetrics);filledMetrics.missing_px=0;filledMetrics.strokes[0].area_px=60917;filledMetrics.strokes[1].area_px=50476;
 const filled=(await call('/api/repair',{char:'人',revision:ren.revision,metrics:filledMetrics})).value;
 assert.equal(filled.status,'machine_pass');assert.equal(filled.geometry.missing_px,0);assert.notEqual(filled.revision,ren.revision);
 assert.deepEqual(filled.preserve_bridges,filled.bridges);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'bridges/wenjin-4eba.json'))).median_overrides,{0:initialRen.glyph.medians[0]},'A repair-written draft must keep whole-stroke median overrides');
 // 边缘修复后的判定同样带判据版本，并与用回读输入直接计算的结果逐字段相同。
 const assertJudged=async char=>{
  const candidate=(await call('/api/character?char='+char)).value.candidate;
  assert.equal(candidate.automatic_review?.criterion,CRITERION_VERSION,char+' 判据版本');
  assert.deepEqual(candidate.automatic_review,judgeAcceptance({char,glyph:candidate.glyph,sequence:catalogData.characters[char].sequence,geometry:candidate.geometry,
   reasons:candidate.reasons,log:candidate.log,reference:JSON.parse(fs.readFileSync('vendor/makemeahanzi-medians/'+char+'.json')).medians,guide:candidate.guide,
   revision:candidate.revision,atoms:skeleton(char,catalogData.models)}),char+' 回读判定');
  return candidate;
 };
 const repairedJudged=await assertJudged('人');
 assert.equal(repairedJudged.automatic_review.verdict,'machine_pass');
 assert.equal(repairedJudged.automatic_review.blocking.length,0);
 // 修补保存并刷新回读：落盘几何与提交的指标相同，笔序、方向与中线与修补前一致。
 assert.deepEqual(repairedJudged.geometry,filled.geometry);
 assert.deepEqual(repairedJudged.order,filled.order);
 assert.deepEqual(repairedJudged.reversed,filled.reversed);
 assert.deepEqual(repairedJudged.glyph.medians,filled.glyph.medians);
 // 开关关闭时边缘修正不改中线；中线按轮廓量时轮廓变了中线就重算（与轮廓对应）。区域方向标记不随中线变：它是修桥区的约定——相对重新提取的追踪中线
 if(process.env.OUTLINE_MEDIANS==='off')assert.deepEqual(filled.glyph.medians,ren.glyph.medians,'边缘修正不改中线');
 else filled.glyph.medians.forEach((m,i)=>assert.deepEqual(m,outlineMedianForStroke(filled.glyph.strokes[i],catalogData.characters['人'].sequence[i][0],m).line,`边缘修正后第 ${i+1} 笔中线按轮廓重算`));
 assert.deepEqual(filled.order,ren.order);
 // （按已是书写方向的新中线重算会得到全 false，描反了的追踪中线在修桥区就倒着画——2026-12-09 刷新脚本的回归）：第 1 笔是草稿整笔覆盖、第 2 笔按轮廓量重算，标记都与修补前相同；
 // 修桥区（/api/state 重新提取后套标记）展示的方向须与产物中线一致
 assert.deepEqual(filled.reversed,ren.reversed);
 {const editorResponse=await fetch(repairBase+'/api/state?id=production-'+'人'.codePointAt(0).toString(16)),editor=await editorResponse.json();if(!Array.isArray(editor.reversed))throw new Error('/api/state '+editorResponse.status+' '+JSON.stringify(editor).slice(0,300));assert.deepEqual(editor.reversed,filled.reversed,'修桥区沿用候选的方向标记');assert.deepEqual(directionMismatches(filled,editor),[]);}
 const regenerated=(await call('/api/generate',{char:'人'})).value;
 assert.equal(regenerated.revision,filled.revision,'Regeneration retains the repaired boundaries and candidate version');
 assert.deepEqual(regenerated.automatic_review,filled.automatic_review,'Regeneration with previous geometry reproduces the same judgment');
 assert.equal((await call('/api/character?char=人')).value.review,'automatic_pass','A fully checked repair saves an automatic approval, never a human approval');
 await call('/api/generate',{char:'几'});
 const jiId='production-'+'几'.codePointAt(0).toString(16);
 const editJi=async changes=>{const response=await fetch(repairBase+'/api/edit',{method:'POST',headers:{Origin:repairBase,'Content-Type':'application/json'},body:JSON.stringify({id:jiId,auto_recovery:false,...changes})});assert.equal(response.status,200);return response.json();};
 await editJi({bridges:[],preserve_bridges:[]});
 const jiCut=[[[337.92,787.456],[325.632,756.736]]],ji=await editJi({action:'add_bridge',bridges:jiCut,preserve_bridges:[]});
 assert.deepEqual(ji.preserve_bridges,jiCut,'A hand-added bridge must preserve its straight cut');assert.deepEqual(ji.strokes,ji.raw);
 const jiReload=await(await fetch(repairBase+'/api/state?id='+jiId)).json();assert.deepEqual(jiReload.preserve_bridges,jiCut);
 const jiGenerated=(await call('/api/generate',{char:'几'})).value;assert.deepEqual(jiGenerated.preserve_bridges,jiCut);assert.ok(jiGenerated.glyph.strokes.every(s=>!s.includes(' C ')),'Regeneration must not round the manual cut');
 const jiUndo=await editJi({bridges:[],preserve_bridges:[]});assert.deepEqual(jiUndo.preserve_bridges,[],'Undo removes the cut and its policy together');
 const cutLog=editLogs('几').at(-2);assert.deepEqual(cutLog.added,jiCut,'Keep finite endpoint coordinates exactly');assert.deepEqual(cutLog.before.bridges,[]);assert.equal(cutLog.before.region_count,jiUndo.raw.length);assert.equal(cutLog.after.region_count,ji.raw.length);
 // A merge may ADD crossing bridges; log the returned result, never the request's unchanged bridges.
 await call('/api/generate',{char:'珌'});
 const biState=(await call('/api/state?id=production-73cc')).value;
 // 「恢复自动桥」现在等于生产默认切分（隔离目录里已有珌的候选时即为候选桥集）；下面演练合并时改用字体原生桥（11 区域）。
 const biNative=endpointsFor(JSON.parse(fs.readFileSync('data/font-inputs/73cc.json'))).bridges;
 if(fs.existsSync(path.join(dir,'auto/73cc.json')))assert.deepEqual([...biState.automatic_bridges].map(bridgeKey).sort(),[...JSON.parse(fs.readFileSync(path.join(dir,'auto/73cc.json'),'utf8')).bridges].map(bridgeKey).sort(),'自动桥集等于候选桥集');
 const biStart=await call('/api/edit',{id:biState.id,bridges:biNative,auto_recovery:false});assert.equal(biStart.status,200);assert.equal(biStart.value.raw.length,11);
 const biMerge=await call('/api/edit',{id:biState.id,action:'merge',bridges:biStart.value.bridges,selected:[9,10],auto_recovery:false});assert.equal(biMerge.status,200);assert.equal(biMerge.value.raw.length,10);
 const mergeLog=editLogs('珌').at(-1);assert.equal(mergeLog.action,'merge');assert.equal(mergeLog.added.length,2);assert.equal(mergeLog.removed.length,0);assert.deepEqual(mergeLog.selected,[9,10]);
 assert.deepEqual(mergeLog.before.bridges,biStart.value.bridges);assert.deepEqual(mergeLog.after.bridges,biMerge.value.bridges);assert.equal(mergeLog.before.region_count,11);assert.equal(mergeLog.after.region_count,10);assert.equal(mergeLog.bridge_count,biMerge.value.bridges.length);
 const biSave=await call('/api/edit',{...biMerge.value,action:'save'});assert.equal(biSave.status,200);
 const saveLog=editLogs('珌').at(-1);assert.equal(saveLog.order_changed,false);assert.equal(saveLog.reversed_changed,false);assert.deepEqual(saveLog.added,[]);assert.deepEqual(saveLog.before,saveLog.after);
 const logLength=editLogs('珌').length;
 assert.equal((await call('/api/edit',{id:biState.id,bridges:[[[0,0],[1,1]]]})).status,400);assert.equal(editLogs('珌').length,logLength,'Rejected edits must not produce success records');
 // 状态索引（方案 A）：写路径同步维护，/api/catalog 直接读索引
 const index=JSON.parse(fs.readFileSync(path.join(dir,'auto-status.json'),'utf8'));
 assert.equal(index.schema,2,'Index schema');
 assert.equal(index.rows['一'].s,'failed','Index persists the generation failure for 一');
 assert.equal(index.rows['一'].a,false,'Index drops acceptance for the failed 一');
 assert.equal(index.rows['人'].a,true,'Index marks the repaired 人 accepted');
 assert.ok(index.rows['几']?.s,'Index has a row for the driven 几');
 assert.ok(['needs_review','awaiting_geometry','machine_pass'].includes(index.rows['几'].s),'Index tracks 几 within driven statuses');
 const catalogCounts=(await call('/api/catalog')).value.counts;
 assert.equal(catalogCounts.accepted,index.counts.accepted,'Catalog counts come from the index');
 assert.equal((await call('/api/catalog?status=machine_pass')).value.total,index.counts.statuses.machine_pass,'Status filter totals agree with the index');
 // Explicit playback confirmation enables reusable left-side 亻 in the same server process.
 for (const file of ['auto/4ebf.json', 'reviewed/亿.json']) fs.copyFileSync('data/' + file, path.join(dir, file));
 const yiReview = JSON.parse(fs.readFileSync('data/reviews/4ebf.json'));
 const yiReviewFile = path.join(dir, 'reviews/4ebf.json');
 fs.writeFileSync(yiReviewFile, JSON.stringify({...yiReview, decision: 'automatic_pass', confirmed: false}));
 const beforeRen = await call('/api/generate', {char: '仁'});
 assert.equal(beforeRen.status, 200);
 assert.equal(beforeRen.value.component_template, undefined);
 const confirmation = await call('/api/review', {char: '亿', revision: yiReview.revision, decision: 'reviewed_pass', confirmed: true});
 assert.equal(confirmation.status, 200);
 assert.equal(confirmation.value.confirmed, true);
 const staleRen = await call('/api/character?char=仁');
 assert.equal(staleRen.value.status, 'stale');
 const withTemplate = await call('/api/generate', {char: '仁'});
 assert.equal(withTemplate.status, 200);
 assert.equal(withTemplate.value.component_template.char, '亿');
 assert.deepEqual(withTemplate.value.bridges, JSON.parse(fs.readFileSync('data/auto/4ec1.json')).bridges);
 assertGlyphLikeProduct(withTemplate.value, "仁");
 const shi = await call('/api/generate', {char: '仕'});
 assert.equal(shi.status, 200);
 assert.equal(shi.value.component_template.char, '亿');
 assert.equal(shi.value.glyph.strokes.length, 5, 'Right-side bridge recovery must keep the two transferred 亻 strokes');
 const frozenYi = await call('/api/generate', {char: '亿'});
 assert.equal(frozenYi.value.accepted, true);
 assert.equal(frozenYi.value.revision, yiReview.revision);
 // Locate the right-side 十 grid from its native cuts, without a saved 什 draft.
 const correctedShi = await call('/api/generate', {char: '什'});
 assert.equal(correctedShi.status, 200);
 assertGlyphLikeProduct(correctedShi.value, "什");
 const shiDraft = JSON.parse(fs.readFileSync('data/bridges/wenjin-4ec0.json'));
 const bridgeSet = bridges => bridges.map(bridge => bridge.map(p => p.join(',')).sort().join('|')).sort();
 assert.deepEqual(bridgeSet(correctedShi.value.bridges), bridgeSet(shiDraft.bridges));
 assert.ok(!correctedShi.value.reasons.includes('crossing_misassigned'));
 // 什’s top and bottom bridges must map to distinct edges on 计's native grid.
 for (const file of ['auto/4ec0.json', 'reviewed/什.json', 'reviews/4ec0.json']) fs.copyFileSync('data/' + file, path.join(dir, file));
 const beforeJi = await call('/api/generate', {char: '计'});
 const syncedJi = await call('/api/generate', {char: '计', componentSource: '什', componentSlot: 1});
 assert.equal(syncedJi.status, 200);
 assert.equal(syncedJi.value.component_template?.char, '什');
 assert.deepEqual(bridgeSet(syncedJi.value.bridges), bridgeSet(beforeJi.value.bridges));
 assert.equal(new Set(bridgeSet(syncedJi.value.bridges)).size, syncedJi.value.bridges.length);
 assert.equal(syncedJi.value.glyph.strokes.length, 4);
 const [horizontal, vertical] = syncedJi.value.glyph.medians.slice(2, 4);
 assert.ok(horizontal[0][0] < horizontal.at(-1)[0] && vertical[0][1] > vertical.at(-1)[1]);
 assert.deepEqual(syncedJi.value.glyph.strokes.slice(0, 2), beforeJi.value.glyph.strokes.slice(0, 2));
 const isolatedTen = await call('/api/generate', {char: '十', componentSource: '什', componentSlot: 1, targetSlot: null});
 assert.equal(isolatedTen.value.component_template?.slot, null);
 assertGlyphLikeProduct(isolatedTen.value, "十");
 for (const file of ['auto/5341.json', 'reviewed/十.json', 'reviews/5341.json']) fs.copyFileSync('data/' + file, path.join(dir, file));
 const embeddedTen = await call('/api/generate', {char: '计', componentSource: '十', componentSlot: null, targetSlot: 1});
 assert.equal(embeddedTen.value.component_template?.char, '十');
 assert.deepEqual(embeddedTen.value.glyph, syncedJi.value.glyph);
 fs.rmSync(path.join(dir, 'reviews/4ec0.json'));
 fs.rmSync(path.join(dir, 'reviewed/什.json'));
 // Reproduce the logged wrong cut by keeping only the right-side 十 cut and the 亻 cut.
 const badBridges = shiDraft.bridges.filter(b => b.every(([x]) => x === 678.912 || x < 300));
 assert.equal(badBridges.length, 2);
 fs.writeFileSync(path.join(dir, 'bridges/wenjin-4ec0.json'), JSON.stringify({
   hash: shiDraft.hash, bridges: badBridges, auto_recovery: false,
 }));
 const badShi = await call('/api/generate', {char: '什'});
 assert.equal(badShi.status, 200);
 assert.ok(badShi.value.reasons.includes('crossing_misassigned'));
 assert.equal((await call('/api/review', {char: '什', revision: badShi.value.revision, decision: 'reviewed_pass', confirmed: true})).status, 400);
 assert.equal((await call('/api/component-template?char=什&slot=1')).status, 400);
 const ten = (await call('/api/generate', {char: '十'})).value;
 assert.ok(!ten.reasons.includes('crossing_misassigned'), 'A complete 十 must not trigger the guard');
 // 叶 uses two separate contour scopes: 口 includes the enclosed hole and 十 gets its own grid.
 const ye = await call('/api/generate', {char: '叶'});
 assert.equal(ye.status, 200);
 assert.equal(ye.value.glyph.strokes.length, 5);
 assert.deepEqual(bridgeSet(ye.value.bridges.filter(b => b.every(([x]) => x < 420))), bridgeSet([
   [[148.48, 722.944], [142.336, 693.248]], [[142.336, 270.336], [142.336, 240.64]], [[304.128, 270.336], [304.128, 240.64]],
 ]));
 assert.equal(ye.value.bridges.filter(b => b.every(([x]) => x > 600)).length, 4);
 assert.ok(!ye.value.reasons.includes('crossing_misassigned'));
 // Approved multi-stroke 钅 is reusable and retains its five component slots.
 for (const file of ['auto/9488.json', 'reviewed/针.json', 'reviews/9488.json']) fs.copyFileSync('data/' + file, path.join(dir, file));
 assert.equal((await call('/api/component-template?char=针&slot=0')).status, 200);
 const beforeDing = await call('/api/generate', {char: '钉'});
 assert.equal(beforeDing.value.component_templates?.some(template=>template.component==='钅'),true,
   'Normal generation must discover a human-confirmed component source');
 const dingRen = await call('/api/generate', {char: '钉', componentSource: '针', componentSlot: 0});
 assert.equal(dingRen.status, 200);
 assert.equal(dingRen.value.component_template?.component, '钅');
 assert.equal(dingRen.value.glyph.strokes.length, 7);
 assert.equal(new Set(bridgeSet(dingRen.value.bridges)).size, dingRen.value.bridges.length);
 const dingBridges = new Set(bridgeSet(dingRen.value.bridges));
 for (const key of bridgeSet([[[208.896,362.496],[275.456,362.496]],[[208.896,331.776],[275.456,331.776]]])) {
   assert.ok(dingBridges.has(key),'Keep distinct top and bottom edges inside a larger template');
 }
 const dingRight = bridges => bridgeSet(bridges.filter(bridge => bridge.every(([x]) => x > 500)));
 assert.deepEqual(dingRight(dingRen.value.bridges),dingRight(beforeDing.value.bridges));
 const refreshedDing = await call('/api/generate', {char: '钉', force: true});
 assert.deepEqual(refreshedDing.value.component_template,dingRen.value.component_template);
 assert.deepEqual(refreshedDing.value.glyph,dingRen.value.glyph);
 await call('/api/generate', {char:'奶'});
 for (const file of ['auto/5973.json','reviewed/女.json','reviews/5973.json']) fs.copyFileSync('data/'+file,path.join(dir,file));
 const staleMilk=await call('/api/character?char=奶');
 assert.equal(staleMilk.value.candidate.status,'stale','A newly confirmed source must invalidate an unaccepted candidate');
 const milk=await call('/api/generate',{char:'奶'});
 assert.equal(milk.value.glyph.strokes.length,5);
 assert.ok(milk.value.component_templates.some(template=>template.char==='女'&&template.slot===0));
 assert.ok(!milk.value.reasons.includes('stroke_count_mismatch'));
 const milkBridges=new Set(bridgeSet(milk.value.bridges));
 for(const bridge of [
  [[228.352,622.592],[220.16,591.872]],[[161.792,622.592],[153.6,591.872]],
  [[220.16,591.872],[153.6,591.872]],[[228.352,622.592],[161.792,622.592]],
  [[236.544,171.008],[275.456,135.168]],[[275.456,135.168],[309.248,195.584]],
  [[309.248,195.584],[261.12,227.328]],[[261.12,227.328],[236.544,171.008]],
 ]) assert.ok(milkBridges.has(bridgeKey(bridge)),'Both cross-contour junctions must migrate as complete groups');
 assert.notEqual((await call('/api/character?char=奶')).value.candidate.status,'stale');
 for (const char of ['石','凡']) {
   const code=char.codePointAt(0).toString(16);
   for (const file of [`auto/${code}.json`,`reviewed/${char}.json`,`reviews/${code}.json`]) fs.copyFileSync('data/'+file,path.join(dir,file));
 }
 const alum=await call('/api/generate',{char:'矾'});
 assert.equal(alum.value.glyph.strokes.length,8);
 assert.ok(alum.value.component_templates.some(t=>t.char==='石'&&t.slot===0));
 assert.ok(alum.value.component_templates.some(t=>t.char==='凡'&&t.slot===1));
 assert.ok(!alum.value.reasons.includes('stroke_count_mismatch'));
 const alumBridges=new Set(bridgeSet(alum.value.bridges));
 for(const bridge of [
   [[196.608,498.688],[137.216,365.568]],[[210.944,492.544],[198.656,461.824]],
   [[198.656,114.688],[198.656,144.384]],[[324.608,114.688],[324.608,144.384]],
 ]) assert.ok(alumBridges.has(bridgeKey(bridge)));
 assert.ok(alum.value.glyph.medians[5][0][0]<566,'凡的撇应独立于上横');
 console.log('PASS: catalog, origin checks, geometry gates, explicit approval, exact export, regeneration, repair handoff, stale review rejection, and persisted failure; isolated test data only');
}finally{child.kill();fs.rmSync(dir,{recursive:true,force:true});}
