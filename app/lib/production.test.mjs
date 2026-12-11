import assert from 'node:assert/strict';
import fs from 'node:fs';
import {skeleton,generate,recoverBridge,defaultReversed,strokeOrderRules} from './production-core.mjs';
import {extract,endpointsFor} from './bridge-core.mjs';
import {loadFonts,extractGlyph} from './font-extract.mjs';
import {transferBi} from '../../scripts/radical-transfer-validation/run.mjs';
import {applyComponentBridge,componentBridgeTemplate,withMedians} from './bridges/left-ren-template.mjs';
import {bridgeKey} from './bridges/shared.mjs';
import {assertMedianLikeProduct,outlineMediansOn} from '../test/helpers/medians.mjs';
import {outlineMedianForStroke} from './bridges/outline-median.mjs';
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
const input=ch=>extractGlyph(loadFonts('vendor/wenjin/ttf'),ch);
// Reviewed endpoint pairs for 及 and the right side of 圾, including the bridge across the hole near the 捺 start.
const rightJi = [
  [[701.44,178.176],[659.456,129.024]], [[520.192,765.952],[451.584,765.952]],
  [[659.456,129.024],[690.176,90.112]], [[690.176,90.112],[738.304,138.24]],
  [[738.304,138.24],[701.44,178.176]], [[515.072,596.992],[508.928,499.712]],
];
const independentJi = [
  [[611.328,177.152],[563.2,131.072]], [[368.64,765.952],[297.984,765.952]],
  [[563.2,131.072],[600.064,95.232]], [[600.064,95.232],[654.336,140.288]],
  [[654.336,140.288],[611.328,177.152]], [[364.544,657.408],[357.376,564.224]],
];
const soilGrid = [
  [[239.616,569.344],[239.616,539.648]], [[173.056,569.344],[173.056,539.648]],
  [[173.056,205.824],[239.616,233.472]], [[239.616,569.344],[173.056,569.344]],
  [[239.616,539.648],[173.056,539.648]],
];
const reviewedJi = (char, bridges, order, reversed) => {
  const outline = input(char);
  return generate(outline,catalog.characters[char],catalog.models,{hash:outline.hash,bridges,order,reversed,auto_recovery:false});
};
const rub = reviewedJi('圾',[...rightJi.slice(0,-1),...soilGrid,rightJi.at(-1)],[3,4,5,2,0,1],[true,true,true,false,true,false]);
const reach = reviewedJi('及',independentJi,[2,0,1],[true,true,true]);
const jiTemplate = withMedians(componentBridgeTemplate(reach,null,[0,1,2]),{char:'及',component:'及',slot:1});
const jiReference = {...read('vendor/makemeahanzi-medians/圾.json'),sha256:'test'};
const automaticJi = generate(input('圾'),catalog.characters['圾'],catalog.models,null,null,jiReference,jiTemplate);
assert.equal(automaticJi.component_template?.component,'及');
assert.deepEqual(automaticJi.reasons,[]);
assert.deepEqual(JSON.parse(JSON.stringify(automaticJi.glyph)),JSON.parse(JSON.stringify(rub.glyph)));
const loadHorse=generate(input('驮'),catalog.characters['驮'],catalog.models,null,null,
 {...read('vendor/makemeahanzi-medians/驮.json'),sha256:'test'});
assert.deepEqual(loadHorse.reasons,[]);
assert.equal(loadHorse.raw.length,6);
const [horseFold,horseHook,horseLift]=loadHorse.glyph.medians;
assert.ok(horseFold[0][0]<100&&horseFold.some(([x,y])=>x>330&&y>740)&&horseFold.at(-1)[1]<450);
assert.ok(horseHook[0][1]>620&&horseHook.some(([x,y])=>x>375&&y>350)&&horseHook.at(-1)[1]<50);
assert.ok(horseLift[0][0]<100&&horseLift.at(-1)[0]>280&&horseLift.at(-1)[1]>horseLift[0][1]);
const shell=generate(input('贝'),catalog.characters['贝'],catalog.models);
assert.equal(shell.raw.length,4);
const [leftWall,fold]=shell.glyph.medians;
assert.ok(leftWall.every(([x])=>x<300)&&leftWall[0][1]>750&&leftWall.at(-1)[1]<250);
assert.ok(fold[0][0]<300&&fold.some(([x,y])=>x>750&&y>730)&&fold.at(-1)[0]>750&&fold.at(-1)[1]<250,
 '贝的横折应从左上起笔，经右上角向下');
