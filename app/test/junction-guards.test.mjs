// 交点守卫（OpenSpec complete-stroke-junction-cuts）：①′ 亻肩三角的肩块归竖、②′ L 角补原生端点对并删折角切刀、③′ 跨切刀交点的长桥去桥并投影竖刀。
// 夹具 腋 腐 胰 腺 按默认路径（深度＋语义，不带草稿）生成后与人工验收产物逐笔对照；还 遂（约定未定的位置）、已验收单人旁字 什、
// 口模板 虽、交叉带正例 拷 咖 伪 往 低 抛 作「不能弄坏」的对照。重建一律不带目标字草稿，断言才读 data/reviewed 与 data/bridges。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {generate} from '../lib/production-core.mjs';
import {resample, distance} from '../lib/bridges/shared.mjs';
import {assertMedianLikeProduct} from './helpers/medians.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const ctx=createContext(root,root+'data');
const candidates=createCandidates(ctx,{});
const read=path=>JSON.parse(readFileSync(root+'data/'+path));
const gap=(a,b)=>{const x=resample(a),y=resample(b);return Math.max(...x.map(p=>Math.min(...y.map(q=>distance(p,q)))),...y.map(p=>Math.min(...x.map(q=>distance(p,q)))));};
const TOLERANCE=10;
const SWITCHES=['JUNCTION_OWNER_REPAIR','JUNCTION_PAIR_REPAIR','PROJECTED_CUT_REPAIR'];

async function defaultPath(char,{off=[]}={}){
 const key=char+'|'+[...off].sort().join(',');
 if(cache.has(key))return cache.get(key);
 const input=await candidates.inputFor(char),entry=candidates.entry(char);
 const saved=SWITCHES.map(k=>process.env[k]);
 SWITCHES.forEach(k=>{if(off.includes(k))process.env[k]='off';else delete process.env[k];});
 // 模板同服务端默认路径（落盘候选的部件模板＋自动来源）：腺 的长桥只在带模板的路径上出现。
 const stored=candidates.stored(char),templates=[candidates.previousComponentFor(char,stored?.component_template),...candidates.automaticComponentsFor(char)].filter(Boolean);
 try{const out=generate({...input,deep_recovery:true,semantic_recovery:true},entry,ctx.catalog.models,null,null,candidates.referenceFor(char),templates);cache.set(key,out);return out;}
 finally{SWITCHES.forEach((k,i)=>saved[i]===undefined?delete process.env[k]:process.env[k]=saved[i]);}
}
const manual=char=>read('reviewed/'+char+'.json');
const code=char=>char.codePointAt(0).toString(16);
// 上游工具 vm 上下文里的数组原型不同，一律按 JSON 比较。
const json=v=>JSON.stringify(v);
const roundPoints=b=>json(b.map(p=>p.map(Math.round)).sort((x,y)=>x[0]-y[0]||x[1]-y[1]));
// 同一字同一开关组合只生成一次（带模板的默认路径一次要十几秒）。
const cache=new Map();

for(const [char,stroke,slanted] of [['腋',8,7],['腐',5,4]]){
 test(`${char}：单人旁肩部的原生三角默认取了下斜刀，守卫①′改取上斜刀，第 ${stroke} 笔拿到肩块、与人工产物一致`,async()=>{
  const before=await defaultPath(char,{off:SWITCHES}),after=await defaultPath(char);
  assert.equal(before.raw.length,candidates.entry(char).count);
  assert.ok(gap(before.glyph.medians[stroke-1],manual(char).medians[stroke-1])>TOLERANCE,'关掉守卫时第 '+stroke+' 笔应当与人工不一致');
  const record=after.junction_owner_repair;
  assert.ok(record,'采用后带 junction_owner_repair');
  assert.equal(record.version,'junction-owner-2026-12-07.1');
  assert.equal(record.sites.length,1);
  assert.deepEqual(record.sites[0].strokes,[stroke,slanted]);
  assert.equal(record.sites[0].component,'亻');
  assert.equal(roundPoints(record.sites[0].removed),roundPoints(char==='腋'?[[447,395],[508,446]]:[[335,534],[397,562]]),'换掉的是下斜刀');
  assert.equal(roundPoints(record.sites[0].kept),roundPoints(char==='腋'?[[447,395],[500,479]]:[[396,594],[335,534]]),'取的是上斜刀');
  assert.ok(!('junction_pair_repair' in after)&&!('projected_cut_repair' in after));
  const product=manual(char);
  for(const [i,[feature]] of candidates.entry(char).sequence.entries()){
   assert.equal(after.glyph.strokes[i],product.strokes[i],`第 ${i+1} 笔 ${feature} 轮廓与人工产物相同`);
   // 中线按轮廓量开启后与人工产物的中线不再逐点相近：验同向、在本笔内、起收端相近。
   assertMedianLikeProduct(after.glyph.medians[i],product.medians[i],after.glyph.strokes[i],`第 ${i+1} 笔 ${feature} 中线`,{tolerance:TOLERANCE,char});
  }
 });
}

