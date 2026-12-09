// 折笔折角处的三角面：乳 的横撇折角带笔头，原生切刀在折角处多切一刀（B–C），桥搜索为凑笔数用三条桥围成三角面把横撇的横段、撇段重新拼在一起，
// 追踪中线只描到撇段和笔头。三条边都贴着同一笔时删去这三条桥，横撇复原为用户手工修桥验收的切法。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {generate} from '../lib/production-core.mjs';
import {bridgeKey} from '../lib/bridges/shared.mjs';
import {contains} from '../../scripts/stroke-junction-validation/lib.mjs';
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';
import {extract} from '../lib/bridge-core.mjs';

// 不读实时人工记录：只用字体轮廓与参考中线生成（乳 的 乚 模板来自人工确认的来源，这里不用；已验收产物只作对照）。
const root=fileURLToPath(new URL('../../',import.meta.url)),dir=path.join(root,'data');
const ctx=createContext(root,dir),read=ctx.read;
ctx.read=file=>file.startsWith(path.join(dir,'reviews')+path.sep)?null:read(file);
const candidates=createCandidates(ctx,{});
const build=async(char,flags)=>generate({...await candidates.inputFor(char),...flags},candidates.entry(char),ctx.catalog.models,null,null,candidates.referenceFor(char),[]);
const region=(out,k)=>out.raw[out.order[k]];
const owners=(out,point)=>out.sequence.map(([f],k)=>contains(region(out,k),point)?`${k+1}${f}`:null).filter(Boolean);
const E=[275.456,217.088],seven=[340.992,232.448],six=[340.992,276.48],El=[275.456,268.288],N1=[368.64,364.544],N2=[340.992,367.616],B=[460.8,495.616],C=[446.464,465.92],F=[533.504,458.752];

test('乳：横撇折角处的三角面（B–C 与两条到笔头的桥）删去后，横撇横段、撇段、笔头同属第 5 笔，第 6 笔竖钩从竖顶起',async()=>{
 const out=await build('乳',{deep_recovery:true,semantic_recovery:true});
 assert.equal(out.raw.length,8);
 const keys=out.bridges.map(bridgeKey).sort();
 assert.deepEqual(keys,[[E,El],[seven,six],[E,seven],[El,six],[N1,N2]].map(bridgeKey).sort(),'折角切刀 B–C 与到笔头的两条桥都不该留，实为 '+JSON.stringify(out.bridges.map(b=>b.map(p=>p.map(Math.round)))));
 const [feature]=out.sequence[4];assert.equal(feature,'横撇');
 assert.deepEqual(owners(out,[200,480]),['5横撇']);
 assert.deepEqual(owners(out,[520,490]),['5横撇']);
 assert.deepEqual(owners(out,[440,440]),['5横撇']);
 assert.deepEqual(owners(out,[383,384]),['5横撇']);
 assert.deepEqual(owners(out,[310,345]),['6竖钩']);
 assert.deepEqual(owners(out,[300,252]),['6竖钩','7横']);
 const [pie,hook]=out.glyph.medians.slice(4);
 // 中线按轮廓量（OpenSpec recompute-medians-from-outline）时撤笔的收笔端取平直端边（341→369）的中点；关掉开关时是追踪中线的 348。
 const pieEnd=process.env.OUTLINE_MEDIANS==='off'?348:355;
 assert.ok(Math.abs(pie[0][0]-79)<3&&Math.abs(pie.at(-1)[0]-pieEnd)<4&&pie.at(-1)[1]<380&&pie.some(p=>p[0]>440&&p[1]>470),'第 5 笔横撇从横左端经折角到撇尾，实为 '+JSON.stringify(pie.map(p=>p.map(Math.round))));
 // 中线按轮廓量时竖从中线出墨迹处（笔身顶端的顶边，y≈370）起，追踪中线从起笔头头顶（358）起；两种都算「从竖顶到钩」。
 const hookTop=process.env.OUTLINE_MEDIANS==='off'?Math.abs(hook[0][1]-358)<3:hook[0][1]>=358&&hook[0][1]<=385;
 assert.ok(hookTop&&hook.at(-1)[1]<10,'第 6 笔竖钩从竖顶到钩，实为 '+JSON.stringify([hook[0],hook.at(-1)]));
 // 与用户手工修桥（删 B–C 及两条到笔头的桥）后验收的产物逐项一致；中线按轮廓量后产物的中线换了来源（冻结产物里仍是旧算法的），只比轮廓，中线另验在本笔内。
 const final=JSON.parse(fs.readFileSync(path.join(dir,'reviewed','乳.json'),'utf8'));
 if(process.env.OUTLINE_MEDIANS==='off')assert.deepEqual(structuredClone(out.glyph),final);
 else{
  assert.deepEqual(structuredClone(out.glyph.strokes),final.strokes);
  assert.equal(out.median_source,'outline-legs-v1');
  out.glyph.medians.forEach((line,k)=>{const polys=tool.svg.convertSVGPathToPaths(out.glyph.strokes[k]).map(p=>tool.svg.getPolygonApproximation(p,4));assert.ok(line.length>=2&&line.every(pt=>polys.filter(poly=>tool.svg.polygonContainsPoint(poly,pt)).length%2===1),`第 ${k+1} 笔新中线须全在本笔内`);});
 }
});

