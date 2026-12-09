// 守卫①（OpenSpec keep-native-cuts-and-stroke-direction）：默认路径（不带草稿）里共用了被弃原生切刀端点的后加桥，换回原生切刀重切，
// 只在逐笔违例分严格下降时采用。夹具 遥（点被拉成长条）、邀（攵 横撇交叉处的横桥吞了三条原生切刀）对照人工验收产物逐笔断言；
// 交叉带正例 拷 咖 伪 往 低 抛 开关开关结果逐字节相同；遂 的二选一处采用条件不满足时保留原结果。
// 重建一律不带目标字草稿，断言才读 data/reviewed 与 data/bridges。五个样板的问题出在深度＋语义恢复路径（页面 retry／人工退回后同此）。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {test} from 'node:test';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {generate} from '../lib/production-core.mjs';
import {resample, distance, bridgeKey} from '../lib/bridges/shared.mjs';
import {assertMedianLikeProduct, productRefreshed, readReview, outlineMediansOn} from './helpers/medians.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const ctx=createContext(root,root+'data');
const candidates=createCandidates(ctx,{});
const read=path=>JSON.parse(readFileSync(root+'data/'+path));
// 逐笔中线距离：各自重采样后的 Hausdorff 距离（与 scripts/candidate-inspection/draft-diff.mjs 同口径）；方向按同序／倒序比较。
const gap=(a,b)=>{const x=resample(a),y=resample(b);return Math.max(...x.map(p=>Math.min(...y.map(q=>distance(p,q)))),...y.map(p=>Math.min(...x.map(q=>distance(p,q)))));};
const sameDirection=(a,b)=>{const x=resample(a),y=resample(b);const f=x.reduce((s,p,i)=>s+distance(p,y[i]),0),r=[...x].reverse().reduce((s,p,i)=>s+distance(p,y[i]),0);return f<=r;};
const TOLERANCE=10;

async function defaultPath(char,{off=false}={}){
 const input=await candidates.inputFor(char),entry=candidates.entry(char);
 const previous=process.env.NATIVE_CUT_REPAIR;
 if(off)process.env.NATIVE_CUT_REPAIR='off';else delete process.env.NATIVE_CUT_REPAIR;
 try{return generate({...input,deep_recovery:true,semantic_recovery:true},entry,ctx.catalog.models,null,null,candidates.referenceFor(char),[]);}
 finally{if(previous===undefined)delete process.env.NATIVE_CUT_REPAIR;else process.env.NATIVE_CUT_REPAIR=previous;}
}
const manual=char=>read('reviewed/'+char+'.json');

for(const [char,strokes,compensation] of [['遥',[2,5],0],['邀',[11,12,13],2]]){
 test(`${char} 默认路径换回原生切刀：第 ${strokes.join('、')} 笔与人工产物逐笔一致、方向与笔序相同，记 native_cut_repair`,async()=>{
  const before=await defaultPath(char,{off:true}),after=await defaultPath(char);
  assert.equal(before.raw.length,candidates.entry(char).count);
  assert.ok(!before.native_cut_repair);
  assert.ok(strokes.some(k=>gap(before.glyph.medians[k-1],manual(char).medians[k-1])>TOLERANCE),'关掉守卫时目标笔应当与人工不一致');
  const record=after.native_cut_repair;
  assert.ok(record,'采用后带 native_cut_repair');
  assert.equal(record.sites.length,1);
  assert.deepEqual(record.sites[0].strokes.slice().sort(),strokes.slice().sort(),'改动的笔号');
  assert.equal(record.sites[0].restored.length,char==='邀'?3:1,'换回的原生切刀数');
  assert.equal(record.sites[0].compensation.length,compensation,'去掉的补偿切刀数');
  assert.ok(record.sites.every(site=>site.scores.shape[1]<site.scores.shape[0]||site.scores.prior[1]<site.scores.prior[0]),'违例分严格下降');
  assert.notEqual(after.method,'saved_bridges','试切走草稿路径，采用后不记成人工草稿产物');
  const product=manual(char);
  for(const [i,[feature]] of candidates.entry(char).sequence.entries()){
   assert.equal(after.glyph.strokes[i],product.strokes[i],`第 ${i+1} 笔 ${feature} 轮廓与人工产物相同`);
   // 中线按轮廓量开启后与人工产物的中线不再逐点相近：验同向、在本笔内、起收端相近。
   assertMedianLikeProduct(after.glyph.medians[i],product.medians[i],after.glyph.strokes[i],`第 ${i+1} 笔 ${feature} 中线`,{tolerance:TOLERANCE,char});
   assert.ok(sameDirection(after.glyph.medians[i],product.medians[i]),`第 ${i+1} 笔 ${feature} 方向相同`);
  }
 });
}

