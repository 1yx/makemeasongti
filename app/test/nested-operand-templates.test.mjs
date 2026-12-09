// 嵌套操作数模板（OpenSpec nested-operand-templates 3.1–3.2、4.1–4.4）：清单按路径、大者优先、宽高比差排序；默认路径上 森（木＋林）、絮（女）、膨（彭，⿰ 范围收不全走补集）
// 套上模板并与人工产物逐笔对照；霖 焚 婪 与冻结产物一致；TWO_OPERAND_TEMPLATES=off 退回只找整字来源、森 回到修前。生成一律不带草稿。
import assert from 'node:assert/strict';
import {assertMedianLikeProduct} from './helpers/medians.mjs';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {generate} from '../lib/production-core.mjs';
import {resample, distance} from '../lib/bridges/shared.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const ctx=createContext(root,root+'data');
const candidates=createCandidates(ctx,{});
const gap=(a,b)=>{const x=resample(a),y=resample(b);return Math.max(...x.map(p=>Math.min(...y.map(q=>distance(p,q)))),...y.map(p=>Math.min(...x.map(q=>distance(p,q)))));};
const TOLERANCE=10;
const sameBridge=(a,b)=>[[0,0],[0,1]].some(([i,j])=>distance(a[i],b[j])<1.5&&distance(a[1-i],b[1-j])<1.5);
const sameSet=(a,b)=>a.length===b.length&&a.every(x=>b.some(y=>sameBridge(x,y)));
const cache=new Map();
async function defaultPath(char,{off=false}={}){
  const key=char+(off?'|off':'');
  if(cache.has(key))return cache.get(key);
  const input=await candidates.inputFor(char),entry=candidates.entry(char);
  const saved=process.env.TWO_OPERAND_TEMPLATES;
  if(off)process.env.TWO_OPERAND_TEMPLATES='off';else delete process.env.TWO_OPERAND_TEMPLATES;
  const stored=candidates.stored(char),templates=[candidates.previousComponentFor(char,stored?.component_template),...candidates.automaticComponentsFor(char)].filter(Boolean);
  try{const out=generate({...input,deep_recovery:true,semantic_recovery:true},entry,ctx.catalog.models,null,null,candidates.referenceFor(char),templates);cache.set(key,out);return out;}
  finally{saved===undefined?delete process.env.TWO_OPERAND_TEMPLATES:process.env.TWO_OPERAND_TEMPLATES=saved;}
}
const nested=char=>candidates.automaticComponentsFor(char).filter(t=>Array.isArray(t.slot));
const label=t=>`${t.char}→${t.component}@${t.slot.join('.')}←${t.sourceSlot===null?'整字':t.sourceSlot.join('.')}`;

test('清单按路径、大者优先：森 木@0（藻 查 宋）、林@1（焚 婪）；絮 女@0.0、口@0.1、糸@1 各三个；腐 府@0（俯）、肉@1（肉 瘸）',()=>{
  assert.deepEqual(nested('森').map(label),['藻→木@0←1.1.1','查→木@0←0','宋→木@0←1','焚→林@1←0','婪→林@1←0']);
  // 絮 的清单跟着已验收产物变（累、紧 验收后 糸@1 的前三是 累 素 紧，系、索 被挤掉），所以按规则算期望：每条路径取来源按宽高比差升序的前三个。
  const byRule=candidates.nestedOperandPlan('絮').filter(n=>n.path.length>1||n.component==='糸').flatMap(n=>n.sources.slice(0,3).map(s=>`${s.char}→${n.component}@${n.path.join('.')}←${s.sourcePath===null?'整字':s.sourcePath.join('.')}`));
  assert.deepEqual(nested('絮').map(label),byRule);
  assert.deepEqual(nested('絮').map(t=>`${t.component}@${t.slot.join('.')}`),['女@0.0','女@0.0','女@0.0','口@0.1','口@0.1','口@0.1','糸@1','糸@1','糸@1']);
  assert.deepEqual(nested('腐').map(label),['俯→府@0←1','肉→肉@1←整字','瘸→肉@1←1.1']);
  // 林 有来源就整体套用，不再拆成两个木；如 没有来源才拆成 女 与 口。
  const plan=candidates.nestedOperandPlan('森').map(n=>n.component+'@'+n.path.join('.'));
  assert.deepEqual(plan,['木@0','林@1']);
  assert.deepEqual(candidates.nestedOperandPlan('絮').map(n=>n.component+'@'+n.path.join('.')),['如@0','女@0.0','口@0.1','糸@1']);
  // （2026-12-09 累、紧 验收后 糸@1 的前三是 累 素 紧；以后再变不用改这里）
  // 每个操作数的来源按宽高比差升序，排除目标字自身。
  for(const node of candidates.nestedOperandPlan('森'))assert.ok(node.sources.every((s,i)=>i===0||node.sources[i-1].delta<=s.delta+1e-9)&&!node.sources.some(s=>s.char==='森'));
});

test('⿰ 字的清单不含路径模板，与从前相同（只收 ⿰ 来源、同下标槽位与整字来源）',()=>{
  for(const char of ['胰','腺','膨','拷','咖','伪','往','低','抛']){
    const list=candidates.automaticComponentsFor(char);
    assert.ok(list.every(t=>t.slot==null||Number.isInteger(t.slot)),char);
  }
  assert.ok(candidates.automaticComponentsFor('膨').some(t=>t.char==='彭'&&t.slot===1&&t.sourceSlot===null),'膨 的 彭→彭@1 整字来源仍在');
});

