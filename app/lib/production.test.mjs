import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {skeleton,generate,recoverBridge,defaultReversed,strokeOrderRules} from './production-core.mjs';
import {extract,endpointsFor} from './bridge-core.mjs';
import {transferBi} from '../../scripts/radical-transfer-validation/run.mjs';
const read=file=>JSON.parse(fs.readFileSync(new URL('../../'+file,import.meta.url)));
const catalog=read('data/catalog.json'),template=read('data/components/必.json');
assert.equal(strokeOrderRules.length,8);
for(const [feature,points] of [['横',[[10,0],[0,0]]],['提',[[10,10],[0,0]]],['平撇',[[0,10],[10,10]]],['竖',[[0,0],[0,10]]],['撇',[[0,0],[10,10]]],['捺',[[10,0],[0,10]]],['点',[[10,0],[0,10]]]]){
 assert.equal(defaultReversed(feature,points,points),true,'Basic direction must not follow a reversed guide: '+feature);
 assert.equal(defaultReversed(feature,[...points].reverse(),points),false);
}
const hook=[[0,10],[0,0],[-2,2]];assert.equal(defaultReversed('竖钩',[...hook].reverse(),hook),true,'Complex strokes follow the reference path');
const bend=[[400,830],[395,80],[440,10],[800,15],[870,205]];
for(const feature of ['竖钩','竖弯','竖弯钩','竖折','竖提']){
 assert.equal(defaultReversed(feature,[...bend].reverse(),[...bend].reverse()),true,'Vertical compound strokes start above the hook: '+feature);
 assert.equal(defaultReversed(feature,bend),false);
}
assert.equal(Object.values(catalog.characters).filter(e=>e.tier).length,8105);
assert.ok(!catalog.characters['王'].components.includes('三'),'A source with no referenced strokes is not a contained component');
assert.ok(catalog.characters['王'].dependencies.includes('三'),'Retain the source dependency separately');
for(const e of Object.values(catalog.characters)){
 assert.equal(e.count,e.sequence.length);
 for(const component of e.components)assert.ok(catalog.inverted[component].includes(e.char));
}
for(const ch of ['珌','国','建'])assert.deepEqual(skeleton(ch,catalog.models).map(a=>a.feature),catalog.characters[ch].sequence.map(s=>s[0]));
const input=ch=>JSON.parse(execFileSync(process.env.FONT_PYTHON||'python3.9',['scripts/production/prepare.py','--char',ch],{encoding:'utf8'}));
const one=generate(input('一'),catalog.characters['一'],catalog.models,null,template);
assert.equal(one.glyph.strokes.length,1);assert.equal(one.glyph.medians[0][0][0]<one.glyph.medians[0].at(-1)[0],true);
const sanInput=input('三'),san=generate(sanInput,catalog.characters['三'],catalog.models);
assert.equal(san.bridges.length,0);assert.equal(san.glyph.strokes.length,3);
assert.ok(san.glyph.strokes.every(s=>sanInput.contours.includes(s)),'Uncut independent strokes must retain the original contour commands');
for(const ch of [...'八儿元凡个']){
 const native=input(ch),without=generate(native,catalog.characters[ch],catalog.models),withReference=generate(native,catalog.characters[ch],catalog.models,null,null,{...read('vendor/makemeahanzi-medians/'+ch+'.json'),sha256:'test'});
 assert.ok(without.reasons.includes('uncertain_stroke_correspondence'));
 assert.equal(withReference.method,'median_guided_correspondence');assert.equal(withReference.reference.role,'correspondence');assert.equal(withReference.reference.sha256,'test');
 assert.ok(Math.max(...withReference.scores)<=96);assert.ok(!withReference.reasons.includes('uncertain_stroke_correspondence'));
 assert.deepEqual(JSON.parse(JSON.stringify(withReference.raw)),JSON.parse(JSON.stringify(without.raw)),'Matching must not change native segmentation');
}
const jing=generate(input('井'),catalog.characters['井'],catalog.models,null,null,{...read('vendor/makemeahanzi-medians/井.json'),sha256:'test'});
assert.equal(jing.glyph.strokes.length,4);assert.ok(jing.reference.attempts<=256);assert.ok(!jing.reasons.includes('uncertain_stroke_correspondence'),'Bridge-search-validated scores ≤128 clear the correspondence flag（骨架 IDS 矩形对不等宽结构定位偏差，恢复搜索已用参考中线验证）');
const jian=generate(input('建'),catalog.characters['建'],catalog.models,null,null,{...read('vendor/makemeahanzi-medians/建.json'),sha256:'test'});
if(jian.raw.length===8)assert.ok(Math.max(...jian.scores)<=128,'Do not accept the poor eight-region merge merely to satisfy the expected count');
else{assert.ok(jian.reasons.includes('stroke_count_mismatch'));assert.equal(jian.reference.resolved,false);assert.ok(jian.reference.attempts>0,'Failed searches must remain visible and traceable');}
const bi=generate(input('珌'),catalog.characters['珌'],catalog.models,read('data/bridges/wenjin-73cc.json'),template);
assert.deepEqual(JSON.parse(JSON.stringify(bi.glyph)),read('data/reviewed/珌.json'),'Production must preserve the accepted glyph exactly');
assert.equal(bi.stroke_order_policy.manual_override,true);
const bu=generate(input('卜'),catalog.characters['卜'],catalog.models);
assert.equal(bu.cap_precision,'native');assert.equal(bu.glyph.strokes.length,2);
for(const [i,raw] of bu.raw.entries())for(const curve of raw.match(/Q [\d. -]+(?= [MLQCZ])/g)||[])assert.ok(bu.strokes[i].includes(curve),'Caps must preserve every original quadratic curve at full precision');
assert.ok(bu.strokes.every((s,i)=>s===bu.raw[i]),'Default automatic bridges must retain straight native cuts');
const ru=generate(input('入'),catalog.characters['入'],catalog.models,null,template);
if(ru.reasons.includes('stroke_count_mismatch'))assert.ok(ru.reference?.attempts>0,'A complete symbolic sequence must not conceal a failed native segmentation');
else{assert.equal(ru.method,'skeleton_guided_bridge');assert.equal(ru.reference.source,'hanzi-chai-skeleton');assert.equal(ru.reference.resolved,true);assert.ok(ru.reference.attempts>0,'Skeleton-guided recovery must stay visible and traceable');}
const changInput=input('厂'),reference={...read('vendor/makemeahanzi-medians/厂.json'),sha256:'test'};
const chang=generate(changInput,catalog.characters['厂'],catalog.models,null,template,reference);
assert.equal(chang.method,'median_guided_bridge');assert.equal(chang.glyph.strokes.length,2);
assert.deepEqual(JSON.parse(JSON.stringify(chang.bridges)),[[[216.064,728.064],[228.352,758.784]]]);
assert.equal(chang.preserve_bridges.length,1);assert.equal(chang.reference.sha256,'test');
assert.ok(chang.reference.attempts<=64);assert.ok(!chang.reasons.includes('stroke_count_mismatch'));
const [horizontal,slant]=chang.glyph.medians;
assert.ok(horizontal[0][0]<horizontal.at(-1)[0]);assert.ok(slant[0][1]>slant.at(-1)[1]);
for(const ref of [null,{medians:reference.medians.slice(0,1)}]){
 const fallback=generate(changInput,catalog.characters['厂'],catalog.models,null,template,ref);
 if(fallback.reasons.includes('stroke_count_mismatch'))assert.ok(fallback.reference?.attempts>0,'Unusable references must not silently pass a failed segmentation');
 else{assert.equal(fallback.reference.source,'hanzi-chai-skeleton');assert.notEqual(fallback.method,'median_guided_bridge','Unusable references must not claim the median path');}
}
const changDraft=generate(changInput,catalog.characters['厂'],catalog.models,chang,template,reference);
assert.deepEqual(JSON.parse(JSON.stringify(changDraft.glyph)),JSON.parse(JSON.stringify(chang.glyph)));
assert.equal(changDraft.reference.sha256,'test');
for(const ch of ['土','丰','入','国']){
 const native=input(ch),ref={...read('vendor/makemeahanzi-medians/'+ch+'.json'),sha256:'test'};
 assert.notEqual(extract(native,endpointsFor(native).bridges).raw.length,catalog.characters[ch].count);
 const repaired=generate(native,catalog.characters[ch],catalog.models,null,template,ref);
 assert.equal(repaired.method,'median_guided_bridge');assert.equal(repaired.glyph.strokes.length,catalog.characters[ch].count);
 assert.ok(repaired.reference.attempts<=256);assert.equal(repaired.review,'pending');
}
const gong=input('工'),uncut={hash:gong.hash,bridges:[],order:[0],reversed:[false]};
assert.equal(extract(gong,[]).raw.length,1);
const repairedGong=generate(gong,catalog.characters['工'],catalog.models,uncut,template,{...read('vendor/makemeahanzi-medians/工.json'),sha256:'test'});
assert.equal(repairedGong.glyph.strokes.length,3,'Recover multiple missing cuts from a mismatched draft');
assert.equal(uncut.bridges.length,0,'Recovery must not mutate the saved draft');
const bars=Array.from({length:13},(_,i)=>{const y=i*40;return `M 0 ${y} L 50 ${y} L 100 ${y} L 100 ${y+10} L 50 ${y+10} L 0 ${y+10} L 0 ${y}`;});
const many={path:bars.join(' ')+' Z'},overcut=[[[50,0],[50,10]]],manyRef={medians:Array.from({length:13},(_,i)=>[[0,i*40+5],[100,i*40+5]])};
assert.equal(extract(many,overcut).raw.length,14);
assert.equal(recoverBridge(many,overcut,manyRef,13).order.length,13,'Do not exclude characters above twelve strokes');
// 入: the left stroke is written before the right stroke, even though the right stroke starts further left.
const ruDraft={hash:input('入').hash,bridges:[[[520.192,521.216],[485.376,688.128]]],cap_precision:'native',auto_recovery:false};
const ruDefault=generate(input('入'),catalog.characters['入'],catalog.models,ruDraft);
assert.deepEqual(ruDefault.sequence.map(s=>s[0]),['撇','捺']);assert.equal(ruDefault.glyph.medians.length,2);
const [pie,na]=ruDefault.glyph.medians,meanX=m=>m.reduce((s,p)=>s+p[0],0)/m.length;
assert.ok(meanX(pie)<meanX(na),'Left region before right region');
assert.ok(pie[0][0]>pie.at(-1)[0]&&pie[0][1]>pie.at(-1)[1],'First stroke falls left and down');
assert.ok(na[0][0]<na.at(-1)[0]&&na[0][1]>na.at(-1)[1],'Second stroke falls right and down');
assert.equal(ruDefault.stroke_order_policy.manual_override,false);
const swapped=generate(input('入'),catalog.characters['入'],catalog.models,{...ruDraft,order:[...ruDefault.order].reverse(),reversed:ruDefault.reversed});
assert.deepEqual(swapped.order,[...ruDefault.order].reverse(),'An explicit manual order remains an override');
const pilot=read('scripts/radical-transfer-validation/inputs.json'),baseline=read('scripts/radical-transfer-validation/results.json');
for(const target of pilot.targets){
 const row=transferBi(target,template),old=baseline.results.find(r=>r.char===target.char);
 assert.equal(row.status,old.status);assert.deepEqual(JSON.parse(JSON.stringify(row.strokes??null)),old.strokes??null);assert.deepEqual(JSON.parse(JSON.stringify(row.medians??null)),old.medians??null);
}
console.log('PASS: full catalog, inverse index, interleaved order, native generation, exact accepted glyph, failure routing, and all 31 transfer regressions');
