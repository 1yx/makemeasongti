// 共边切线转角与试切（app/lib/bridges/ren-shoulder.mjs）：琟两种切口约 108° 与 4°；人工核实的 8 处接缝两端平顺；
// 曲线反向、等价直线表示、退化切线和不同尺寸下评分稳定；试切只改变撇、竖两笔。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import {shoulderAngles,shoulderVerdict,outlineEdges,edgeTangent,trialSeam,SMOOTH_LIMIT,FOLD_LIMIT} from '../lib/bridges/ren-shoulder.mjs';
import {generate} from '../lib/production-core.mjs';

const root=new URL('../../',import.meta.url).pathname;
const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/ren-shoulder-741f.json',import.meta.url),'utf8'));
const samples=JSON.parse(fs.readFileSync(root+'scripts/production/ren-shoulder-samples-20261125.json','utf8'));
const seams={
 '1-4':{seam:fixture.variants['1-4'].seam,slot:4},
 '2-4':{seam:fixture.variants['2-4'].seam,slot:4},
};
const catalog=JSON.parse(fs.readFileSync(root+'data/catalog.json','utf8'));
const build=variant=>{
 const f=fixture.font_input,draft={char:'琟',hash:f.hash,font:f.font,bridges:variant.bridges,preserve_bridges:variant.bridges,cut_style:'straight',auto_recovery:false};
 return generate({...f,expected_count:12},catalog.characters['琟'],catalog.models,draft,null,null,[]);
};
const regions=(result,slot)=>[result.raw[result.order[slot]],result.raw[result.order[slot+1]]];
const fmt=path=>{let out='';for(const [i,e] of outlineEdges(path).entries())out+=(i?'':'M '+e.start.join(' ')+' ')+(e.curve?'Q '+e.control.join(' ')+' '+e.end.join(' ')+' ':'L '+e.end.join(' ')+' ');return out+'Z';};
const reversed=path=>{const edges=outlineEdges(path).reverse().map(e=>({start:e.end,end:e.start,curve:e.curve,control:e.control}));let out='';for(const [i,e] of edges.entries())out+=(i?'':'M '+e.start.join(' ')+' ')+(e.curve?'Q '+e.control.join(' ')+' '+e.end.join(' ')+' ':'L '+e.end.join(' ')+' ');return out+'Z';};
const straightened=path=>{const edges=outlineEdges(path);let out='';for(const [i,e] of edges.entries())out+=(i?'':'M '+e.start.join(' ')+' ')+'L '+e.end.join(' ')+' ';return out+'Z';};
const scaled=(path,k)=>{const edges=outlineEdges(path);const s=p=>p.map(v=>v*k);let out='';for(const [i,e] of edges.entries())out+=(i?'':'M '+s(e.start).join(' ')+' ')+(e.curve?'Q '+s(e.control).join(' ')+' '+s(e.end).join(' ')+' ':'L '+s(e.end).join(' ')+' ');return out+'Z';};

await test('琟：错误切口 1–4 在撇区域上端约 108°，正确切口 2–4 约 4°',()=>{
 const wrong=build(fixture.variants['1-4']),right=build(fixture.variants['2-4']);
 const a=shoulderAngles(regions(wrong,4),seams['1-4'].seam),b=shoulderAngles(regions(right,4),seams['2-4'].seam);
 assert.ok(Math.abs(a.pie.upper-108)<2,`1–4 上端 ${a.pie.upper}`);
 assert.ok(Math.abs(b.pie.upper-4)<1.5,`2–4 上端 ${b.pie.upper}`);
 assert.ok(b.pie.lower<FOLD_LIMIT,'2–4 下端平顺');
 assert.equal(shoulderVerdict(a).status,'sharp_fold');
 assert.equal(shoulderVerdict(b).status,'ok');
});