const page=generate(input('页'),catalog.characters['页'],catalog.models);
assert.equal(page.raw.length,6);
const [, ,pageWall,pageFold]=page.glyph.medians;
assert.ok(pageWall.every(([x])=>x<280)&&pageWall[0][1]>550&&pageWall.at(-1)[1]<200);
assert.ok(pageFold[0][0]<330&&pageFold.some(([x,y])=>x>740&&y>540)&&pageFold.at(-1)[0]>700&&pageFold.at(-1)[1]<200,
 '页的第三笔左竖独立，第四笔横折保留右上转角');
const grain=generate(input('禾'),catalog.characters['禾'],catalog.models);
assert.deepEqual(grain.reasons,[]);
assert.equal(grain.raw.length,5);
const [,grainHorizontal,,grainFalling]=grain.glyph.medians;
assert.ok(grainHorizontal[0][0]<100&&grainHorizontal.at(-1)[0]>900,'禾的整横应贯穿交叉');
assert.ok(grainFalling[0][0]>400&&grainFalling.at(-1)[0]<100,'禾的撇应从交叉处出发');
const woodSource=generate(input('木'),catalog.characters['木'],catalog.models);
const derivedGrain=generate(input('禾'),catalog.characters['禾'],catalog.models,null,null,null,[{
 char:'木',component:'木',sourceSlot:null,slot:null,sha256:'reviewed-wood',
 references:[0,1,2,3].map(source=>({target:source+1,source})),
 medians:woodSource.glyph.medians,bridges:woodSource.bridges,
}]);
assert.deepEqual(derivedGrain.reasons,[]);
assert.equal(derivedGrain.component_template?.kind,'derived');
assert.deepEqual(derivedGrain.glyph.medians,grain.glyph.medians);
const meter=generate(input('计'),catalog.characters['计'],catalog.models,null,null,
 read('vendor/makemeahanzi-medians/计.json'));
const reviewedMeter=read('data/reviewed/计.json');
assert.equal(meter.glyph.strokes[1],reviewedMeter.strokes[1],'横折提的起横应自动接回');
assertMedianLikeProduct(meter.glyph.medians[1],reviewedMeter.medians[1],meter.glyph.strokes[1],'计 横折提中线',{exact:true,char:'计'});
// Generate from the font alone with the normal stroke-order reference.
const abaloneReference=read('vendor/makemeahanzi-medians/鲍.json');
const automaticAbalone=generate(input('鲍'),catalog.characters['鲍'],catalog.models,null,null,abaloneReference);
const reviewedAbalone=read('data/reviewed/鲍.json');
assert.deepEqual([...automaticAbalone.glyph.strokes],reviewedAbalone.strokes,'鲍全部十三笔的轮廓和笔序');
automaticAbalone.glyph.medians.forEach((m,i)=>assertMedianLikeProduct(m,reviewedAbalone.medians[i],automaticAbalone.glyph.strokes[i],`鲍 第 ${i+1} 笔中线`,{exact:true,char:'鲍'}));
const abaloneDraft=read('data/bridges/wenjin-9c8d.json');
assert.deepEqual(automaticAbalone.reasons,[]);
assert.deepEqual(automaticAbalone.bridges.map(bridgeKey).sort(),abaloneDraft.bridges.map(bridgeKey).sort(),'鲍自动桥应与人工切口一致');
const abalone=generate(input('鲍'),catalog.characters['鲍'],catalog.models,abaloneDraft,null,abaloneReference);
assert.deepEqual(abalone.bridges,abaloneDraft.bridges);
assert.deepEqual(abalone.order,abaloneDraft.order);
assert.deepEqual(abalone.reversed,abaloneDraft.reversed);
const abaloneFold=abalone.glyph.medians[3];
assert.ok(abaloneFold[0][0]<200&&abaloneFold[0][1]>550);
assert.ok(abaloneFold.some(([x,y])=>x>400&&y>540)&&abaloneFold.at(-1)[1]<190,
 '鲍的第四笔中线应沿上横进入右侧竖段，再下行到末端');
const hanInput = input('汗');
const offender=generate(input('犯'),catalog.characters['犯'],catalog.models);
assert.equal(offender.raw.length,5);
const [openHook,openVertical]=offender.glyph.medians.slice(3);
assert.ok(openHook[0][0]<600&&openHook[0][1]>700&&openHook.some(([x,y])=>x>820&&y>700)&&openHook.at(-1)[1]<450,
 '横折钩应从左起横向右行，再下折出钩');
