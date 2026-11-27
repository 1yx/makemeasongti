import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {generate} from '../lib/production-core.mjs';
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';
import {bounds,fit,resample} from '../lib/bridges/shared.mjs';
import {extract,endpointsFor} from '../lib/bridge-core.mjs';
import {restoreCrossingRectangles} from '../lib/bridges/crossing-rectangle.mjs';
import {bridgeKey} from '../lib/bridges/shared.mjs';
import {contains} from '../../scripts/stroke-junction-validation/lib.mjs';

// 不读实时人工记录：只用字体轮廓与参考中线生成，结果与人工验收进度无关。
const root=fileURLToPath(new URL('../../',import.meta.url)),dir=path.join(root,'data');
const ctx=createContext(root,dir),read=ctx.read;
ctx.read=file=>file.startsWith(path.join(dir,'reviews')+path.sep)?null:read(file);
const candidates=createCandidates(ctx,{});
const build=async (char,flags={deep_recovery:true})=>generate({...await candidates.inputFor(char),...flags},candidates.entry(char),ctx.catalog.models,null,null,candidates.referenceFor(char),[]);
const region=(out,k)=>out.raw[out.order[k]];
const owners=(out,point)=>out.sequence.map(([f],k)=>contains(region(out,k),point)?`${k+1}${f}`:null).filter(Boolean);
const band=(x0,x1,y0,y1)=>({center:[(x0+x1)/2,(y0+y1)/2],left:[x0-14,(y0+y1)/2],right:[x1+14,(y0+y1)/2],above:[(x0+x1)/2,y1+14],below:[(x0+x1)/2,y0-14]});

// 横被穿过时只保留一侧竖桥的字：补齐交叉矩形后横从外端起、贯穿交叉区，穿过的笔画头尾完整。
test('沥：撇穿过横折钩的横，第 6 笔从横左端起并与撇在交叉区重叠',async()=>{
 const out=await build('沥');
 assert.equal(out.bridges.length,5);
 assert.equal(out.raw.length,7);
 const [feature]=out.sequence[5];assert.equal(feature,'横折钩');
 assert.ok(out.glyph.medians[5][0][0]<520,'第 6 笔起点应回到横左端，实为 '+out.glyph.medians[5][0].map(Math.round));
 assert.ok(out.glyph.medians[6][0][1]>650&&out.glyph.medians[6].at(-1)[0]<450,'第 7 笔撇从头到尾');
 const p=band(636,699,483,514);
 assert.deepEqual(owners(out,p.center),['6横折钩','7撇']);
 assert.deepEqual(owners(out,p.left),['6横折钩']);
 assert.deepEqual(owners(out,p.above),['7撇']);
 assert.deepEqual(owners(out,p.below),['7撇']);
});

test('𬣡：斜钩穿过两横，两处交叉各自补齐，两横均从左端起',async()=>{
 const out=await build('𬣡');
 assert.ok(out.bridges.length>=13,'两处矩形各补 3 条桥：'+out.bridges.length);
 assert.equal(out.raw.length,7);
 for(const [k,[x0,x1,y0,y1]] of [[2,[531,599,560,600]],[3,[562,628,366,407]]]){
  const p=band(x0,x1,y0,y1),bar=`${k+1}${out.sequence[k][0]}`;
  assert.ok(owners(out,p.center).includes(bar)&&owners(out,p.center).includes('5斜钩'),`交叉 ${k+1} 带中心应由 ${bar} 与 5斜钩 重叠`);
  assert.deepEqual(owners(out,p.left),[bar]);assert.deepEqual(owners(out,p.right),[bar]);
  assert.deepEqual(owners(out,p.above),['5斜钩']);assert.deepEqual(owners(out,p.below),['5斜钩']);
 }
 assert.ok(out.glyph.medians[2][0][0]<400&&out.glyph.medians[3][0][0]<400,'两横起点回到左端');
 assert.ok(out.glyph.medians[4][0][1]>800&&out.glyph.medians[4].at(-1)[1]<200,'斜钩自上而下到钩');
});

test('伪：撇穿过横折钩的横（无模板），第 5 笔从横左端起',async()=>{
 const out=await build('伪');
 assert.equal(out.bridges.length,5);
 assert.equal(out.raw.length,6);
 assert.ok(out.glyph.medians[4][0][0]<350,'第 5 笔起点应回到横左端，实为 '+out.glyph.medians[4][0].map(Math.round));
 const p=band(564,633,520,551);
 assert.ok(owners(out,p.center).includes('5横折钩')&&owners(out,p.center).includes('4撇'));
 assert.deepEqual(owners(out,p.left),['5横折钩']);
 assert.deepEqual(owners(out,p.above),['4撇']);assert.deepEqual(owners(out,p.below),['4撇']);
});

