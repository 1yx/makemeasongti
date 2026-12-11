// Validate the production candidates that are displayed after a B-II retry.
// 每种故障机制是一个独立用例：首组失败不影响其余用例给出结果。
// 验证拆分是否生效：REJECTED_SPLITS_FAULT=齉:15 node --test app/test/rejected-splits.test.mjs
// 会把齉第 15 笔中线整体右移 300，预期只有齉的用例失败，其余用例照常执行，进程退出码为 1。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {generate} from '../lib/production-core.mjs';
import {bounds} from '../lib/bridges/shared.mjs';
import {misplacedCrossing} from '../lib/bridges/crossing-ownership.mjs';
import {assertMedianLikeProduct} from './helpers/medians.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const fault=process.env.REJECTED_SPLITS_FAULT;
let shared;
const setup=()=>shared??=(()=>{
 const context=createContext(root,root+'data');
 return {context,candidates:createCandidates(context,{})};
})();
const read=char=>{
 const candidate=JSON.parse(fs.readFileSync(root+'data/auto/'+char.codePointAt(0).toString(16)+'.json','utf8'));
 if(fault){
  const [target,stroke]=fault.split(':');
  if(target===char)candidate.glyph.medians[Number(stroke)-1]=candidate.glyph.medians[Number(stroke)-1].map(([x,y])=>[x+300,y]);
 }
 return candidate;
};
const checkGenerated=(char,...flags)=>execFileSync(process.execPath,['scripts/production/check-generated.mjs',char,...flags],{cwd:root,stdio:'inherit'});
const assertGeometry=(candidate,char)=>{
 assert.ok(candidate.geometry?.missing_px<=3&&candidate.geometry?.overflow_px<=3,char+' 合成差异');
 assert.deepEqual(candidate.geometry.fragmented_strokes,[],char+' 碎片');
 assert.deepEqual(candidate.geometry.empty_strokes,[],char+' 空笔');
 assert.ok(candidate.geometry.strokes.every(s=>!s.median_points_outside),char+' 中线越界');
};
// 与 check-generated --retry 相同的 flags：不读目标草稿，按生产默认选择来源重建。
const rebuild=async char=>{
 const {context,candidates}=setup();
 const input=await candidates.inputFor(char),entry=candidates.entry(char),saved=candidates.stored(char);
 const templates=[candidates.previousComponentFor(char,saved?.component_template)??candidates.leftRenFor(char),...candidates.automaticComponentsFor(char)].filter(Boolean);
 return generate({...input,deep_recovery:true,semantic_recovery:true,raster_verify_tails:saved?.raster_verify_tails},entry,context.catalog.models,null,
  candidates.confirmedBi(),candidates.referenceFor(char),templates);
};
const final=char=>JSON.parse(fs.readFileSync(root+'data/reviewed/'+char+'.json','utf8'));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

test('牌：无草稿重建与人工 22 条桥、12 笔一致（中线按轮廓量时轮廓只验墨迹并集相同）',async()=>{
 // 开关关闭（老流水线）：无草稿重建与冻结产物逐点一致。
 execFileSync(process.execPath,['scripts/production/check-generated.mjs','牌','--bridges'],{cwd:root,stdio:'inherit',env:{...process.env,OUTLINE_MEDIANS:'off'}});
 if(process.env.OUTLINE_MEDIANS==='off')return;
 // 开关开启：迁移边界修复按「离哪条中线最近」把交界处的缺口像素归给某一笔去补；中线不进起笔头后，牌 第 2 笔（竖）头顶的缺口归到了第 3 笔（横），
 // 逐笔轮廓与冻结产物不同、墨迹并集不变、桥相同（冻结产物不受影响：刷新只换中线；见 design D7）。
 const {context,candidates}=setup();
 const input=await candidates.inputFor('牌'),entry=candidates.entry('牌'),saved=candidates.stored('牌');
 const templates=[candidates.previousComponentFor('牌',saved?.component_template)??candidates.leftRenFor('牌'),...candidates.automaticComponentsFor('牌')].filter(Boolean);
 const c=generate(input,entry,context.catalog.models,null,candidates.confirmedBi(),candidates.referenceFor('牌'),templates);
 const draft=JSON.parse(fs.readFileSync(root+'data/bridges/wenjin-'+ '牌'.codePointAt(0).toString(16)+'.json','utf8'));
 const keys=cuts=>cuts.map(b=>b.map(p=>p.map(Math.round)).join(',')).sort();
 assert.deepEqual(keys(c.bridges),keys(draft.bridges),'自动桥与人工桥相同');
 assert.equal(c.glyph.strokes.length,12);
 const final=JSON.parse(fs.readFileSync(root+'data/reviewed/牌.json','utf8'));
 const {rasterize,maskDiff}=await import('../../scripts/technical-validation/raster-node.mjs');
 const union=strokes=>rasterize(strokes,1024),a=union(c.glyph.strokes),b=union(final.strokes);
 const {diff}=maskDiff(a,b);
 assert.ok(diff<=3,`墨迹并集相差 ${diff} px`);
 c.glyph.medians.forEach((m,i)=>assertMedianLikeProduct(m,final.medians[i],c.glyph.strokes[i],`牌 第 ${i+1} 笔中线`,{exact:true,char:'牌'}));
});