test('交叉带里本就需要后加斜桥的字（拷 咖 伪 往 低 抛）：开关守卫结果逐字节相同',async()=>{
 for(const char of '拷咖伪往低抛'){
  const off=await defaultPath(char,{off:true}),on=await defaultPath(char);
  assert.deepEqual(JSON.parse(JSON.stringify(on)),JSON.parse(JSON.stringify(off)),char);
 }
});

test('遂：长桥处采用，二选一处先验变差不采用，保留该处原结果',async()=>{
 const entry=candidates.entry('遂');
 const off=await defaultPath('遂',{off:true}),on=await defaultPath('遂');
 const record=on.native_cut_repair;
 assert.ok(record&&record.sites.length===1,'只采用长桥一处');
 assert.equal(record.sites[0].restored.length,1);
 assert.ok(!on.bridges.some(b=>bridgeKey(b)===bridgeKey(record.sites[0].removed)),'长桥已去掉');
 // 二选一：默认取 (720.9,396.3)→(721.9,425)，人工取 (721.9,425)→(704.5,437.2)；守卫①′按 D5 不做，这条桥应原样保留。
 const near=(b,p)=>b.some(q=>Math.hypot(q[0]-p[0],q[1]-p[1])<1.5);
 const choice=on.bridges.filter(b=>near(b,[720.9,396.3])&&near(b,[721.9,425]));
 assert.equal(choice.length,1,'二选一处保留默认取法');
 // 试切改了哪几笔的轮廓取决于试切结果里的对应（中线参与），只验都落在长桥两端的第 4、5 笔上
 assert.ok(record.sites[0].strokes.length>=1&&record.sites[0].strokes.every(k=>[4,5].includes(k)),'长桥处的试切只应改第 4、5 笔：'+JSON.stringify(record.sites[0].strokes));
 // 「偏」按轮廓看（中线按轮廓量开启后与人工中线不再逐点相近，只有开关关闭时才按中线距离看）：第 8 笔轮廓仍与人工不同（属二选一处，未解决），第 4 笔换回原生切刀后与人工相同。
 const product=manual('遂');
 // 遂 的产物已按轮廓量刷新过中线后，开关关闭（追踪中线）与产物不再逐点相近，这两条只对未刷新的产物验
 if(process.env.OUTLINE_MEDIANS==='off'&&!productRefreshed(readReview(path.join(root,'data'),'遂'))){
  assert.ok(gap(on.glyph.medians[7],product.medians[7])>TOLERANCE,'第 8 笔仍偏（属二选一处，未解决）');
  assert.ok(gap(off.glyph.medians[3],product.medians[3])>TOLERANCE&&gap(on.glyph.medians[3],product.medians[3])<=TOLERANCE,'第 4 笔由偏变一致');
 }else{
  assert.notEqual(on.glyph.strokes[7],product.strokes[7],'第 8 笔仍偏（属二选一处，未解决）');
  assert.notEqual(off.glyph.strokes[3],product.strokes[3])&&assert.equal(on.glyph.strokes[3],product.strokes[3]);
 }
 assert.equal(entry.count,on.raw.length);
});


// ---------- 守卫②：方向语义 ----------
import {judgeAcceptance} from '../lib/bridges/acceptance-judgment.mjs';
import {judgeWithPrior} from '../lib/acceptance-with-prior.mjs';
import {directionContradictions} from '../lib/bridges/stroke-shape.mjs';

