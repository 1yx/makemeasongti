// Rebuild without drafts and verify the stroke arms lost in the rejected candidates.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {productRefreshed, readReview} from './helpers/medians.mjs';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';

// 旧算法的「折尖前 80px 内有近乎轴向、与撇段整体方向偏差 > 40° 的一段」判据（原 acute-fold-median.mjs 的 foldApproachDefect；模块已删，这里只拿来断言新中线没有这种缺陷）
function approachDefect(median){
 if(!median||median.length<4)return false;
 let c=0;
 for(let i=1;i<median.length;i++)if(median[i][0]<median[c][0])c=i;
 const start=median[0],tip=median[c],overall=Math.atan2(tip[1]-start[1],tip[0]-start[0]);
 let walked=0;
 for(let k=c;k>0;k--){
  const a=median[k-1],b=median[k],dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
  if(walked>80)break;
  walked+=length;
  const ratio=Math.min(Math.abs(dx),Math.abs(dy))/Math.max(Math.abs(dx),Math.abs(dy),1e-9);
  const dev=Math.abs(((Math.atan2(dy,dx)-overall)*180/Math.PI+540)%360-180);
  if(ratio<0.3&&dev>40)return true;
 }
 return false;
}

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

// 纟 的撇折中线：描迹中线在折尖处直角折进笔尖（先竖直落到折段下沿、再水平伸到笔尖），折笔中线规则靠「折尖附近不向两侧中点靠」修好（哟，无模板）；
// 有 纠→纟 部件模板时（绢），部件模板同时携带切分桥与中线：轮廓与笔序随模板；模板中线来自 纠，而 纠 的两笔撇折自己就提前折回，
// 所以到不了笔尖的模板中线在收尾被两腿按区域量替换（OpenSpec measure-fold-median-legs-from-region，决定 1）。
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';
const foldCheck=(out,k)=>{
 const line=out.glyph.medians[k];
 const [feature]=out.sequence[k];
 assert.equal(feature,'撇折');
 assert.ok(!approachDefect(line),`${k+1} 撇折中线不应直角折进笔尖：${JSON.stringify(line.map(p=>p.map(Math.round)))}`);
 // 折尖（最左点）须在区域最左 60px 内，且折尖两侧的采样点都在折尖右上方／右方（回头折）。
 // 中线按轮廓两腿量（OpenSpec recompute-medians-from-outline）时撇止于腋点、接头平行于脚左侧衬线边到脚心，不到笔尖：最左点在区域最左 80px 内（实测 ≤ 68）。
 const region=out.raw[out.order[k]];
 const xs=bounds(tool.svg.convertSVGPathToPaths(region).flat().flatMap(s=>[s.start,s.end]));
 const tip=line.reduce((a,p)=>p[0]<a[0]?p:a,line[0]);
 assert.ok(tip[0]-xs[0]<80,`折尖应落在笔尖处：${Math.round(tip[0]-xs[0])}`);
 return line;
};
test('哟：纟 第 5 笔撇折中线沿两腿到收笔端，不再直角折进笔尖',async()=>{
 const out=generate({...await candidates.inputFor('哟'),deep_recovery:true,semantic_recovery:true},candidates.entry('哟'),ctx.catalog.models,null,candidates.confirmedBi(),candidates.referenceFor('哟'),candidates.automaticComponentsFor('哟'));
 assert.equal(out.raw.length,9);
 foldCheck(out,3);foldCheck(out,4);
});
test('绢：纠→纟 模板接管的两笔撇折轮廓与笔序随模板；中线一律按轮廓两腿量（OpenSpec recompute-medians-from-outline）',async t=>{
 const templates=candidates.automaticComponentsFor('绢');
 if(!templates.some(x=>x.char==='纠'&&x.component==='纟')){t.skip('没有已确认的 纠→纟 来源');return;}
 const input=await candidates.inputFor('绢');
 const out=generate({...input,deep_recovery:true,semantic_recovery:true},candidates.entry('绢'),ctx.catalog.models,null,candidates.confirmedBi(),candidates.referenceFor('绢'),templates);
 const plain=generate({...input,deep_recovery:true,semantic_recovery:true},candidates.entry('绢'),ctx.catalog.models,null,candidates.confirmedBi(),candidates.referenceFor('绢'),[]);
 assert.equal(out.raw.length,10);
 // 不带模板的重建只用来确认切分一致：模板只换了中线，桥集与逐笔轮廓须相同。
 assert.deepEqual(out.bridges,plain.bridges);
 for(let k=0;k<out.raw.length;k++)assert.equal(out.raw[out.order[k]],plain.raw[plain.order[k]],'第 '+(k+1)+' 笔轮廓应与无模板重建相同');
 foldCheck(out,0);foldCheck(out,1);
 // 纠 的两笔撇折自己就提前折回（折角离折尖顶点 43／71），模板把这根中线复制过来。中线按轮廓量开启时两笔都由收尾的 outlineMedianPass 换成量出来的中线
 // （记在 median_replaced 里、不在 median_notes 里）：全在区域内，最左点（腋点）离区域最左顶点 ≤ 70。
 assert.ok([1,2].every(k=>out.median_replaced?.includes(k)&&!out.median_notes?.[k]),'两笔撇折都应按轮廓量替换：'+JSON.stringify(out.median_replaced)+' '+JSON.stringify(out.median_notes));
 const polysOf=path=>tool.svg.convertSVGPathToPaths(path).map(p=>tool.svg.getPolygonApproximation(p,4));
 for(const k of [0,1]){
  const path=out.raw[out.order[k]],line=out.glyph.medians[k],polys=polysOf(path);
  const xs=bounds(tool.svg.convertSVGPathToPaths(path).flat().flatMap(s=>[s.start,s.end]));
  const tip=line.reduce((a,p)=>p[0]<a[0]?p:a,line[0]);
  // 来源 纠 刷新过中线后，复制过来的模板中线也是新画法（撇止于脚中段，最左点在腋点），同样按 ≤ 70 验
  const tipLimit=70;
  assert.ok(tip[0]-xs[0]<=tipLimit,'第 '+(k+1)+' 笔折尖离区域最左顶点 '+Math.round(tip[0]-xs[0])+(tipLimit===70?'（应在腋点，≤ 70）':'（应到笔尖）'));
  // 模板中线来自 纠 的产物；纠 刷新过中线后那根中线不再逐点贴 绢 的轮廓，这条只对未刷新的来源验
  // 来源 纠 刷新过中线后那根中线不再逐点贴 绢 的轮廓，区域内这条只对未刷新的来源验
  if(!productRefreshed(readReview(join(root,'data'),'纠')))assert.ok(line.every(pt=>polys.filter(poly=>tool.svg.polygonContainsPoint(poly,pt)).length%2===1),'第 '+(k+1)+' 笔中线所有点应在区域内');
 }
});