assert.ok(openVertical[0][0]<550&&openVertical[0][1]>700&&openVertical.some(([x,y])=>x<550&&y<50)&&openVertical.at(-1)[0]>900,
 '竖弯钩应从左上向下行，再右弯出钩，不得包含横折钩的横段');
const plough=generate(input('耕'),catalog.characters['耕'],catalog.models,null,null,
 {...read('vendor/makemeahanzi-medians/耕.json'),sha256:'test'});
assert.equal(plough.raw.length,10);
assert.ok(!plough.reasons.includes('crossing_misassigned'));
for(const median of plough.glyph.medians.slice(0,3)){
 assert.ok(median[0][0]<100&&median.at(-1)[0]>430,'耒的每一横都应包含左右两段');
}
assert.ok(plough.glyph.medians[3][0][1]>800&&plough.glyph.medians[3].at(-1)[1]<0);
assert.ok(plough.glyph.medians[4][0][0]>180&&plough.glyph.medians[4].at(-1)[0]<60);
assert.ok(plough.glyph.medians[5][0][0]>280&&plough.glyph.medians[5].at(-1)[0]>380);
const ploughBridges=new Set(plough.bridges.map(bridgeKey));
for(const bridge of [
 [[219.136,703.488],[281.6,703.488]],[[219.136,673.792],[281.6,673.792]],
 [[219.136,557.056],[281.6,557.056]],[[219.136,527.36],[281.6,527.36]],
 [[281.6,405.504],[219.136,405.504]],[[219.136,405.504],[219.136,261.12]],
 [[192.512,375.808],[281.6,375.808]],
])assert.ok(ploughBridges.has(bridgeKey(bridge)));
for(const median of plough.glyph.medians.slice(6,8)){
 assert.ok(median[0][0]<460&&median.at(-1)[0]>950,'井的两横也应完整贯穿两竖');
}
const halfInput=input('半');
const halfBridges=[
 [[475.136,514.048],[475.136,484.352]],[[543.744,484.352],[543.744,514.048]],
 [[475.136,514.048],[543.744,514.048]],[[475.136,484.352],[543.744,484.352]],
 [[475.136,277.504],[543.744,277.504]],
];
const badHalf=generate(halfInput,catalog.characters['半'],catalog.models,
 {hash:halfInput.hash,bridges:halfBridges,auto_recovery:false});
assert.equal(badHalf.raw.length,5);
assert.ok(badHalf.reasons.includes('crossing_misassigned'),'笔数正确也应识别并入下横的竖画');
const half=generate(halfInput,catalog.characters['半'],catalog.models,null,null,
 {...read('vendor/makemeahanzi-medians/半.json'),sha256:'test'});
assert.equal(half.raw.length,5);
assert.ok(!half.reasons.includes('crossing_misassigned'));
const halfBridgeSet=new Set(half.bridges.map(bridgeKey));
for(const [top,bottom] of [[514.048,484.352],[277.504,246.784]]){
 for(const bridge of [
  [[475.136,top],[475.136,bottom]],[[543.744,top],[543.744,bottom]],
  [[475.136,top],[543.744,top]],[[475.136,bottom],[543.744,bottom]],
 ])assert.ok(halfBridgeSet.has(bridgeKey(bridge)));
}
assert.ok(half.glyph.medians[4][0][1]>800&&half.glyph.medians[4].at(-1)[1]<0);
const pourInput=input('酌');
const pour=generate(pourInput,catalog.characters['酌'],catalog.models,null,null,
 {...read('vendor/makemeahanzi-medians/酌.json'),sha256:'test'});
assert.equal(pour.raw.length,10);
const pourBridges=new Set(pour.bridges.map(bridgeKey));
assert.ok(pourBridges.has(bridgeKey([[135.168,615.424],[130.048,584.704]])),
 '上方有先写的横画时仍须定位下方口框');
assert.ok(!pourBridges.has(bridgeKey([[500.736,574.464],[438.272,584.704]])));
assert.ok(pourBridges.has(bridgeKey([[361.472,584.704],[366.592,615.424]])),
 '修复口框时应保留邻近的内部笔画切口');
