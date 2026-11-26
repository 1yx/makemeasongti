import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {generate} from '../lib/production-core.mjs';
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
