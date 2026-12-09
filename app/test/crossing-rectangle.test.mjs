import test from 'node:test';
import {assertMedianLikeProduct,outlineMediansOn} from './helpers/medians.mjs';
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
  // 轮廓与笔序须与已验收产物逐点相同；中线按轮廓量开启后换了来源（冻结产物里是老算法的），逐笔验同向与在本笔内。
  assert.deepEqual(structuredClone(out.glyph.strokes),final.strokes);
  out.glyph.medians.forEach((m,i)=>assertMedianLikeProduct(m,final.medians[i],out.glyph.strokes[i],`${char} 第 ${i+1} 笔中线`,{exact:true,char}));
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

// 交叉带补全（OpenSpec recover-crossing-bands-before-stroke-matching）：原生侧切两侧的墨迹说明它是被穿过笔画的侧切、却缺连接桥时，
// 按横带上下缘配对补连接桥——央 的底横一处、冉 的顶横与中横两处；补后横的左右臂同区、穿过的笔画上下臂同区、带中心两者重叠。
// 只有 T 口（去 的竖底平、撇颈）或只有折角（东 的撇折拐角）的地方没有两笔贯穿的证据，不补。
import {proposeCrossingBands,classifyCut,analyzeCut,bandOwnedBy,containsPoint} from '../lib/bridges/crossing-bands.mjs';
const nativeOf=async char=>endpointsFor({...await candidates.inputFor(char),cut_style:'straight'}).bridges;
const near=(p,q,tol=3)=>Math.hypot(p[0]-q[0],p[1]-q[1])<=tol;
const hasBridge=(bridges,c)=>bridges.some(b=>near(b[0],c[0],0.5)&&near(b[1],c[1],0.5)||near(b[0],c[1],0.5)&&near(b[1],c[0],0.5));
const nativeCut=(native,c)=>native.find(b=>hasBridge([b],c));
const regionsAt=(regions,point)=>regions.filter(path=>containsPoint(path,point)).length;

test('央：底横被中央撇带穿过、侧切俱在缺连接桥，按上下缘配对补两条连接桥，重切后横贯通、撇带贯穿',async()=>{
 const input=await candidates.inputFor('央'),native=await nativeOf('央');
 const {bands,added}=proposeCrossingBands(input,native);
 const band=bands.find(b=>near(b.probes.center,[482,325],4));
 assert.ok(band,'央 的中央交叉应被识别为缺桥的带，实得中心 '+JSON.stringify(bands.map(b=>b.probes.center.map(Math.round))));
 assert.ok(hasBridge(added,[[519.2,338.9],[451.6,338.9]])&&hasBridge(added,[[513,310.3],[444.4,310.3]]),'连接桥沿底横上下缘：'+JSON.stringify(added));
 for(const existing of band.connectors){
  const partial=proposeCrossingBands(input,[...native,existing]).bands.find(b=>near(b.probes.center,band.probes.center));
  assert.equal(partial?.connectors.length,1);
  assert.notEqual(bridgeKey(partial.connectors[0]),bridgeKey(existing));
 }
 const next=extract(input,[...native,...added]);
 assert.ok(bandOwnedBy(band,next.raw,containsPoint),'补后左右臂同区、上下臂同区、带中心两者重叠');
 assert.equal(regionsAt(next.raw,band.probes.left),1);assert.equal(regionsAt(next.raw,band.probes.right),1);
 assert.deepEqual(regionsAt(next.raw,band.probes.center),2);
 assert.equal(bandOwnedBy(band,[...next.raw,'third'],(r,p)=>r==='third'?p===band.probes.left:containsPoint(r,p)),false);
 assert.ok(next.raw.length<extract(input,native).raw.length,'补带后区域数减少');
});

test('冉：顶横、中横各被中竖穿过，两处按不同横带定位各补两条连接桥',async()=>{
 const input=await candidates.inputFor('冉'),native=await nativeOf('冉');
 const {bands,added}=proposeCrossingBands(input,native);
 const top=bands.find(b=>near(b.probes.center,[503,675],4)),middle=bands.find(b=>near(b.probes.center,[503,468],4));
 assert.ok(top&&middle,'冉 的两处交叉应各成一带，实得 '+JSON.stringify(bands.map(b=>b.probes.center.map(Math.round))));
 for(const [band,y0,y1] of [[top,660.5,690.2],[middle,453.6,483.3]]){
  assert.ok(hasBridge(added,[[536.6,y1],[470,y1]])&&hasBridge(added,[[536.6,y0],[470,y0]]),`y ${y0}–${y1} 的连接桥`);
  const next=extract(input,[...native,...added]);
  assert.ok(bandOwnedBy(band,next.raw,containsPoint),`带中心 ${band.probes.center.map(Math.round)} 补后贯通`);
 }
});