test('乳：默认与 deep 路径不经过语义恢复时，折角切刀 B–C 与并进竖钩的撇段也由两桥互换修正（去掉 B–C、补回竖钩头顶的 neck 切刀）',async()=>{
 for(const flags of [{},{deep_recovery:true}]){
  const out=await build('乳',flags);
  assert.ok(!out.bridges.some(b=>bridgeKey(b)===bridgeKey([B,C])),JSON.stringify(flags)+' 不应再含折角切刀 B–C，实为 '+JSON.stringify(out.bridges.map(b=>b.map(p=>p.map(Math.round)))));
  assert.ok(out.bridges.some(b=>bridgeKey(b)===bridgeKey([N1,N2])),JSON.stringify(flags)+' 应含竖钩头顶的 neck 切刀');
  assert.deepEqual(owners(out,[200,480]),['5横撇']);
  assert.deepEqual(owners(out,[440,440]),['5横撇']);
  assert.deepEqual(owners(out,[310,345]),['6竖钩']);
  const line=out.glyph.medians[4];
  assert.ok(line[0][0]<120&&line.at(-1)[0]<400&&line.at(-1)[1]<380,'第 5 笔横撇从横左端经折角到撇尾，实为 '+JSON.stringify(line.map(p=>p.map(Math.round))));
 }
});

// 撇折中线按轮廓的两腿量（OpenSpec recompute-medians-from-outline）：撇沿中心线止于腋点 A、接头平行于脚左侧衬线边到脚心 B、折段从 B 沿弯的中心线到收笔端，
// 不再要求走到笔尖帽中心再折回；最左点（腋点）离区域最左顶点 20–70，全部点在区域内，拐角两侧都有点（不再有 500px 的直线段）。
// 关掉开关（OUTLINE_MEDIANS=off）时回到老规则：追踪中线「直角折进笔尖」（最左采样点离笔尖 87px）由折笔规则修到帽中心再折回，练 的第 5 笔保持追踪中线。
test('系：第 3 笔撇折中线按两腿量、撇止于腋点经接头到脚心；练 的撇折同样按轮廓量替换（开关关闭时为老规则）',async()=>{
 const on=process.env.OUTLINE_MEDIANS!=='off';
 const out=await build('系',{deep_recovery:true,semantic_recovery:true});
 const [feature]=out.sequence[2];assert.equal(feature,'撇折');
 const line=out.glyph.medians[2];
 const region=out.raw[out.order[2]];
 const extreme=Math.min(...tool.svg.getPolygonApproximation(tool.svg.convertSVGPathToPaths(region)[0],2).map(p=>p[0]));
 const tip=line.reduce((a,p)=>p[0]<a[0]?p:a,line[0]);
 assert.ok(on?tip[0]-extreme<70&&tip[0]-extreme>20:tip[0]-extreme<20,'第 3 笔中线最左点离区域最左顶点 '+Math.round(tip[0]-extreme)+(on?'（应在腋点，20–70）':'（应走到笔尖）'));
 assert.ok(line.length>=12&&line.slice(1).every((p,k)=>Math.hypot(p[0]-line[k][0],p[1]-line[k][1])<120),'折段应补点，不应有 500px 的直线段');
 const polys=tool.svg.convertSVGPathToPaths(region).map(p=>tool.svg.getPolygonApproximation(p,4));
 assert.ok(line.every(pt=>polys.filter(poly=>tool.svg.polygonContainsPoint(poly,pt)).length%2===1),'中线所有点应在区域内');
 const tips=line.map((p,k)=>k>0&&k<line.length-1?Math.abs(p[0]-tip[0])<60?k:null:null).filter(v=>v!==null);
 assert.ok(tips.length>=2,'折尖处应是回头折（折尖前后的点都在折尖附近）');
 const lian=await build('练',{deep_recovery:true,semantic_recovery:true});
 const tracer=extract(await candidates.inputFor('练'),lian.bridges).medians[lian.order[4]];
 const measured=lian.glyph.medians[4];
 const same=JSON.stringify(measured)===JSON.stringify(tracer)||JSON.stringify(measured)===JSON.stringify([...tracer].reverse());
 const polys5=tool.svg.convertSVGPathToPaths(lian.raw[lian.order[4]]).map(p=>tool.svg.getPolygonApproximation(p,4));
 const near=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])<=(on?60:10);
 const ends=(near(measured[0],tracer[0])&&near(measured.at(-1),tracer.at(-1)))||(near(measured[0],tracer.at(-1))&&near(measured.at(-1),tracer[0]));
 const inside5=measured.every(pt=>polys5.filter(poly=>tool.svg.polygonContainsPoint(poly,pt)).length%2===1);
 if(on){
  // 新规则：第 5 笔（东 的 𠃌）按轮廓量替换追踪中线，记在 median_replaced 里、不在 median_notes（未通过）里，起止端与追踪中线同向、全在区域内。
  // fold_legs_repair 是 generateOnce 内部折笔循环的记录（它修的中线会被交叉修复等后位步骤用到），与收尾替换无关，不在这里断言。
  assert.ok(!same&&lian.median_replaced?.includes(5)&&!lian.median_notes?.[5]&&ends&&inside5,'练 第 5 笔撇折应按轮廓量替换：起止端同向、全在区域内，实为 '+JSON.stringify(measured.map(p=>p.map(Math.round))));
 }else{
  // 老规则对 练 第 5 笔返回 null、保持追踪中线；两腿按区域量（OpenSpec measure-fold-median-legs-from-region）若替换，须记在 fold_legs_repair 里，起止端与追踪中线一致、全在区域内。
  assert.ok(same||(lian.fold_legs_repair?.includes(5)&&ends&&inside5),'练 第 5 笔撇折应保持追踪中线，或被两腿规则换成起止端一致、全在区域内的中线');
 }
});