test('馞：退回重跑与人工 23 条桥、16 笔一致',()=>{
 checkGenerated('馞','--retry','--bridges');
});

test('齉：第 15–19 笔穿框横、框壁与贯穿竖（落盘与无草稿重建）',async()=>{
 const frame=read('齉');
 const check=lines=>{
  const [horizontal,left,fold,base,stem]=lines.slice(14,19);
  const [x0,,x1]=bounds(left),[axis,bottom,,top]=bounds(stem);
  // 左壁的竖按笔名是直线（design D22），中线的左右界可以重合（x0===x1）；横的起笔要在左壁中线之左、收笔过贯穿竖
  assert.ok(x0<=x1&&x1<axis&&horizontal[0][0]<x0&&horizontal.at(-1)[0]>axis);
  const corner=fold.findIndex(p=>p[0]>axis&&p[1]>base[0][1]);
  assert.ok(corner>0&&fold[0][0]<axis&&fold.at(-1)[1]<base[0][1]);
  assert.ok(base[0][0]<axis&&base.at(-1)[0]>axis&&top>horizontal[0][1]&&bottom<base[0][1]);
 };
 assert.equal(frame.glyph.strokes.length,36);
 assert.equal(misplacedCrossing(frame.glyph,frame.sequence),false);
 check(frame.glyph.medians);
 assertGeometry(frame,'齉');
 const regenerated=await rebuild('齉'),human=final('齉');
 assert.equal(regenerated.glyph.strokes.length,36);
 assert.equal(misplacedCrossing(regenerated.glyph,frame.sequence),false);
 check(regenerated.glyph.medians);
 for(const i of [14,15,16,17,18]){
  assert.equal(regenerated.glyph.strokes[i],human.strokes[i],'齉 重建第 '+(i+1)+' 笔轮廓');
  assertMedianLikeProduct(regenerated.glyph.medians[i],human.medians[i],regenerated.glyph.strokes[i],'齉 重建第 '+(i+1)+' 笔有向中线',{exact:true,char:'齉'});
 }
});

test('牁：左右部件的横（落盘与无草稿重建）',async()=>{
 const paired=read('牁');
 const check=lines=>{
  const [,,cross,,head]=lines;
  assert.ok(bounds(cross)[2]<bounds(head)[0]);
  assert.ok(head.at(-1)[0]-head[0][0]>2*(bounds(cross)[2]-bounds(cross)[0]));
 };
 assert.equal(paired.glyph.strokes.length,9);
 check(paired.glyph.medians);
 assertGeometry(paired,'牁');
 const regenerated=await rebuild('牁'),human=final('牁');
 assert.equal(regenerated.glyph.strokes.length,9);
 check(regenerated.glyph.medians);
 assert.ok(regenerated.component_templates?.some(t=>t.char==='牂'&&t.component==='爿'&&t.slot===0),'牁 采用牂的人工爿来源');
 for(let i=0;i<9;i++){
  assert.equal(regenerated.glyph.strokes[i],human.strokes[i],'牁 重建第 '+(i+1)+' 笔轮廓');
  assertMedianLikeProduct(regenerated.glyph.medians[i],human.medians[i],regenerated.glyph.strokes[i],'牁 重建第 '+(i+1)+' 笔有向中线',{exact:true,char:'牁'});
 }
});

test('口部底横与横折右臂：群、罐、牁',()=>{
 for(const [char,indices] of [['群',[5]],['罐',[10,13]],['牁',[6]]]){
  const lines=read(char).glyph.medians;
  for(const first of indices){
   const [side,turn,row]=lines.slice(first-1,first+2);
   const [x,y,right,top]=bounds(row);
   const corner=turn.findIndex(p=>p[0]>right-30&&p[1]>top+35);
   assert.ok(side[0][1]>side.at(-1)[1]&&right-x>50&&top-y<40,char+' 口底横');
   assert.ok(corner>0&&turn.at(-1)[1]<top+35&&turn[0][0]<turn.at(-1)[0]-50,char+' 横折右臂');
  }
 }
});