test('反例：只有 T 口（去 的竖底平、撇颈）或只有折角（东 的撇折拐角）的地方不补成四臂交叉',async()=>{
 const qu=await candidates.inputFor('去'),quNative=await nativeOf('去');
 assert.equal(classifyCut(analyzeCut(qu,nativeCut(quNative,[[543.7,410.6],[474.1,410.6]]))).kind,'terminal','竖底平是端切');
 assert.equal(classifyCut(analyzeCut(qu,nativeCut(quNative,[[459.8,380.9],[451.6,380.9]]))).kind,'terminal','撇颈是端切');
 const quBands=proposeCrossingBands(qu,quNative);
 assert.ok(quBands.bands.every(b=>b.probes.center[1]>600),'去 只在顶横交叉处补带，底横的 T 口不补：'+JSON.stringify(quBands.bands.map(b=>b.probes.center.map(Math.round))));
 const dong=await candidates.inputFor('东');
 assert.equal(classifyCut(analyzeCut(dong,nativeCut(await nativeOf('东'),[[240.6,354.3],[246.8,384]]))).kind,'other','撇折拐角的切刀既不是端切也不是带侧切');
 assert.ok(proposeCrossingBands(dong,await nativeOf('东')).bands.every(b=>!(near(b.probes.center,[243,369],8))),'东 的拐角处不补带');
});

// 核对重排后的区域和实际播放轮廓。坐标的 y 轴向上。
function playbackOwners(out,point){
 const actual=out.glyph.strokes.flatMap((path,i)=>contains(path,point)?[(i+1)+out.sequence[i][0]]:[]);
 assert.deepEqual(actual,owners(out,point));
 return actual;
}
function travel(out,stroke){
 const line=out.glyph.medians[stroke-1];
 return line.at(-1).map((v,i)=>v-line[0][i]);
}
test('木底的左横臂从撇头分开，横与竖在带内重叠',async()=>{
 for(const [ch,y,k] of [['某',263,6],['栗',270,7]]){
  const c=await build(ch,{});
  assert.ok(travel(c,k)[0]>800&&travel(c,k+1)[1]<-350&&travel(c,k+2)[0]<-300);
  for(const x of [275,650])assert.deepEqual(playbackOwners(c,[x,y]),[k+'横']);
  assert.deepEqual(playbackOwners(c,[505,y]),[k+'横',(k+1)+'竖']);
  for(const offset of [-68,68])assert.deepEqual(playbackOwners(c,[505,y+offset]),[(k+1)+'竖']);
 }
});
test('禽的横臂连入横折钩，撇折贯穿交点，左竖独立',async()=>{
 const c=await build('禽',{});
 assert.ok(travel(c,9)[1]<-250&&travel(c,10)[0]>300&&travel(c,10)[1]<-150);
 for(const p of [[330,230],[620,230],[852,50]])assert.deepEqual(playbackOwners(c,p),['10横折钩']);
 assert.deepEqual(playbackOwners(c,[451,230]),['10横折钩','11撇折']);
 for(const p of [[420,180],[497,283]])assert.deepEqual(playbackOwners(c,p),['11撇折']);
 assert.deepEqual(playbackOwners(c,[166,50]),['9竖']);
});

test('煮的第三笔长横与第四笔长撇贯通，日的两根竖边仍各归本笔',async()=>{
 const c=await build('煮',{});
 assert.equal(c.raw.length,12);
 assert.ok(travel(c,3)[0]>800&&travel(c,4)[0]<-750&&travel(c,4)[1]<-400);
 for(const p of [[400,580],[725,580]])assert.deepEqual(playbackOwners(c,p),['3横']);
 assert.deepEqual(playbackOwners(c,[568,580]),['3横','4撇']);
 for(const p of [[635,625],[505,535],[115,354]])assert.deepEqual(playbackOwners(c,p),['4撇']);
 assert.deepEqual(playbackOwners(c,[300,200]),['5竖']);
 for(const p of [[530,458],[763,287]])assert.deepEqual(playbackOwners(c,p),['6横折']);
});

test('秧的禾旁横竖与央部两处交点按最终笔号贯通，框顶连到右竖',async()=>{
 const c=await build('秧',{});
 assert.equal(c.raw.length,10);
 // 撇、横折的起点按起笔定法落在笔身中线与起笔边的交点上（design D15），比端帽中点偏十几个单位，行程按开关分档
 assert.ok(travel(c,3)[1]<-700&&travel(c,7)[0]>350&&travel(c,7)[1]<(outlineMediansOn()?-280:-300)&&travel(c,9)[0]<(outlineMediansOn()?-320:-350));
 for(const [center,left,right,above,below,bar,stem] of [
  [[230,530],[90,530],[343,534],[235,690],[230,50],'2横','3竖'],
  [[668,655],[543,655],[800,655],[670,710],[670,590],'7横折','9撇'],
  [[653,330],[550,330],[750,330],[670,400],[625,260],'8横','9撇'],
 ]){
  assert.deepEqual(playbackOwners(c,center),[bar,stem]);
  for(const p of [left,right])assert.deepEqual(playbackOwners(c,p),[bar]);
  for(const p of [above,below])assert.deepEqual(playbackOwners(c,p),[stem]);
 }
 assert.deepEqual(playbackOwners(c,[475,400]),['6竖']);
 assert.deepEqual(playbackOwners(c,[860,440]),['7横折']);
});