assert.ok(pour.glyph.medians[1][0][0]<130&&pour.glyph.medians[2][0][0]<160);
const rightPour=bridges=>bridges.filter(bridge=>bridge.every(([x])=>x>560)).map(bridgeKey).sort();
assert.deepEqual(rightPour(pour.bridges),[
 bridgeKey([[646.144,633.856],[657.408,663.552]]),
],'左侧口框修复应保留右勺已有的完整折钩切分');
for (const [char, topLeft, innerLeft] of [
 ['趴',[172.032,787.456],[159.744,756.736]],
 ['跑',[167.936,787.456],[155.648,757.76]],
 ['跳',[161.792,787.456],[149.504,757.76]],
]) {
 const generated=generate(input(char),catalog.characters[char],catalog.models,null,null,
  {...read('vendor/makemeahanzi-medians/'+char+'.json'),sha256:'test'});
 assert.equal(generated.raw.length,catalog.characters[char].count);
 assert.ok(generated.bridges.some(bridge=>bridgeKey(bridge)===bridgeKey([topLeft,innerLeft])),
  '倾斜的口框左上切口应按纵向间距识别');
 assert.ok(generated.glyph.medians[0][0][0]<innerLeft[0]);
 assert.ok(generated.glyph.medians[1][0][0]<innerLeft[0]+20);
}
const rainbow = generate(input('虹'),catalog.characters['虹'],catalog.models,null,null,
 {...read('vendor/makemeahanzi-medians/虹.json'),sha256:'test'});
assert.equal(rainbow.raw.length,9);
const rainbowBridges = new Set(rainbow.bridges.map(bridgeKey));
assert.ok(rainbowBridges.has(bridgeKey([[146.432,652.288],[141.312,622.592]])));
assert.ok(!rainbowBridges.has(bridgeKey([[433.152,611.328],[372.736,622.592]])));
assert.ok(rainbow.glyph.medians[0][0][0]<145,'虫旁首竖应从左上起笔');
assert.ok(rainbow.glyph.medians[1][0][0]<180&&rainbow.glyph.medians[1].some(([x])=>x>370),
 '横折应包含口框上横与右竖');