// 反例：已人工确认的字不被改动，输出仍与产物逐项相同。
for(const char of ['施','的']){
 test(`${char}：完整轮廓、笔序与有向中线与已验收产物一致`,async()=>{
  const out=await build(char,{});
  const final=ctx.read(path.join(dir,'reviewed',char+'.json'));
  assert.deepEqual(structuredClone(out.glyph),final);
 });
}

test('深：木的横被竖穿过，语义恢复路径下补齐矩形后不再判 crossing_misassigned',async()=>{
 const out=await build('深',{deep_recovery:true,semantic_recovery:true});
 assert.ok(!out.reasons.includes('crossing_misassigned'),'交叉错切告警应解除，实为 '+out.reasons.join('|'));
 const [feature]=out.sequence[7];assert.equal(feature,'横');
 assert.ok(out.glyph.medians[7][0][0]<360&&out.glyph.medians[7].at(-1)[0]>940,'第 8 笔横应从左端到右端');
 assert.ok(out.glyph.medians[8][0][1]>500,'第 9 笔竖应从交叉处上方起笔');
});

// 竖被斜笔穿过：化 的匕撇穿过竖弯钩，原生切刀是竖左右两缘上的两条竖桥；桥搜索只保留右缘一条时撇尾并进了竖弯钩。
// 补回左缘的切刀并沿撇的两侧边缘补连接桥后，撇从头到尾穿过交叉区，竖弯钩在交叉带上下连续，两笔在交叉矩形内重叠。
// 亻 的切刀来自人工确认的模板，这里直接用同一条原生切刀搭出桥搜索留下的状态（其余笔不变）。
const crossingProbes={center:[537,330],above:[537,420],below:[537,240],arm:[600,375],tail:[480,295]};
const crossingOwners=out=>Object.fromEntries(Object.entries(crossingProbes).map(([name,point])=>[name,owners(out,point)]));
test('化：撇穿过竖弯钩，补回左缘切刀与两条连接桥后第 3 笔到撇尾、第 4 笔上下连续',async()=>{
 const input=await candidates.inputFor('化'),entry=candidates.entry('化');
 const [right,left,,,ren]=endpointsFor(input).bridges;
 assert.ok(Math.abs(right[0][0]-571.4)<0.1&&Math.abs(left[0][0]-503.8)<0.1&&Math.abs(ren[0][1]-564.2)<0.1,'原生切刀位置变了：'+JSON.stringify([right,left,ren]));
 const bridges=[right,ren],result=extract(input,bridges);
 assert.equal(result.raw.length,4);
 const order=[2,3,0,1],reversed=[true,true,true,true];
 assert.deepEqual(crossingOwners({raw:result.raw,order,sequence:entry.sequence}),{center:['4竖弯钩'],above:['4竖弯钩'],below:['4竖弯钩'],arm:['3平撇'],tail:['4竖弯钩']},'修复前撇尾在竖弯钩里');
 const fix=restoreCrossingRectangles(input,entry,{result,bridges,order,reversed},new Set([0,1]));
 assert.ok(fix,'应补齐交叉矩形');
 assert.deepEqual(fix.bridges.map(bridgeKey).sort(),[right,left,ren,[right[0],left[0]],[right[1],left[1]]].map(bridgeKey).sort());
 assert.deepEqual(fix.order,order);
 assert.deepEqual(fix.reversed,reversed);
 const ownersAfter=crossingOwners({raw:fix.result.raw,order:fix.order,sequence:entry.sequence});
 assert.deepEqual(ownersAfter,{center:['3平撇','4竖弯钩'],above:['4竖弯钩'],below:['4竖弯钩'],arm:['3平撇'],tail:['3平撇']});
 const line=k=>{const r=fix.order[k],m=fix.result.medians[r];return fix.reversed[r]?[...m].reverse():m;};
 assert.ok(line(2)[0][0]>850&&line(2).at(-1)[0]<400&&line(2).at(-1)[1]<250,'第 3 笔撇从右上起到左下撇尾，实为 '+JSON.stringify([line(2)[0],line(2).at(-1)]));
 assert.ok(line(3)[0][1]>800&&line(3).at(-1)[0]>900&&line(3).slice(1).some((p,k)=>{const a=line(3)[k];return a[1]>=330&&p[1]<=330&&Math.abs(a[0]+(p[0]-a[0])*(330-a[1])/(p[1]-a[1])-537)<12;}),'第 4 笔竖弯钩从竖顶经交叉带到钩，实为 '+JSON.stringify(line(3).map(p=>p.map(Math.round))));
 // 亻 两笔原样不动。
 for(const k of [0,1])assert.equal(fix.result.raw[fix.order[k]],result.raw[order[k]]);
});