async function directionPath(char,{off=false}={}){
 const input=await candidates.inputFor(char),entry=candidates.entry(char);
 const previous=process.env.DIRECTION_REPAIR;
 if(off)process.env.DIRECTION_REPAIR='off';else delete process.env.DIRECTION_REPAIR;
 try{return generate({...input,deep_recovery:true,semantic_recovery:true},entry,ctx.catalog.models,null,null,candidates.referenceFor(char),[]);}
 finally{if(previous===undefined)delete process.env.DIRECTION_REPAIR;else process.env.DIRECTION_REPAIR=previous;}
}

// 中线按轮廓量（OpenSpec recompute-medians-from-outline）开启时，中线在定稿处按笔名定向（竖类起笔在上端），遗 的默认路径第 1 笔不再「竖却向上」，
// 守卫②没有可修的矛盾、不记 direction_repair；守卫②自己的行为只在开关关闭（OUTLINE_MEDIANS=off）时验。
test('遗：默认路径第 1 笔（贵 的竖）中线自下而上，守卫②翻转后自上而下、其余笔不变，记 direction_repair（开关关闭时）；开启时按笔名定向、无矛盾',async()=>{
 const before=await directionPath('遗',{off:true}),after=await directionPath('遗');
 if(process.env.OUTLINE_MEDIANS!=='off'){
  assert.deepEqual(directionContradictions(candidates.entry('遗').sequence,before.glyph.medians),[]);
  assert.deepEqual(directionContradictions(candidates.entry('遗').sequence,after.glyph.medians),[]);
  assert.ok(!('direction_repair' in before)&&!('direction_repair' in after));
  assert.ok(after.glyph.medians[0][0][1]>after.glyph.medians[0].at(-1)[1],'第 1 笔自上而下');
  return;
 }
 assert.ok(!('direction_repair' in before));
 assert.ok(directionContradictions(candidates.entry('遗').sequence,before.glyph.medians).some(h=>h.stroke===1&&h.detail==='竖却向上'),'修前第 1 笔竖却向上');
 assert.deepEqual(after.direction_repair,{version:after.direction_repair.version,strokes:[1]});
 assert.equal(after.direction_repair.version,'direction-2026-12-06.1');
 assert.ok(before.glyph.medians[0][0][1]<before.glyph.medians[0].at(-1)[1],'修前第 1 笔起点在下');
 assert.ok(after.glyph.medians[0][0][1]>after.glyph.medians[0].at(-1)[1],'修后第 1 笔自上而下');
 // 产物刷新过中线后只验同向与在本笔内（见 helpers/medians.mjs）
 assertMedianLikeProduct(after.glyph.medians[0],manual('遗').medians[0],after.glyph.strokes[0],'第 1 笔与人工产物中线相同',{exact:true,char:'遗'});
 // 中线与桥来自上游工具的 vm 上下文，数组原型不同，按 JSON 比较。
 for(const [i,[feature]] of candidates.entry('遗').sequence.entries())if(i)assert.equal(JSON.stringify(after.glyph.medians[i]),JSON.stringify(before.glyph.medians[i]),`第 ${i+1} 笔 ${feature} 不变`);
 assert.equal(JSON.stringify(after.bridges),JSON.stringify(before.bridges),'切法不变');
 assert.equal(after.reversed[after.order[0]],!before.reversed[before.order[0]],'区域方向标记取反');
 assert.deepEqual(directionContradictions(candidates.entry('遗').sequence,after.glyph.medians),[]);
});

test('DIRECTION_REPAIR=off：守卫②关闭时结果与修前相同（不带 direction_repair）',async()=>{
 const off=await directionPath('遗',{off:true});
 if(process.env.OUTLINE_MEDIANS!=='off'){assert.deepEqual(directionContradictions(candidates.entry('遗').sequence,off.glyph.medians),[]);return;}
 assert.ok(!('direction_repair' in off));
 assert.ok(directionContradictions(candidates.entry('遗').sequence,off.glyph.medians).length===1);
});