const hanReference = {...read('vendor/makemeahanzi-medians/汗.json'),sha256:'test'};
const han = generate(hanInput,catalog.characters['汗'],catalog.models,null,null,hanReference);
const nativeHan = new Set(endpointsFor(hanInput).bridges.map(bridgeKey));
assert.equal(han.raw.length,6);
assert.deepEqual(han.bridges.map(bridgeKey).filter(key=>!nativeHan.has(key)).sort(),[
  [[606.208,409.6],[677.888,409.6]], [[606.208,440.32],[677.888,440.32]],
].map(bridgeKey).sort(),'右干的横竖交叉应使用同一套补桥逻辑');
const muscle = generate(input('肌'),catalog.characters['肌'],catalog.models);
assert.equal(muscle.raw.length,6);
const muscleBridges = new Set(muscle.bridges.map(bridgeKey));
for (const [cut, stroke] of [
 [[ [197.632,799.744],[184.32,770.048] ],1],
 [[ [591.872,792.576],[579.584,761.856] ],5],
]) {
 assert.ok(muscleBridges.has(bridgeKey(cut)));
 const [falling,hook] = muscle.glyph.medians.slice(stroke-1,stroke+1);
 assert.ok(falling[0][0]<cut[1][0] && Math.abs(hook[0][0]-cut[1][0])<20);
 assert.ok(hook.slice(0,4).some(([x])=>x>hook[0][0]+90),'折钩应从左侧接合处向右横行');
}
for (const [source, sourceSlot, sourceStrokes, target, targetSlot, targetStrokes, expected] of [
  [rub,1,[3,4,5],reach,null,[0,1,2],independentJi],
  [reach,null,[0,1,2],rub,1,[3,4,5],[...soilGrid,...rightJi]],
]) {
  const part = componentBridgeTemplate(source,sourceSlot,sourceStrokes);
  assert.ok(part?.acrossContours.includes(true));
  const oldBridges = targetSlot === null ? [] : soilGrid;
  const transferred = applyComponentBridge(target,oldBridges,withMedians(part,{slot:targetSlot}),extract(target,oldBridges));
  assert.ok(transferred,'Transfer must retain outer-to-hole cuts in both directions');
  assert.deepEqual(transferred.bridges.map(bridgeKey).sort(),expected.map(bridgeKey).sort());
  for (const [i, region] of transferred.order.entries()) {
    const median = transferred.result.medians[region];
    assert.equal(transferred.result.strokes[region],target.glyph.strokes[targetStrokes[i]]);
    // 模板迁移出的中线是追踪中线（老规则），整字生成的中线在定稿处已按轮廓量；同一笔轮廓按同一规则量出来才能逐点比。
    const styledMedian = outlineMediansOn() ? (outlineMedianForStroke(transferred.result.strokes[region],target.sequence[targetStrokes[i]][0],median).line ?? median) : median;
    // 按笔名量出的中线方向已是书写方向，不再随追踪中线的 reversed 翻转；两种方向都接受。
    assert.ok([styledMedian,[...styledMedian].reverse()].some(m=>JSON.stringify(m)===JSON.stringify(target.glyph.medians[targetStrokes[i]])),'迁移后第 '+(i+1)+' 笔中线应与整字生成的中线逐点相同（允许倒序）');
  }
}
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
const acceptedBi=read('data/reviewed/珌.json');
// 轮廓与笔序须与已验收产物逐点相同；中线按轮廓量开启后换了来源（冻结产物里是老算法的），逐笔验同向与在本笔内。
assert.deepEqual(JSON.parse(JSON.stringify(bi.glyph.strokes)),acceptedBi.strokes,'Production must preserve the accepted outlines exactly');
bi.glyph.medians.forEach((m,i)=>assertMedianLikeProduct(m,acceptedBi.medians[i],bi.glyph.strokes[i],`珌 第 ${i+1} 笔中线`,{exact:true,char:'珌'}));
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
assert.equal(chang.glyph.strokes.length,2);
assert.deepEqual(JSON.parse(JSON.stringify(chang.bridges)),[[[216.064,728.064],[228.352,758.784]]]);
assert.equal(chang.preserve_bridges.length,1);
// 包围部件的角部切分（OpenSpec recover-enclosure-corner-cuts）：厂 的顶横与撇头在原生桥之后即按角端点补刀分开，不再走参考搜索；没有角刀时仍是参考搜索路径。
if(chang.method==='native_vector')assert.deepEqual(JSON.parse(JSON.stringify(chang.enclosure_cuts.map(k=>k.added))),[[[216.064,728.064],[228.352,758.784]]]);
else{assert.equal(chang.method,'median_guided_bridge');assert.equal(chang.reference.sha256,'test');assert.ok(chang.reference.attempts<=64);}
assert.ok(!chang.reasons.includes('stroke_count_mismatch'));
const [horizontal,slant]=chang.glyph.medians;
assert.ok(horizontal[0][0]<horizontal.at(-1)[0]);assert.ok(slant[0][1]>slant.at(-1)[1]);
for(const ref of [null,{medians:reference.medians.slice(0,1)}]){
 const fallback=generate(changInput,catalog.characters['厂'],catalog.models,null,template,ref);
 if(fallback.reasons.includes('stroke_count_mismatch'))assert.ok(fallback.reference?.attempts>0,'Unusable references must not silently pass a failed segmentation');
 else if(fallback.method!=='native_vector'){assert.equal(fallback.reference.source,'hanzi-chai-skeleton');assert.notEqual(fallback.method,'median_guided_bridge','Unusable references must not claim the median path');}
}
const changDraft=generate(changInput,catalog.characters['厂'],catalog.models,chang,template,reference);
assert.deepEqual(JSON.parse(JSON.stringify(changDraft.glyph)),JSON.parse(JSON.stringify(chang.glyph)));
assert.equal(changDraft.reference?.sha256??null,chang.reference?.sha256??null);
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

// The two upper crosses share one ink contour, while each lower frame
// needs its native upper-right cut moved to the start of the fold.
{
 const char='喆', outline=input(char);
 const automatic=generate(outline,catalog.characters[char],catalog.models,null,null,
  read('vendor/makemeahanzi-medians/喆.json'));
 assert.equal(automatic.glyph.strokes.length,12);
 const cuts=new Set(automatic.bridges.map(bridgeKey));
 for(const [left,right] of [[236.544,303.104],[690.176,755.712]]){
  for(const y of [637.952,667.648])assert.ok(cuts.has(bridgeKey([[left,y],[right,y]])));
  for(const x of [left,right])assert.ok(cuts.has(bridgeKey([[x,637.952],[x,667.648]])));
 }
 for(const [index,start,innerLeft,innerRight,outerRight] of [
  [4,171.008,165.888,372.736,437.248],[10,620.544,615.424,843.776,910.336],
 ]){
  assert.ok(cuts.has(bridgeKey([[start,310.272],[innerLeft,280.576]])));
  assert.ok(!cuts.has(bridgeKey([[innerRight,280.576],[outerRight,267.264]])));
  const median=automatic.glyph.medians[index];
  assert.ok(median[0][0]<innerLeft+20 && median.at(-1)[1]<0);
  assert.ok(median.some(([x,y])=>x>innerRight && y>280));
 }
}

