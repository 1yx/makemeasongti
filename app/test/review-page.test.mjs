// 审查页端到端（隔离数据目录）：直达指定字、快速切字、回到有手修草稿的字、保存修桥后播放并刷新。
// 断言三个面板显示同字、桥数与当前候选版本一致、笔顺方向可回读、队列状态一致；真实人工数据前后哈希不变。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {chromium} from 'playwright';
// 与 app/web/src/shared.ts 的 labels 保持一致（只取本测试用到的项）。
const labels={stale:'需要重新生成',awaiting_geometry:'待检查',machine_pass:'自动检查通过',needs_review:'需要修复',pending:'待人工审查',reviewed_pass:'人工验收通过',automatic_pass:'自动验收通过',skipped:'已跳过'};

const root=new URL('../../',import.meta.url).pathname;
const freePort=async()=>{const probe=net.createServer();await new Promise((ok,no)=>{probe.once('error',no);probe.listen(0,'127.0.0.1',ok);});const port=probe.address().port;await new Promise(ok=>probe.close(ok));return port;};
const hashDir=dir=>{const base=path.join(root,dir),out={};if(!fs.existsSync(base))return out;for(const file of fs.readdirSync(base).sort()){const p=path.join(base,file);if(fs.statSync(p).isFile()&&file!=='auto-status.json')out[file]=createHash('sha256').update(fs.readFileSync(p)).digest('hex');}return out;};