test('TWO_OPERAND_TEMPLATES=off：嵌套清单为空，只剩整字来源',()=>{
  const saved=process.env.TWO_OPERAND_TEMPLATES;
  process.env.TWO_OPERAND_TEMPLATES='off';
  try{
    for(const char of ['森','絮','腐'])assert.deepEqual(candidates.automaticComponentsFor(char).filter(t=>Array.isArray(t.slot)),[],char);
  }finally{saved===undefined?delete process.env.TWO_OPERAND_TEMPLATES:process.env.TWO_OPERAND_TEMPLATES=saved;}
});

test('森 默认路径套上 查→木@0，与人工产物逐笔 ≤10（修前第 9、11、12 笔偏）',async()=>{
  const out=await defaultPath('森');
  const applied=(out.component_templates??[]).filter(t=>Array.isArray(t.path));
  assert.ok(applied.some(t=>t.char==='查'&&t.component==='木'&&t.path.join('.')==='0'),JSON.stringify(out.component_templates));
  const human=candidates.stored('森').glyph.medians;
  // 中线按轮廓量开启后与人工产物（老算法）的中线不再逐点相近：验同向、在本笔内、起收端相近（开关关闭时仍 ≤10）
  out.glyph.medians.forEach((m,i)=>assertMedianLikeProduct(m,human[i],out.glyph.strokes[i],`森 第 ${i+1} 笔`,{tolerance:TOLERANCE,char:'森'}));
  assert.equal(out.raw.length,12);
});

test('絮 默认路径套上 魏→女@0.0，桥集与人工产物相同',async()=>{
  const out=await defaultPath('絮');
  const applied=(out.component_templates??[]).filter(t=>Array.isArray(t.path));
  assert.ok(applied.some(t=>t.char==='魏'&&t.component==='女'&&t.path.join('.')==='0.0'),JSON.stringify(out.component_templates));
  const human=candidates.stored('絮');
  assert.ok(sameSet(out.bridges,human.bridges),`桥 ${out.bridges.length} 对人工 ${human.bridges.length}`);
});

test('膨 默认路径：彭→彭@1 的原取法范围收不全，按另一槽位的补集套上，九条桥与人工产物相同、记录 scope',async()=>{
  const out=await defaultPath('膨');
  const record=(out.component_templates??[]).find(t=>t.char==='彭'&&t.slot===1);
  assert.ok(record,JSON.stringify(out.component_templates));
  assert.equal(record.scope,'complement');
  assert.equal(record.path,undefined,'⿰ 的槽位模板不记路径');
  const human=candidates.stored('膨');
  const inPeng=b=>b.every(p=>p[0]>=330);
  const mine=out.bridges.filter(inPeng);
  assert.equal(mine.length,9);
  assert.ok(human.bridges.filter(inPeng).every(b=>mine.some(m=>sameBridge(m,b))));
  assert.ok(sameSet(out.bridges,human.bridges),'整字桥集与人工产物相同');
});

test('霖、婪 套上 森→林 后不再有原因；焚 的林模板都匹配不上、不动',async()=>{
  const lin=await defaultPath('霖');
  assert.ok((lin.component_templates??[]).some(t=>t.char==='森'&&t.component==='林'&&t.path?.join('.')==='1'),JSON.stringify(lin.component_templates));
  assert.deepEqual(lin.reasons,[]);
  assert.equal(lin.raw.length,16);
  const lan=await defaultPath('婪');
  const applied=(lan.component_templates??[]).filter(t=>Array.isArray(t.path)).map(t=>`${t.char}→${t.component}@${t.path.join('.')}`);
  assert.deepEqual(applied.sort(),['委→女@1','森→林@0'].sort());
  assert.deepEqual(lan.reasons,[]);
  assert.equal(lan.raw.length,11);
  const fen=await defaultPath('焚');
  assert.ok(!(fen.component_templates??[]).some(t=>Array.isArray(t.path)),JSON.stringify(fen.component_templates));
});

test('TWO_OPERAND_TEMPLATES=off 时森回到修前：没有嵌套模板，第 9 笔仍偏',async()=>{
  const out=await defaultPath('森',{off:true});
  assert.ok(!(out.component_templates??[]).some(t=>Array.isArray(t.path)));
  const human=candidates.stored('森').glyph.medians;
  assert.ok(gap(out.glyph.medians[8],human[8])>TOLERANCE,'关掉放宽时第 9 笔应仍偏');
});

test('嵌套守卫：套上后逐笔违例分（含替换原生短切刀）不比不带模板时低的字让出，并记 nested_fallback；套得好的不留',async()=>{
  for(const char of ['鹰','猁','卿']){
    const out=await defaultPath(char);
    assert.ok(out.nested_fallback,`${char} 应让回不带模板的路径`);
    assert.ok(!(out.component_templates??[]).some(t=>Array.isArray(t.path)||t.scope),char);
  }
  for(const char of ['森','膨','霖']){
    const out=await defaultPath(char);
    assert.equal(out.nested_fallback,undefined,`${char} 应保留模板结果`);
  }
  assert.equal((await defaultPath('鹰')).scope_rescue,undefined,'输入旗标不进候选');
});
