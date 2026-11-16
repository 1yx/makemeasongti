// Run with Playwright browser_run_code_unsafe; all writes are intercepted.
async (page) => {
 const tab=await page.context().newPage();let saves=0,generations=0,checks=0,downloads=0,updated=null;
 const check=(ok,message)=>{if(!ok)throw Error(message);};
 tab.on('download',()=>downloads++);
 try{
  await tab.goto('http://localhost:4405/?char='+encodeURIComponent('一'));
  await tab.waitForFunction(()=>document.getElementById('title').textContent.startsWith('一')&&!document.getElementById('batch').disabled);
  await tab.locator('#repair-panel').scrollIntoViewIfNeeded();
  const frame=tab.frameLocator('#repair-frame');await frame.locator('#status').filter({hasText:'一'}).waitFor();
  const state=await frame.locator('body').evaluate(()=>window.bridgeEditor.state);
  const original=await tab.evaluate(async()=>await(await fetch('/api/character?char='+encodeURIComponent('一'))).json());
  check((await tab.locator('#metrics').textContent()).includes('实际生成 1 / 预期 1 笔'),'Display actual and expected stroke counts');
  await tab.route('**/api/edit',async route=>{saves++;const body=route.request().postDataJSON();check(body.id===state.id,'Save current bridge draft');await route.fulfill({json:{...state,...body}});});
  await tab.route('**/api/generate',async route=>{generations++;updated=structuredClone(original.candidate);updated.revision='save-sync-check';updated.glyph.strokes[0]+=' ';updated.reference={source:'makemeahanzi-medians',attempts:19};await route.fulfill({json:updated});});
  await tab.route('**/api/check',async route=>{checks++;await route.fulfill({json:updated});});
  await tab.route('**/api/character?**',async route=>{await route.fulfill({json:{...original,candidate:updated||original.candidate}});});
  await tab.evaluate(()=>window.postMessage({type:'bridge-saved',char:'一'},location.origin));
  await frame.getByRole('button',{name:'保存',exact:true}).click();
  await tab.waitForFunction(()=>document.getElementById('message').textContent.includes('修桥已保存，上方候选与检查结果已同步'));
  await frame.locator('#status').filter({hasText:'上方候选与检查结果已同步'}).waitFor();
  check(saves===1&&generations===1&&checks===1,'Save triggers one regeneration and geometry check; ignore untrusted messages');
  const displayed=await tab.locator('#drawing path').last().getAttribute('d');check(displayed===updated.glyph.strokes[0],'Upper drawing must use refreshed candidate');
  check(downloads===0,'Save must not download a file');
  check((await tab.locator('#metrics').textContent()).includes('已搜索 19 个补桥／删桥方案'),'Display the recorded median recovery attempts');
  await frame.locator('body').evaluate(()=>{window.__beforeGenerate=true;});
  await tab.locator('#generate').click();
  await tab.waitForFunction(()=>!document.getElementById('generate').disabled&&document.getElementById('repair-frame').dataset.readyChar==='一');
  check(await frame.locator('body').evaluate(()=>!window.__beforeGenerate),'Explicit regeneration must reload the lower repair candidate');
  await frame.getByRole('button',{name:'取消当前自动切分',exact:true}).click();
  const editor=tab.frames().find(f=>f.url().includes('4402'));
  await editor.waitForFunction(()=>window.bridgeEditor.state.auto_recovery===false);
  check(await editor.evaluate(()=>window.bridgeEditor.state.bridges.length===0&&window.bridgeEditor.state.preserve_bridges.length===0),'Cancel removes all cuts and preserves manual control');
  await frame.getByRole('button',{name:'撤销',exact:true}).click();
  await editor.waitForFunction(()=>window.bridgeEditor.state.auto_recovery===true);
  return 'PASS: saved draft, trusted iframe sync, regenerated and rechecked upper candidate, acknowledgement, and no download; no production mutations';
 }finally{await tab.close();}
}