test('验收侧：修桥前 遗 的默认路径候选读出第 1 笔「竖却向上」——逐笔检查带笔号、须复核，不新增阻断原因码',async()=>{
 const before=await directionPath('遗',{off:true});
 const entry=candidates.entry('遗');
 const input={char:'遗',glyph:before.glyph,sequence:entry.sequence,reasons:before.reasons,log:before.log,reference:candidates.referenceFor('遗').medians,guide:before.guide};
 const shared=judgeAcceptance(input),wrapped=judgeWithPrior(input,{mode:'off'});
 const checks=wrapped.stroke_checks.filter(c=>c.rule==='方向与笔名相反');
 if(process.env.OUTLINE_MEDIANS==='off'){
  assert.deepEqual(checks.map(c=>[c.stroke,c.detail]),[[1,'竖却向上']]);
  assert.ok(wrapped.suspect_strokes.includes(1));
 }else{
  // 中线按笔名定向后默认路径候选不再带「竖却向上」
  assert.deepEqual(checks,[]);
  assert.ok(!wrapped.suspect_strokes.includes(1));
 }
 assert.deepEqual(wrapped.blocking,shared.blocking,'不新增阻断原因码');
 if(process.env.OUTLINE_MEDIANS==='off'){
  assert.equal(wrapped.verdict,shared.blocking.length?shared.verdict:'needs_review');
  assert.ok(wrapped.requires_review);
 }else{
  // 中线按笔名定向后默认路径候选不再带「竖却向上」：验收侧不因此要求复看，判定与不带先验的共享判定相同
  assert.equal(wrapped.verdict,shared.verdict);
 }
 assert.deepEqual(wrapped.glyph_sha256,shared.glyph_sha256,'候选不改写');
 // 开关关闭时把第 1 笔翻成自上而下以消掉方向命中；开启时新中线已按笔名定向、本来就没有方向命中，不再翻
 const clean={...input,glyph:{...before.glyph,medians:before.glyph.medians.map((m,i)=>i||process.env.OUTLINE_MEDIANS!=='off'?[...m]:[...m].reverse())}};
 const {direction,...rest}=judgeWithPrior(clean,{mode:'off'});
 assert.deepEqual(rest,judgeAcceptance(clean),'没有方向命中时与共享判定逐字段相同');
});

test('方向检测只报倒着走的笔：横折钩缺横段、近竖直的捺、横撇缺横段、短笔都不报，倒着走的竖与横才报',()=>{
 const line=(a,b,n=6)=>Array.from({length:n},(_,i)=>[a[0]+(b[0]-a[0])*i/(n-1),a[1]+(b[1]-a[1])*i/(n-1)]);
 const cases=[
  [[['竖']],[line([400,100],[400,700])],'竖却向上'],
  [[['横']],[line([900,500],[100,500])],'横却向左'],
  [[['点']],[line([600,300],[500,650])],'点却向上'],
  [[['横折钩']],[[...line([800,700],[830,640]),...line([830,640],[840,100],8),...line([840,100],[700,60],4)]],null],
  [[['捺']],[line([958,556],[976,314])],null],
  [[['横撇']],[line([777,321],[64,-64])],null],
  [[['撇']],[line([99,622],[119,610],3).concat(line([119,610],[48,-62],8))],null],
  [[['竖']],[line([400,600],[400,560])],null],
  [[['竖']],[[[400,600]]],null],
  [[['竖']],[[400,600]],null],
  [[['竖']],[[[400,'x'],600],[[420,300]]],null],
  [[['竖'],['横']],[line([400,100],[400,700]),line([100,500],[900,500])],'竖却向上'],
 ];
 for(const [sequence,medians,expected] of cases){
  const hits=directionContradictions(sequence,medians);
  assert.equal(hits.map(h=>h.detail).join('|')||null,expected,JSON.stringify(sequence));
  if(hits.length)assert.equal(hits[0].stroke,1,'带一基笔号');
 }
});