await test('审查页：直达、快速切字、手修草稿、保存后播放与刷新，三面板同字同版本',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'songti-review-page-')),port=await freePort(),base='http://127.0.0.1:'+port;
 const before=Object.fromEntries(['data/reviews','data/reviewed','data/bridges'].map(d=>[d,hashDir(d)]));
 const child=spawn(process.execPath,['app/server/index.mjs'],{cwd:root,env:{...process.env,PORT:String(port),DATA_DIR:dir},stdio:['ignore','pipe','pipe']});
 const call=async(route,body)=>{const r=await fetch(base+route,body?{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify(body)}:{});return {status:r.status,value:await r.json()};};
 let browser;
 try{
  await new Promise((ok,no)=>{child.once('error',no);child.stdout.once('data',ok);});
  // 预生成两个对照字，并为 入 建一份人工草稿（与 production-api 测试相同的桥）。
  for(const char of '奶亿入')assert.equal((await call('/api/generate',{char})).status,200);
  const ruId='production-'+'入'.codePointAt(0).toString(16);
  assert.equal((await call('/api/edit',{id:ruId,bridges:[[[520.192,521.216],[485.376,688.128]]],auto_recovery:false})).status,200);
  const draft=await call('/api/state?id='+ruId);
  assert.equal(draft.value.bridges.length,1);
  browser=await chromium.launch();
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(`${base}/?char=奶&charList=奶亿入`);
  const h2=()=>page.locator('#player-panel h2').textContent();
  const editor=()=>page.locator('#bridge-panel h3').textContent();
  const status=()=>page.locator('.bridge-status').textContent();
  const apiChar=async char=>(await call('/api/character?char='+encodeURIComponent(char))).value;
  const settle=async char=>{
   const data=await apiChar(char),current=data.candidate;
   const describe=()=>'settle('+char+') 超时：status='+page.locator('.bridge-status').textContent()+' | h2='+h2()+' | li='+page.locator('#order-panel li').count()+' | strokes='+current.glyph.strokes.length+' | review='+page.locator('#review-panel p').first().textContent();
   try{
    await page.waitForFunction(c=>document.querySelector('#player-panel h2')?.textContent.startsWith(c)&&document.querySelector('#bridge-panel h3')?.textContent==='切分桥 · '+c,char,{timeout:120_000});
    await page.waitForFunction(([c,n])=>document.querySelector('.bridge-status')?.textContent.startsWith(c+'：提取')&&document.querySelector('#strokes-panel [data-stroke]')&&document.querySelectorAll('#order-panel li').length===n,[char,current.glyph.strokes.length],{timeout:60_000});
   }catch(error){
    const [status,hTwo,li,review]=await Promise.all([describe()&&page.locator('.bridge-status').textContent(),h2(),page.locator('#order-panel li').count(),page.locator('#review-panel p').first().textContent()]);
    throw Error('settle('+char+') 超时：status='+status+' | h2='+hTwo+' | li='+li+' | strokes='+current.glyph.strokes.length+' | review='+review+' | '+error.message);
   }
   return {current,summary:data};
  };  // 直达：三个面板都是 奶，桥图可编辑，区域与顺序面板笔数等于当前候选。
  const first=await settle('奶');
  assert.ok(first.current.glyph.strokes.length>=2);
  assert.match(await status(),/^奶：提取 \d+ 笔 \/ 规范 \d+ 笔 · \d+ 条桥/);
  // 切字：先把焦点放到标题上（输入框内不触发快捷键），k 到 亿、j 回 奶，再连续 k、j，最终状态必须是同一个字。
  // 页面自身的生成／检查任务运行时快捷键不触发（设计如此），先等它空闲再把焦点放到标题上。
  const idle=()=>page.waitForFunction(()=>{const b=[...document.querySelectorAll('#review-panel button')].find(x=>x.textContent==='需要修复');return b&&!b.disabled;},null,{timeout:120_000});
  const focusTitle=async()=>{await idle();await page.locator('#player-panel h2').click();};
  await focusTitle();await page.keyboard.press('k');
  const yi=await settle('亿');
  assert.equal((await editor()),'切分桥 · 亿');
  assert.equal(yi.current.char,'亿');
  await focusTitle();await page.keyboard.press('j');
  const back=await settle('奶');
  assert.equal((await editor()),'切分桥 · 奶');
  assert.equal(back.current.revision,first.current.revision);
  // 连续快速按键：切字与生成同属一个任务队列，切换进行中的按键按设计忽略，页面停在首个目标字且三面板一致，不会回写到旧字。
  await focusTitle();await page.keyboard.press('k');await page.keyboard.press('j');
  const rapid=await settle('亿');
  assert.equal(await editor(),'切分桥 · 亿');
  assert.equal(rapid.current.char,'亿');
  await focusTitle();await page.keyboard.press('j');
  await settle('奶');
  await focusTitle();await page.keyboard.press('k');
  await settle('亿');
  // 回到有手修草稿的字：桥数与草稿一致，每笔都有方向按钮。
  await page.keyboard.press('k');
  const ru=await settle('入');
  assert.equal((await editor()),'切分桥 · 入');
  assert.match(await status(),/^入：提取 2 笔 \/ 规范 2 笔 · 1 条桥/);
  assert.equal(ru.current.bridges.length,1,'候选沿用草稿的 1 条桥');
  const directions=await page.locator('#order-panel li button').allTextContents();
  assert.ok(directions.filter(t=>t==='反转方向'||t==='方向：已反转').length>=2,'每笔都有方向控制');
  // 保存修桥：上方候选重新生成并回到同一字，桥数与最新候选一致。
  await page.getByRole('button',{name:'保存修桥'}).click();
  await page.waitForFunction(()=>{const t=document.querySelector('.bridge-status')?.textContent||'';return t.startsWith('入：提取')&&!t.includes('已保存');},{timeout:120_000});
  await page.waitForFunction(text=>!document.querySelector('#review-panel p')?.textContent.includes(text),labels.stale,{timeout:120_000});
  const saved=await settle('入');
  assert.equal(saved.current.bridges.length,1);
  assert.ok(!saved.current.reasons.includes('candidate_outdated'));
  assert.ok((await page.locator('#review-panel p').first().textContent()).includes(labels[saved.summary.review]),'审查状态与接口一致');
  // 播放一轮后刷新，仍回到同一字、同一版本、同一桥数。
  await page.locator('body').click({position:{x:5,y:5}});
  await page.keyboard.press(' ');
  await page.waitForTimeout(3500);
  await page.reload();
  const reloaded=await settle('入');
  assert.equal(reloaded.current.revision,saved.current.revision);
  assert.equal(reloaded.current.bridges.length,1);
  // 队列状态与页面一致。
  const rows=(await call('/api/catalog?chars=奶亿入')).value.rows;
  assert.deepEqual(rows.map(r=>r.char),['奶','亿','入']);
  const ruRow=rows.find(r=>r.char==='入');
  assert.notEqual(ruRow.status,'stale');
  assert.ok((await page.locator('#review-panel p').first().textContent()).includes(labels[ruRow.status])||(await page.locator('#review-panel p').first().textContent()).includes(labels[ruRow.review]));
  assert.deepEqual(errors,[],'页面无脚本错误');
 }finally{
  await browser?.close();
  child.kill();
  await new Promise(ok=>child.once('exit',ok));
  fs.rmSync(dir,{recursive:true,force:true});
 }
 for(const [dirName,hashes] of Object.entries(before))assert.deepEqual(hashDir(dirName),hashes,dirName+' 的真实数据未被改动');
});
