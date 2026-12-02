// 缺原生角点的交叉错切（OpenSpec repair-crossing-stroke-ownership）：诿 的横右段并进竖，竖另一缘那条桥不在原生桥里。
// 修复按横带上下缘与竖缘的实际轮廓交点构造端点补交叉矩形：横从左端贯穿到右端、竖上下完整、二者在交叉带重叠；其余笔区域不变；
// 缺臂负例仍被 hasMisassignedCrossing 拦住，完整「十」与已不复错切的 瑃 不受影响。不读实时人工记录。
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {generate} from '../lib/production-core.mjs';
import {repairCrossingFromOutline} from '../lib/bridges/crossing-rectangle.mjs';
import {hasMisassignedCrossing} from '../lib/bridges/crossing-ownership.mjs';
import {contains} from '../../scripts/stroke-junction-validation/lib.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url)),dir=path.join(root,'data');
const ctx=createContext(root,dir),read=ctx.read;
ctx.read=file=>file.startsWith(path.join(dir,'reviews')+path.sep)?null:read(file);
const candidates=createCandidates(ctx,{});
const build=async(char,flags={deep_recovery:true},allowLocalRepair=true)=>generate({...await candidates.inputFor(char),...flags},candidates.entry(char),ctx.catalog.models,null,null,candidates.referenceFor(char),[],null,allowLocalRepair);
const region=(out,k)=>out.raw[out.order[k]];
const owners=(out,point)=>out.sequence.map(([f],k)=>contains(region(out,k),point)?`${k+1}${f}`:null).filter(Boolean);

test('诿：横右段并进竖的交叉错切按实际轮廓交点补回，横贯穿、竖完整、其余笔不变',async()=>{
  const out=await build('诿');
  assert.equal(out.raw.length,10);
  assert.ok(!out.reasons.includes('crossing_misassigned'),'修复前：crossing_misassigned');
  assert.ok(out.outline_crossing&&out.outline_crossing.length===2,'应记下补的两条桥（竖右缘竖桥＋沿横带底边的连接桥）');
  // 交叉带 601–668×598–629（内部坐标 y 向上）：中心横竖重叠，左段与右段只归横，上下只归竖。
  const center=[634,613],left=[560,613],right=[700,613],above=[634,645],below=[634,585];
  assert.deepEqual(owners(out,center).sort(),['4横','5竖']);
  assert.deepEqual(owners(out,left),['4横']);
  assert.deepEqual(owners(out,right),['4横']);
  assert.deepEqual(owners(out,above),['5竖']);
  assert.deepEqual(owners(out,below),['5竖']);
  const [heng,shu]=[out.glyph.medians[3],out.glyph.medians[4]];
  assert.ok(Math.min(...heng.map(p=>p[0]))<330&&Math.max(...heng.map(p=>p[0]))>950,'横从左端贯穿到右端');
  assert.ok(Math.max(...shu.map(p=>p[1]))>740&&Math.min(...shu.map(p=>p[1]))<400,'竖上下完整');
  // 其余八笔每笔中线两端都落在自己区域内，且都不同于横／竖的区域。
  for(const k of [0,1,2,5,6,7,8,9]){const line=out.glyph.medians[k];assert.ok(contains(region(out,k),line[0])&&contains(region(out,k),line.at(-1)),`第 ${k+1} 笔两端应在自己区域内`);}
  // 修好的结果再过一次：不再有可修的错切。
  const again=repairCrossingFromOutline({...await candidates.inputFor('诿')},candidates.entry('诿'),{bridges:out.bridges,result:{raw:out.raw,strokes:out.glyph.strokes,medians:out.glyph.medians,preserve_bridges:out.preserve_bridges},order:out.order.map((_,k)=>k),reversed:out.glyph.strokes.map(()=>false)});
  assert.equal(again,null);
});

test('修前对照：关掉局部修补时 诿 仍被判错切（缺臂负例仍被拦）；瑃 不再错切、完整「十」保持通过且无可补交叉',async()=>{
  const before=await build('诿',{deep_recovery:true},false);
  assert.ok(before.reasons.includes('crossing_misassigned'),'修前对照应保留错切');
  assert.equal(hasMisassignedCrossing({char:'诿',strokes:before.glyph.strokes,medians:before.glyph.medians},before.sequence.map(([f])=>[f])),true,'缺臂负例仍被拦');
  // （关掉 allowLocalRepair 也关掉了中线精化，这个对照状态的横中线端点与进程内修补时刻不同，不能直接喂修补器；修好在第一条里按进程内结果核对。）
  const rui=await build('瑃');
  assert.ok(!rui.reasons.includes('crossing_misassigned'));
  const shi=await build('十');
  assert.equal(shi.raw.length,2);assert.ok(!shi.reasons.includes('crossing_misassigned'));
  assert.equal(repairCrossingFromOutline({...await candidates.inputFor('十')},candidates.entry('十'),{bridges:shi.bridges,result:{raw:shi.raw,strokes:shi.glyph.strokes,medians:shi.glyph.medians,preserve_bridges:shi.preserve_bridges},order:shi.order.map((_,k)=>k),reversed:[false,false]}),null,'完整的十没有可补的交叉');
});
