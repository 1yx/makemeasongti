// 小字表演练：漏索引行（隔离目录无索引）、重复码点、扩展区字；分片中断后续跑与连续运行得到同一去重字集和状态；
// 人工先验收的字在驱动中沿用，不被覆盖。使用隔离 DATA_DIR 与独立端口，真实数据不写入。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn,spawnSync} from 'node:child_process';
import {test} from 'node:test';

const root=new URL('../../',import.meta.url).pathname;
const freePort=async()=>{const probe=net.createServer();await new Promise((ok,no)=>{probe.once('error',no);probe.listen(0,'127.0.0.1',ok);});const port=probe.address().port;await new Promise(ok=>probe.close(ok));return port;};
const api=(port)=>async(route,body)=>{const r=await fetch(`http://127.0.0.1:${port}${route}`,body?{method:'POST',headers:{Connection:'close','Content-Type':'application/json',Origin:`http://127.0.0.1:${port}`},body:JSON.stringify(body)}:{headers:{Connection:'close'}});return {status:r.status,value:await r.json()};};
// 分片：重复的 一、三，扩展区 𬣙（U+2C8D9），加 十 作对照。
const SHARD=['一','三','一','三','𬣙','十'];
const UNIQUE=['一','三','𬣙','十'];

await test('小字表：漏索引行、重复码点、扩展区字，中断续跑与连续运行一致，人工先验收沿用',async()=>{
 const runLog=path.join(root,'data/run-log.jsonl'),logBefore=fs.existsSync(runLog)?fs.readFileSync(runLog):Buffer.alloc(0);
 const dirs=[],spawned=[],shards=[];
 const drive=(dir,port,limit)=>{
  // drive.mjs 以仓库根解析 --file 路径，分片放在 data/tmp 下用相对路径。
  const relative=`data/tmp/shard-${path.basename(dir)}.txt`,shard=path.join(root,relative);
  fs.writeFileSync(shard,SHARD.join('\n')+'\n');shards.push(shard);
  const args=['scripts/production/drive.mjs','--port',String(port),'--retry','--file',relative];if(limit)args.push('--limit',String(limit));
  const r=spawnSync(process.execPath,args,{cwd:root,encoding:'utf8',env:{...process.env,DATA_DIR:dir,PORT:String(port)},maxBuffer:1<<26});
  if(r.status!==0)throw Error(r.stderr||r.stdout);
  return r.stdout.split('\n').filter(l=>/^\[\d+\/\d+\]/.test(l)).map(l=>l.split(' ')[1]);
 };
 const startServer=async(dir,port)=>{
  const server=spawn(process.execPath,['app/server/index.mjs'],{cwd:root,env:{...process.env,DATA_DIR:dir,PORT:String(port)},stdio:['ignore','pipe','pipe']});
  spawned.push(server);
  await new Promise((ok,no)=>{server.once('error',no);server.stdout.once('data',ok);});
 };
 const snapshot=async(port)=>{
  const rows=(await api(port)(`/api/catalog?chars=${UNIQUE.join('')}`)).value.rows;
  return Object.fromEntries(rows.map(r=>[r.char,{status:r.status,review:r.review,accepted:r.accepted,confirmed:r.confirmed}]));
 };
 try{
  // A：人工先把 一 验收（几何用仓库实测指标），再中断驱动、续跑。
  const portA=await freePort(),dirA=fs.mkdtempSync(path.join(os.tmpdir(),'songti-shard-a-'));dirs.push(dirA);
  const A=api(portA);
  // 驱动在端口未监听时自行启动并在结束时关闭服务；这里先启动以便人工验收和事后回读，驱动复用该端口。
  await startServer(dirA,portA);
  const gen=await A('/api/generate',{char:'一'});
  assert.equal(gen.status,200,JSON.stringify(gen.value).slice(0,200));
  // 存档候选的逐笔 median_points 是老中线的点数；/api/check 按候选核对点数，中线按轮廓量（OpenSpec recompute-medians-from-outline）后点数不同，按新生成的候选更新
  const metrics={...JSON.parse(fs.readFileSync(path.join(root,'data/auto/4e00.json'),'utf8')).geometry,strokes:JSON.parse(fs.readFileSync(path.join(root,'data/auto/4e00.json'),'utf8')).geometry.strokes.map((s,i)=>({...s,median_points:gen.value.glyph.medians[i].length}))};
  assert.equal((await A('/api/check',{char:'一',revision:gen.value.revision,metrics:{...metrics,median_uncovered_px:metrics.median_uncovered_px??500}})).status,200);
  const human=await A('/api/review',{char:'一',revision:gen.value.revision,decision:'reviewed_pass',confirmed:true});
  assert.equal(human.status,200,'人工先验收');
  // 中断：只跑前 2 个条目（一、三），再续跑整片。
  const first=drive(dirA,portA,2);
  assert.deepEqual(first,['一','三']);
  const resumed=drive(dirA,portA,0);
  assert.equal(resumed.length,SHARD.length,'续跑处理整片');
  assert.deepEqual([...new Set(resumed)].sort(),[...UNIQUE].sort(),'去重后的字集与片内唯一字一致');
  const stateA=await snapshot(portA);
  // B：连续运行同一片。
  const portB=await freePort(),dirB=fs.mkdtempSync(path.join(os.tmpdir(),'songti-shard-b-'));dirs.push(dirB);
  await startServer(dirB,portB);
  drive(dirB,portB,0);
  const stateB=await snapshot(portB);
  // 同一去重字集：两边索引行齐全（含扩展区 𬣙），状态一致；A 的 一 保持人工验收。
  assert.deepEqual(Object.keys(stateA).sort(),[...UNIQUE].sort());
  assert.deepEqual(Object.keys(stateB).sort(),[...UNIQUE].sort());
  for(const char of UNIQUE){
   // 机器已自动落盘的字，人工点击验收按设计记为「自动验收＋人工确认」（confirmed=true）。
   if(char==='一'){assert.equal(stateA[char].confirmed,true,'人工先验收保留确认');assert.equal(stateA[char].accepted,true);assert.equal(stateB[char].confirmed,false,'B 未人工确认');continue;}
   assert.equal(stateA[char].status,stateB[char].status,char+' 状态一致');
   assert.equal(stateA[char].review,stateB[char].review,char+' 验收一致');
  }
  assert.notEqual(stateA['𬣙'].status,'not_generated','扩展区字已生成');
  assert.ok(fs.existsSync(path.join(dirA,'auto','2c8d9.json')),'扩展区字候选按码点落盘');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dirA,'reviews','4e00.json'),'utf8')).confirmed,true,'人工确认不被驱动覆盖');
 }finally{
  for(const dir of dirs)fs.rmSync(dir,{recursive:true,force:true});
  for(const f of shards)fs.rmSync(f,{force:true});
  for(const p of spawned){p.kill();await new Promise(ok=>p.once('exit',ok));}
  if(fs.existsSync(runLog))fs.writeFileSync(runLog,logBefore);
 }
});