// 斜笔穿过横时两条竖桥沿斜笔两缘倾斜（拷 的撇穿考的长横，31px／29px，超出原先 26px 的筛选）、上下探测点须沿斜笔轴线放；
// 两条竖桥都被删、横的外段并进斜笔（咖 的力撇吞了横折钩的横左段，搜索补的斜切刀把横中段隔开）：都补回交叉矩形；
// 派生模板（derived）沿用的切法仍有错切时同样修复（低 的氐横左段并在竖提里）；追踪中线检测到错切而最终中线不再判错切时（往 的竖中线绕进横外段）仍补。
// 交叉矩形从输出桥集里找（四条桥两两共端点围成四边形）：中心上下 20 归穿过的笔画，中心左右各 50 至少一侧只归横，横区在横带高度上盖住整字墨迹宽度的 85%。
const same=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])<0.05;
const cells=bridges=>{
 const has=c=>bridges.some(b=>same(b[0],c[0])&&same(b[1],c[1])||same(b[0],c[1])&&same(b[1],c[0]));
 const out=[];
 for(let i=0;i<bridges.length;i++)for(let j=i+1;j<bridges.length;j++){
  const [a,b]=[bridges[i],bridges[j]];
  if(a.some(p=>b.some(q=>same(p,q))))continue;
  for(const [c,d] of [[[a[0],b[0]],[a[1],b[1]]],[[a[0],b[1]],[a[1],b[0]]]]){
   if(has(c)&&has(d)){out.push({center:[0,1].map(k=>(a[0][k]+a[1][k]+b[0][k]+b[1][k])/4),bridges:[a,b,c,d]});break;}
  }
 }
 return out;
};
const strokesOf=out=>Object.fromEntries(out.sequence.map(([f],k)=>[`${k+1}${f}`,out.raw[out.order[k]]]));
const box=path=>bounds(tool.svg.convertSVGPathToPaths(path).flat().flatMap(s=>[s.start,s.end]));
for(const [char,bar,crossing] of [['拷','6横','7撇'],['咖','4横折钩','5撇'],['伪','5横折钩','4撇'],['往','6横','7竖'],['抛','5横折弯钩','4撇']]){
 test(`${char}：${crossing} 穿过 ${bar}，横的外段回到横，${crossing} 在横带上下连续`,async()=>{
  const input=await candidates.inputFor(char);
  const out=await build(char,{deep_recovery:true,semantic_recovery:true});
  assert.equal(out.raw.length,out.sequence.length);
  const own=point=>owners(out,point);
  const barRegion=strokesOf(out)[bar];
  const cell=cells(out.bridges).find(c=>own(c.center).includes(bar)&&own(c.center).includes(crossing));
  assert.ok(cell,`${char} 应有涉及 ${bar} 的交叉矩形，桥 ${JSON.stringify(out.bridges.map(b=>b.map(p=>p.map(Math.round))))}`);
  const [cx,cy]=cell.center;
  assert.ok(own([cx,cy+20]).includes(crossing),`${char} 交叉中心上方应属 ${crossing}，实为 ${JSON.stringify(own([cx,cy+20]))}`);
  assert.ok(own([cx,cy-20]).includes(crossing),`${char} 交叉中心下方应属 ${crossing}，实为 ${JSON.stringify(own([cx,cy-20]))}`);
  const sides=[[cx-50,cy],[cx+50,cy]].map(own);
  assert.ok(sides.some(o=>o.length===1&&o[0]===bar),`${char} 交叉中心左右应有一侧只属 ${bar}，实为 ${JSON.stringify(sides)}`);
  // 横区宽度不小于参考中线（按整字包围盒缩放）的 80%：外段回到了横。
  const reference=candidates.referenceFor(char);
  const target=bounds(tool.svg.convertSVGPathToPaths(input.path).flat().flatMap(s=>[s.start,s.end]));
  const line=fit(reference.medians[+bar.match(/\d+/)[0]-1],bounds(reference.medians.flat()),target);
  const barBox=box(barRegion),refBox=bounds(line);
  assert.ok(barBox[2]-barBox[0]>=(refBox[2]-refBox[0])*.8,`${char} ${bar} 应横向上接近参考长度：${Math.round(barBox[2]-barBox[0])} 对 ${Math.round(refBox[2]-refBox[0])}`);
 });
}