// A correct count can hide a short middle horizontal between two verticals.
{
 const char='嗣';
 const automatic=generate(input(char),catalog.characters[char],catalog.models,null,null,
  read('vendor/makemeahanzi-medians/嗣.json'));
 assert.equal(automatic.glyph.strokes.length,13);
 const cuts=new Set(automatic.bridges.map(bridgeKey));
 for(const x of [129.024,194.56,244.736,307.2,357.376,418.816])
  assert.ok(cuts.has(bridgeKey([[x,231.424],[x,262.144]])));
 for(const [left,right] of [[194.56,244.736],[307.2,357.376]])
  for(const y of [231.424,262.144])assert.ok(cuts.has(bridgeKey([[left,y],[right,y]])));
 const horizontal=automatic.glyph.medians[5];
 assert.ok(horizontal[0][0]<145&&horizontal.at(-1)[0]>400);
 for(const median of automatic.glyph.medians.slice(6,8))assert.ok(median[0][1]>400&&median.at(-1)[1]<30);
}

// The cross and four turns must be repaired together from native cuts.
{
 const char='嘏';
 const automatic=generate(input(char),catalog.characters[char],catalog.models,null,null,
  read('vendor/makemeahanzi-medians/嘏.json'));
 assert.equal(automatic.glyph.strokes.length,14);
 const lines=automatic.glyph.medians;
 assert.ok(lines[0][0][0]<100&&lines[0].at(-1)[0]>350);
 assert.ok(lines[1][0][1]>800&&lines[1].at(-1)[1]<400);
 for(const [i,left,right,top,bottom] of [[3,160,270,340,20],[5,480,580,750,515],
  [10,725,850,750,510],[12,690,855,375,0]]){
  const m=lines[i];
  assert.ok(m[0][0]<left&&m[0][1]>=top);
  assert.ok(m.some(([x,y])=>x>right&&y>=top));
  assert.ok(m.at(-1)[1]<bottom);
 }
 assert.ok(lines[12].at(-1)[0]<lines[12][0][0]);
}

// Check both arms of each turn in writing order. Count alone passed on
// these glyphs even when the horizontal head was a separate region.
for(const char of '孙孩孺就弱'){
 const entry=catalog.characters[char];
 const generated=generate(input(char),entry,catalog.models,null,null,read('vendor/makemeahanzi-medians/'+char+'.json'));
 assert.equal(generated.raw.length,entry.count,char);
 const lines=generated.glyph.medians;
 if('孙孩孺'.includes(char)){
  const head=lines[0][0],tip=lines[0].at(-1),right=Math.max(...lines[0].map(p=>p[0]));
  assert.ok(right>head[0]+220&&right>tip[0]+70&&head[1]-tip[1]>150,char+' 子的横撇');
 }
 if(char==='孺'||char==='就'){
  const m=lines[char==='就'?3:14],start=m[0],end=m.at(-1);
  assert.ok(m.some(p=>p[0]>start[0]+180&&Math.abs(p[1]-start[1])<50)&&end[1]<start[1]-180,char+' 完整折笔');
 }
 if(char==='孺'){
  const rain=lines[5];
  assert.ok(rain[0][0]<450&&rain.some(p=>p[0]>900&&p[1]>650)&&rain.at(-1)[1]<600);
  assert.ok(lines[12][0][1]>lines[12].at(-1)[1]&&lines[12][0][0]>lines[12].at(-1)[0]);
 }
 if(char==='弱')for(const i of [0,5]){
  const fold=lines[i],middle=lines[i+1],hook=lines[i+2];
  assert.ok(fold[0][0]+250<fold.at(-1)[0]&&fold[0][1]-fold.at(-1)[1]>220);
  assert.ok(middle.at(-1)[0]-middle[0][0]>150&&Math.abs(middle.at(-1)[1]-middle[0][1])<40);
  assert.ok(hook[0][1]>620&&hook.at(-1)[1]<30);
 }
}
