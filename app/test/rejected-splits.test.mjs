// Validate the production candidates that are displayed after a B-II retry.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {generate} from '../lib/production-core.mjs';
import {bounds} from '../lib/bridges/shared.mjs';
import {misplacedCrossing} from '../lib/bridges/crossing-ownership.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const read=char=>JSON.parse(fs.readFileSync(root+'data/auto/'+char.codePointAt(0).toString(16)+'.json'));
execFileSync(process.execPath,['scripts/production/check-generated.mjs','牌','--bridges'],{cwd:root,stdio:'inherit'});
execFileSync(process.execPath,['scripts/production/check-generated.mjs','馞','--retry','--bridges'],{cwd:root,stdio:'inherit'});

const frame=read('齉');
const [horizontal,left,fold,base,stem]=frame.glyph.medians.slice(14,19);
const [x0,,x1]=bounds(left),[axis,bottom,,top]=bounds(stem);
assert.equal(frame.glyph.strokes.length,36);
assert.equal(misplacedCrossing(frame.glyph,frame.sequence),false);
assert.ok(x0<x1&&x1<axis&&horizontal[0][0]<x0&&horizontal.at(-1)[0]>axis);
const corner=fold.findIndex(p=>p[0]>axis&&p[1]>base[0][1]);
assert.ok(corner>0&&fold[0][0]<axis&&fold.at(-1)[1]<base[0][1]);
assert.ok(base[0][0]<axis&&base.at(-1)[0]>axis&&top>horizontal[0][1]&&bottom<base[0][1]);

const paired=read('牁');
const [,,cross,,head]=paired.glyph.medians;
assert.equal(paired.glyph.strokes.length,9);
assert.ok(bounds(cross)[2]<bounds(head)[0]);
assert.ok(head.at(-1)[0]-head[0][0]>2*(bounds(cross)[2]-bounds(cross)[0]));
for(const candidate of [frame,paired]){
 assert.ok(candidate.geometry?.missing_px<=3&&candidate.geometry?.overflow_px<=3);
 assert.deepEqual(candidate.geometry.fragmented_strokes,[]);
 assert.deepEqual(candidate.geometry.empty_strokes,[]);
 assert.ok(candidate.geometry.strokes.every(s=>!s.median_points_outside));
}
console.log('齉 15–19 笔穿框；牁左右部件的横，均通过');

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
for(const [char,slot] of [['静',11],['肄',8],['肆',8]]){
 const [fold,,row]=read(char).glyph.medians.slice(slot-1,slot+2);
 const box=bounds(row);
 assert.ok(box[3]-box[1]<44&&fold.at(-1)[1]<box[3]+36&&fold[0][1]>box[3]+100,char+' 框右壁');
}

const missing=read('缺').glyph.medians;
assert.ok(missing[6][0][0]<bounds(missing[8])[2]-100&&missing[6].at(-1)[1]<missing[6][0][1]-200,'缺 横折完整横头');
const pungent=read('辣').glyph.medians;
assert.ok(pungent[6][0][1]>bounds(pungent[5])[3]+70&&pungent[6].at(-1)[1]<bounds(pungent[5])[1]-70,'辣 撇穿过横');

const context=createContext(root,root+'data');
const candidates=createCandidates(context,{});
for(const char of '馥馧'){
 const template=candidates.componentFor(char,'馞',0,0);
 assert.equal(template.medians.length,9);
 assert.ok(read(char).component_templates.some(t=>t.char==='馞'&&t.component==='香'&&
  t.slot===0&&t.sha256===template.sha256),char+' 人工香旁来源');
}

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
for(const [char,verify] of [['馥',verifyDay],['馧',verifyDish],['翀',verifyPiercedFrame]]){
 verify(read(char).glyph.medians);
 const input={...await candidates.inputFor(char),deep_recovery:true,semantic_recovery:true};
 const regenerated=generate(input,candidates.entry(char),context.catalog.models,null,candidates.confirmedBi(),
  candidates.referenceFor(char),candidates.automaticComponentsFor(char));
 verify(regenerated.glyph.medians);
}