await test('人工核实的 8 处普通亻与隹肩接缝：撇区域两端均在 8° 以内，判为平顺',()=>{
 for(const inst of samples.human_verified){
  const c=JSON.parse(fs.readFileSync(root+'data/auto/'+inst.char.codePointAt(0).toString(16)+'.json','utf8'));
  const angles=shoulderAngles([c.raw[c.order[inst.slot_pie]],c.raw[c.order[inst.slot_shu]]],inst.seam[0].points);
  assert.ok(angles?.pie,inst.char+' 共边可定位');
  assert.ok(angles.pie.upper<=8&&angles.pie.lower<=8,`${inst.char} 第 ${inst.slot_pie+1}–${inst.slot_shu+1} 笔：上 ${angles.pie.upper} 下 ${angles.pie.lower}`);
  assert.equal(shoulderVerdict(angles).status,'ok',inst.char);
 }
});

await test('评分稳定：曲线反向、等价直线表示、放大缩小不改变判定',()=>{
 const wrong=build(fixture.variants['1-4']),right=build(fixture.variants['2-4']);
 const cases=[['琟1-4',regions(wrong,4),seams['1-4'].seam],['琟2-4',regions(right,4),seams['2-4'].seam]];
 for(const inst of samples.human_verified){
  const c=JSON.parse(fs.readFileSync(root+'data/auto/'+inst.char.codePointAt(0).toString(16)+'.json','utf8'));
  cases.push([inst.char,[c.raw[c.order[inst.slot_pie]],c.raw[c.order[inst.slot_shu]]],inst.seam[0].points]);
 }
 for(const [name,[pie,shu],seam] of cases){
  const base=shoulderAngles([pie,shu],seam);
  const verdict=shoulderVerdict(base).status;
  const rev=shoulderAngles([reversed(pie),shu],seam);
  assert.ok(Math.abs(rev.pie.upper-base.pie.upper)<0.05&&Math.abs(rev.pie.lower-base.pie.lower)<0.05,name+' 反向后角度不变');
  for(const k of [0.5,2]){
   const s=shoulderAngles([scaled(pie,k),scaled(shu,k)],seam.map(p=>p.map(v=>v*k)));
   assert.ok(Math.abs(s.pie.upper-base.pie.upper)<0.05,name+' 缩放后角度不变');
  }
  const straight=shoulderAngles([straightened(pie),shu],seam);
  assert.ok(Math.abs(straight.pie.upper-base.pie.upper)<=8,name+' 直线表示下角度接近');
  assert.equal(shoulderVerdict(straight).status,verdict,name+' 直线表示下判定不变');
 }
});

await test('退化切线：控制点与端点重合时退到弦方向，不抛错',()=>{
 const path='M 0 0 Q 0 0 100 0 L 100 100 L 0 100 L 0 0 Z';
 const edges=outlineEdges(path);
 assert.deepEqual(edgeTangent(edges[0],'start'),[1,0]);
 assert.deepEqual(edgeTangent(edges[0],'end'),[1,0]);
 const turn=shoulderAngles([path,'M 100 0 L 100 100 L 200 100 L 200 0 L 100 0 Z'],[[100,0],[100,100]]);
 assert.equal(turn.pie.upper,90,'共边与上边成直角');
 assert.ok(shoulderVerdict(turn).status==='sharp_fold');
});

await test('试切：把 1–4 换成 2–4 只改变撇、竖两笔的区域，其余区域路径逐字相同',()=>{
 const wrong=build(fixture.variants['1-4']);
 const trial=trialSeam(fixture.font_input,fixture.variants['1-4'].bridges,seams['1-4'].seam,seams['2-4'].seam,fixture.variants['1-4'].bridges);
 assert.equal(trial.result.raw.length,12);
 assert.ok(!trial.result.log.some(l=>l.cls==='error'));
 // 区域按边集合比较（闭合路径的起点可能轮转，不属于几何差异）。
 const canonical=p=>outlineEdges(p).map(e=>[e.start,e.end,e.control].map(x=>x?x.join(','):'-').join('>')).sort().join('|');
 const changed=trial.result.raw.filter(p=>!wrong.raw.some(q=>canonical(q)===canonical(p)));
 // 共边两侧的两个区域改变；其余十个区域的边集合逐一相同。
 const unchanged=trial.result.raw.filter(p=>wrong.raw.some(q=>canonical(q)===canonical(p)));
 assert.equal(unchanged.length,10);
 assert.equal(changed.length,2);
 assert.deepEqual(trial.changed,{removed:1,added:1});
});