test('还 遂：三角不在单人旁肩部（撇×竖起笔），约定未定，守卫①′不动，逐笔与关掉时相同',async()=>{
 for(const char of '还遂'){
  const off=await defaultPath(char,{off:['JUNCTION_OWNER_REPAIR']}),on=await defaultPath(char);
  assert.ok(!('junction_owner_repair' in on),char);
  assert.ok(json(on.glyph)===json(off.glyph)&&json(on.bridges)===json(off.bridges),char);
 }
});

test('已验收单人旁字 什：肩块本就归竖，守卫①′不触发；口模板的 虽 与交叉带正例 拷 咖 伪 往 低 抛：三道交点守卫开关结果逐字节相同',async()=>{
 for(const char of '什虽拷咖伪往低抛'){
  const off=await defaultPath(char,{off:SWITCHES}),on=await defaultPath(char);
  assert.equal(json(on),json(off),char);
 }
});

test('胰：横与竖折折钩并成一块，守卫②′补 L 角端点对并删折角切刀，第 7、8 笔与人工产物一致',async()=>{
 const entry=candidates.entry('胰');
 const before=await defaultPath('胰',{off:SWITCHES}),after=await defaultPath('胰');
 assert.ok(gap(before.glyph.medians[6],manual('胰').medians[6])>TOLERANCE||gap(before.glyph.medians[7],manual('胰').medians[7])>TOLERANCE,'关掉守卫时第 7、8 笔与人工不一致');
 const record=after.junction_pair_repair;
 assert.ok(record,'采用后带 junction_pair_repair');
 assert.equal(record.version,'junction-pair-2026-12-07.1');
 assert.equal(record.sites.length,1);
 const site=record.sites[0];
 assert.equal(roundPoints(site.pair),roundPoints([[522,475],[500,444]]),'补的是人工那一对原生凹角端点');
 assert.equal(roundPoints(site.removed),roundPoints([[416,341],[476,332]]),'删掉的是折角处拆开竖折折钩的原生切刀');
 assert.equal(json(site.strokes),json([7,8]));
 const char='胰',product=manual('胰');
 for(const [i,[feature]] of entry.sequence.entries()){
  assert.equal(after.glyph.strokes[i],product.strokes[i],`第 ${i+1} 笔 ${feature} 轮廓与人工产物相同`);
  // 中线按轮廓量开启后与人工产物的中线不再逐点相近：验同向、在本笔内、起收端相近。
  assertMedianLikeProduct(after.glyph.medians[i],product.medians[i],after.glyph.strokes[i],`第 ${i+1} 笔 ${feature} 中线`,{tolerance:TOLERANCE,char});
 }
});

test('腺：水的接头加了跨交点长桥，守卫③′去长桥、投影竖刀，第 10、13 笔与人工产物一致，切点与人工草稿的向上投影相同',async()=>{
 const before=await defaultPath('腺',{off:['PROJECTED_CUT_REPAIR']}),after=await defaultPath('腺');
 assert.ok(gap(before.glyph.medians[9],manual('腺').medians[9])>TOLERANCE,'关掉守卫时第 10 笔与人工不一致');
 const record=after.projected_cut_repair;
 assert.ok(record,'采用后带 projected_cut_repair');
 assert.equal(record.version,'projected-cut-2026-12-07.1');
 assert.equal(record.sites.length,1);
 const site=record.sites[0];
 assert.equal(json(site.foot.map(v=>+v.toFixed(3))),json(read('bridges/wenjin-'+code('腺')+'.json').extra_endpoints[0].point.map(v=>+v.toFixed(3))),'垂足与人工草稿 extra_endpoints 的点相同');
 assert.equal(site.natives.length,2);
 assert.equal(json(site.strokes.slice().sort((a,b)=>a-b)),json([10,13]));
 const char='腺',product=manual('腺');
 for(const [i,[feature]] of candidates.entry('腺').sequence.entries()){
  assert.equal(after.glyph.strokes[i],product.strokes[i],`第 ${i+1} 笔 ${feature} 轮廓与人工产物相同`);
  // 中线按轮廓量开启后与人工产物的中线不再逐点相近：验同向、在本笔内、起收端相近。
  assertMedianLikeProduct(after.glyph.medians[i],product.medians[i],after.glyph.strokes[i],`第 ${i+1} 笔 ${feature} 中线`,{tolerance:TOLERANCE,char});
 }
});

test('三道守卫关闭时都不带记录，结果与各自打开时不同（腺 胰 腋）',async()=>{
 for(const [char,key] of [['腋','junction_owner_repair'],['胰','junction_pair_repair'],['腺','projected_cut_repair']]){
  const off=await defaultPath(char,{off:SWITCHES});
  assert.ok(!(key in off),char);
  const on=await defaultPath(char);
  assert.ok(key in on,char);
 }
});
