// 修桥页「恢复自动桥」与生产默认切口一致（隔离服务）：琟 的自动桥集等于无草稿生成候选的桥集，含 2–4、不含 1–4，
// 恢复后区域数与候选相同；重载有人工草稿的控制字 亿，保存桥与验收产物哈希不变，再次保存后草稿记录带自动桥集。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {test} from 'node:test';

const root=new URL('../../',import.meta.url).pathname;
const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/ren-shoulder-741f.json',import.meta.url),'utf8'));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const freePort=async()=>{const probe=net.createServer();await new Promise((ok,no)=>{probe.once('error',no);probe.listen(0,'127.0.0.1',ok);});const port=probe.address().port;await new Promise(ok=>probe.close(ok));return port;};
const key=b=>b.map(p=>JSON.stringify(p)).sort().join('|');
const LOW=fixture.shoulder_points.low.point,UPPER=fixture.shoulder_points.upper.point,TOP=fixture.shoulder_points.top.point;
const has=(bridges,a,b)=>bridges.some(x=>key(x)===key([a,b]));

await test('修桥页：恢复自动桥等于生产默认切口；有人工草稿的控制字重载后桥与验收哈希不变',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'songti-shoulder-editor-')),port=await freePort(),base='http://127.0.0.1:'+port;
 const realHashes=Object.fromEntries(['data/reviews/4ebf.json','data/reviewed/亿.json','data/bridges/wenjin-4ebf.json'].map(f=>[f,sha(fs.readFileSync(path.join(root,f)))]));
 // 控制字 亿：复制人工草稿、验收记录与产物到隔离目录。
 for(const d of ['reviews','reviewed','bridges','auto'])fs.mkdirSync(path.join(dir,d),{recursive:true});
 for(const [src,dst] of [['data/reviews/4ebf.json','reviews/4ebf.json'],['data/reviewed/亿.json','reviewed/亿.json'],['data/bridges/wenjin-4ebf.json','bridges/wenjin-4ebf.json'],['data/auto/4ebf.json','auto/4ebf.json']])
  if(fs.existsSync(path.join(root,src)))fs.copyFileSync(path.join(root,src),path.join(dir,dst));
 const child=spawn(process.execPath,['app/server/index.mjs'],{cwd:root,env:{...process.env,PORT:String(port),DATA_DIR:dir},stdio:['ignore','pipe','pipe']});
 const api=async(route,body)=>{const r=await fetch(base+route,body?{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify(body)}:{});const value=await r.json();if(!r.ok||value?.ok===false)throw Error(value?.error||('HTTP '+r.status));return value;};
 try{
  await new Promise((ok,no)=>{child.once('error',no);child.stdout.once('data',ok);});
  const generated=await api('/api/generate',{char:'琟'});
  assert.equal(generated.glyph.strokes.length,12);
  assert.ok(has(generated.bridges,LOW,TOP)&&!has(generated.bridges,LOW,UPPER),'无草稿生成选中 2–4');
  const state=await api('/api/state?id=production-741f');
  assert.equal(state.raw.length,12,'编辑器初始区域数等于候选笔数');
  assert.deepEqual(state.automatic_bridges.map(key).sort(),generated.bridges.map(key).sort(),'自动桥集等于生产默认切分的桥集');
  assert.ok(has(state.automatic_bridges,LOW,TOP)&&!has(state.automatic_bridges,LOW,UPPER),'自动桥含 2–4、不含 1–4');
  const restored=await api('/api/edit',{id:'production-741f',action:'restore_auto',bridges:state.automatic_bridges,auto_recovery:true});
  assert.equal(restored.raw.length,12,'恢复自动桥后区域数不变');
  assert.deepEqual(restored.bridges.map(key).sort(),generated.bridges.map(key).sort());
  // 控制字 亿：草稿的 1 条桥与验收产物在重载后不变；再次保存后草稿记录持久化自动桥集。
  const draftBefore=JSON.parse(fs.readFileSync(path.join(dir,'bridges/wenjin-4ebf.json'),'utf8'));
  const yi=await api('/api/state?id=production-4ebf');
  assert.equal(yi.bridges.length,draftBefore.bridges.length);
  assert.deepEqual(yi.bridges.map(key).sort(),draftBefore.bridges.map(key).sort());
  assert.equal(sha(fs.readFileSync(path.join(dir,'reviewed/亿.json'))),realHashes['data/reviewed/亿.json'],'验收产物未改动');
  await api('/api/edit',{id:'production-4ebf',action:'save',bridges:yi.bridges,preserve_bridges:yi.preserve_bridges,cap_precision:yi.cap_precision,cut_style:yi.cut_style,auto_recovery:yi.auto_recovery,order:yi.order,reversed:yi.reversed});
  const draftAfter=JSON.parse(fs.readFileSync(path.join(dir,'bridges/wenjin-4ebf.json'),'utf8'));
  assert.deepEqual(draftAfter.bridges.map(key).sort(),draftBefore.bridges.map(key).sort(),'保存桥不变');
  assert.ok(Array.isArray(draftAfter.automatic_bridges)&&draftAfter.automatic_bridges.length,'草稿记录带自动桥集');
  assert.equal(sha(fs.readFileSync(path.join(dir,'reviewed/亿.json'))),realHashes['data/reviewed/亿.json'],'验收产物仍未改动');
 }finally{
  child.kill();await new Promise(ok=>child.once('exit',ok));
  fs.rmSync(dir,{recursive:true,force:true});
 }
 for(const [f,h] of Object.entries(realHashes))assert.equal(sha(fs.readFileSync(path.join(root,f))),h,'真实数据 '+f+' 未改动');
});
