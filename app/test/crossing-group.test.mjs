// Rebuild without drafts and verify the stroke arms lost in the rejected candidates.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {generate} from '../lib/production-core.mjs';
import {bounds} from '../lib/bridges/shared.mjs';
import {test} from 'node:test';
import {contains} from '../../scripts/stroke-junction-validation/lib.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const ctx=createContext(root,root+'data');
const candidates=createCandidates(ctx,{});
for(const char of '辉飙'){
 const entry=candidates.entry(char);
 const input={...await candidates.inputFor(char),deep_recovery:true};
 const result=generate(input,entry,ctx.catalog.models,null,candidates.confirmedBi(),
  candidates.referenceFor(char),candidates.automaticComponentsFor(char));
 assert.equal(result.glyph.strokes.length,entry.count);
 assert.deepEqual(result.reasons,[]);
 const lines=result.glyph.medians;
 const horizontal=(index,span)=>assert.ok(lines[index-1].at(-1)[0]-lines[index-1][0][0]>span,char+' 横 '+index);
 if(char==='辉'){
  horizontal(9,450);
  horizontal(11,450);
  const fold=lines[9],vertical=lines[11];
  assert.ok(fold.some(p=>p[0]<550&&p[1]<370)&&fold.at(-1)[0]>900);
  assert.ok(bounds(vertical)[2]-bounds(vertical)[0]<100&&vertical[0][1]-vertical.at(-1)[1]>500);
 }else{
  for(const [index,span] of [[1,350],[5,200],[9,180]])horizontal(index,span);
  const dot=lines[7],falling=lines[12],hook=lines[13];
  assert.ok(dot.at(-1)[0]>dot[0][0]&&dot[0][1]-dot.at(-1)[1]>50&&bounds(dot)[2]-bounds(dot)[0]<70);
  assert.ok(bounds(falling)[2]<580&&falling[0][1]-falling.at(-1)[1]>800);
  assert.ok(hook[0][0]<620&&hook[0][1]>700&&hook.some(p=>p[0]>840&&p[1]>700));
  assert.ok(Math.min(...hook.map(p=>p[1]))<40&&hook.at(-1)[1]>140);
 }
 console.log(char,entry.count,'笔，多处交叉与相邻笔方向通过');
}

// 竖被斜笔穿过（crossing-rectangle 的竖情形）：化 的匕撇穿过竖弯钩，桥搜索只留竖右缘的切刀时撇尾并进了竖弯钩；
// 默认路径与 deep+semantic 路径下都应补齐交叉矩形：第 3 笔从右上到左下撇尾，第 4 笔从竖顶到钩，两笔在交叉区重叠。
// 亻 的切刀来自人工确认的部件模板，没有可用模板时跳过（无模板时整字对应本身就不成立）。
for(const [name,flags] of [['默认',{}],['deep+semantic',{deep_recovery:true,semantic_recovery:true}]]){
 test(`化（${name}）：撇穿过竖弯钩，第 3 笔到撇尾、第 4 笔上下连续`,async t=>{
  const templates=[candidates.leftRenFor('化'),...candidates.automaticComponentsFor('化')].filter(Boolean);
  if(!templates.length){t.skip('没有已确认的 亻 部件模板');return;}
  const entry=candidates.entry('化');
  const out=generate({...await candidates.inputFor('化'),...flags},entry,ctx.catalog.models,null,candidates.confirmedBi(),candidates.referenceFor('化'),templates);
  assert.equal(out.glyph.strokes.length,entry.count);
  assert.deepEqual(out.reasons,[]);
  assert.equal(out.bridges.length,5,'亻模板桥 + 竖两缘两条竖桥 + 两条连接桥');
  const owners=point=>out.sequence.map(([f],k)=>contains(out.raw[out.order[k]],point)?`${k+1}${f}`:null).filter(Boolean);
  assert.deepEqual(owners([537,330]),['3平撇','4竖弯钩']);
  assert.deepEqual(owners([480,295]),['3平撇']);
  assert.deepEqual(owners([600,375]),['3平撇']);
  assert.deepEqual(owners([537,420]),['4竖弯钩']);
  assert.deepEqual(owners([537,240]),['4竖弯钩']);
  const [pie,hook]=out.glyph.medians.slice(2);
  assert.ok(pie[0][0]>850&&pie.at(-1)[0]<400&&pie.at(-1)[1]<250,'第 3 笔撇从右上起到左下撇尾');
  assert.ok(hook[0][1]>800&&hook.at(-1)[0]>900&&hook.slice(1).some((p,k)=>{const a=hook[k];return a[1]>=330&&p[1]<=330&&Math.abs(a[0]+(p[0]-a[0])*(330-a[1])/(p[1]-a[1])-537)<12;}),'第 4 笔竖弯钩从竖顶经交叉带到钩');
 });
}

// 派生模板（舐→氐，derived）沿用的切法里氐的横左段并在竖提里、搜索又补了斜切刀：交叉矩形修复对派生模板结果同样生效，
// 且先于井字格重生成（井字格路径不跑 restore 序列，横外段曾因此回到竖提里）。
test('低：派生模板沿用的切法里氐的横左段并进竖提，补回交叉矩形后横从左段到右端',async t=>{
 const templates=[candidates.leftRenFor('低'),...candidates.automaticComponentsFor('低')].filter(Boolean);
 if(!templates.some(x=>x.kind==='derived'||x.references)){t.skip('没有 舐→氐 的派生模板');return;}
 const entry=candidates.entry('低');
 const out=generate({...await candidates.inputFor('低'),deep_recovery:true,semantic_recovery:true},entry,ctx.catalog.models,null,candidates.confirmedBi(),candidates.referenceFor('低'),templates);
 assert.equal(out.raw.length,entry.count);
 const owners=point=>out.sequence.map(([f],k)=>contains(out.raw[out.order[k]],point)?`${k+1}${f}`:null).filter(Boolean);
 assert.deepEqual(owners([550,445]),['5横'],'氐的横左段应回到第 5 笔，实为 '+JSON.stringify(owners([550,445])));
 assert.deepEqual(owners([800,450]),['5横']);
 assert.deepEqual(owners([700,445]),['5横','6斜钩'],'横与斜钩在交叉区重叠');
 assert.deepEqual(owners([430,480]),['4竖提']);
 assert.deepEqual(owners([430,410]),['4竖提']);
});