test('框右壁：静、肄、肆',()=>{
 for(const [char,slot] of [['静',11],['肄',8],['肆',8]]){
  const [fold,,row]=read(char).glyph.medians.slice(slot-1,slot+2);
  const box=bounds(row);
  assert.ok(box[3]-box[1]<44&&fold.at(-1)[1]<box[3]+36&&fold[0][1]>box[3]+100,char+' 框右壁');
 }
});

test('缺：第 7 笔横折跨过第 9 笔撇并保留横头',()=>{
 const missing=read('缺').glyph.medians;
 assert.ok(missing[6][0][0]<bounds(missing[8])[2]-100&&missing[6].at(-1)[1]<missing[6][0][1]-200,'缺 横折完整横头');
});

test('辣：第 7 笔撇穿过横',()=>{
 const pungent=read('辣').glyph.medians;
 assert.ok(pungent[6][0][1]>bounds(pungent[5])[3]+70&&pungent[6].at(-1)[1]<bounds(pungent[5])[1]-70,'辣 撇穿过横');
});

// 模板的 sha 随模板内容变（中线现量、笔名入 identity 之后都会变），已验收字的存档候选不会重新生成：按当前代码重建一遍看它采用的是不是 馞 的 香。
test('馥、馧：采用馞的人工香旁来源',async()=>{
 const {candidates}=setup();
 for(const char of '馥馧'){
  const template=candidates.componentFor(char,'馞',0,0);
  assert.equal(template.medians.length,9);
  const out=await rebuild(char);
  assert.ok(out.component_templates.some(t=>t.char==='馞'&&t.component==='香'&&
   t.slot===0&&t.sha256===template.sha256),char+' 人工香旁来源');
 }
});

function verifyDay(day){
 const dayBase=day[14],turn=day[12];
 assert.ok(dayBase.at(-1)[0]-dayBase[0][0]>180&&bounds(dayBase)[3]-bounds(dayBase)[1]<25,'馥 第 15 笔封口横');
 assert.ok(turn.at(-1)[0]>dayBase.at(-1)[0]&&turn.at(-1)[1]<dayBase.at(-1)[1],'馥 第 13 笔保留右臂');
}

function verifyDish(lines){
 const dish=lines.slice(13,18);
 const [side,elbow,innerLeft,innerRight,dishBase]=dish;
 assert.ok(side[0][0]<elbow[0][0]&&side[0][1]>side.at(-1)[1]+240);
 assert.ok(elbow.at(-1)[0]>innerRight[0][0]&&elbow.at(-1)[1]<elbow[0][1]-240);
 assert.ok(innerLeft[0][0]<innerRight[0][0]&&[innerLeft,innerRight].every(m=>m[0][1]>m.at(-1)[1]+240));
 assert.ok(dishBase[0][0]<side[0][0]&&dishBase.at(-1)[0]>elbow.at(-1)[0]);
}

function verifyPiercedFrame(lines){
 const [leftWall,frameElbow,lowerRow,piercing]=lines.slice(6);
 assert.ok(bounds(leftWall)[2]-bounds(leftWall)[0]<45&&leftWall[0][1]>leftWall.at(-1)[1]);
 assert.ok(frameElbow[0][0]<piercing.at(-1)[0]&&frameElbow.at(-1)[0]>piercing[0][0]);
 assert.ok(frameElbow.some(([x,y])=>x>piercing[0][0]&&y>lowerRow[0][1]+200)&&frameElbow.at(-1)[1]<lowerRow[0][1]);
 assert.ok(piercing[0][1]>frameElbow[0][1]&&piercing.at(-1)[1]<lowerRow[0][1]);
}

// 落盘候选与无目标草稿的生产重建分别核对，避免只读断言随落盘数据退化。
for(const [char,verify,label] of [['馥',verifyDay,'第 13 笔右臂与第 15 笔封口横'],['馧',verifyDish,'右皿五笔'],['翀',verifyPiercedFrame,'右中贯穿框']]){
 test(char+'：'+label+'（落盘与无草稿重建）',async()=>{
  verify(read(char).glyph.medians);
  const {context,candidates}=setup();
  const input={...await candidates.inputFor(char),deep_recovery:true,semantic_recovery:true};
  const regenerated=generate(input,candidates.entry(char),context.catalog.models,null,candidates.confirmedBi(),
   candidates.referenceFor(char),candidates.automaticComponentsFor(char));
  verify(regenerated.glyph.medians);
 });
}
