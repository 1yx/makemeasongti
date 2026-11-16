// Run with Playwright browser_run_code_unsafe; all writes are intercepted.
async (page) => {
 const tab=await page.context().newPage();let reviews=[],saves=0,generations=0,blocked=false;
 const check=(ok,message)=>{if(!ok)throw Error(message);};
 try{
  const original=await(await tab.request.get('http://localhost:4405/api/character?char='+encodeURIComponent('丁'))).json();
  await tab.route('**/api/character?**',async route=>{const data=structuredClone(original);data.candidate.status='needs_review';data.candidate.reasons=blocked?['uncertain_stroke_correspondence','composite_difference']:['uncertain_stroke_correspondence'];await route.fulfill({json:data});});
  await tab.route('**/api/review',async route=>{reviews.push(route.request().postDataJSON());await route.fulfill({json:{decision:'reviewed_pass'}});});
  await tab.route('**/api/edit',async route=>{saves++;await route.fulfill({status:400,json:{error:'Unexpected repair save'}});});
  await tab.route('**/api/generate',async route=>{generations++;await route.fulfill({status:400,json:{error:'Unexpected generation'}});});
  await tab.goto('http://localhost:4405/?char='+encodeURIComponent('丁'));
  await tab.waitForFunction(()=>document.querySelector('#message').textContent==='已加载 丁');
  await tab.keyboard.press('Enter');check(reviews.length===0,'Do not accept before playback');
  await tab.locator('#reason').focus();await tab.keyboard.press('Space');await tab.keyboard.press('Enter');check(reviews.length===0,'Typing must not play or accept');await tab.locator('#reason').evaluate(e=>e.blur());
  await tab.keyboard.press('Space');await tab.waitForFunction(()=>document.querySelector('#drawing mask'));check(!await tab.locator('#confirmed').isChecked(),'Do not confirm before playback finishes');await tab.waitForFunction(()=>!document.querySelector('#confirmed').disabled);
  check(await tab.locator('#confirmed').isChecked(),'Full playback automatically checks confirmation');check(reviews.length===0,'Playback must not submit approval');check(await tab.locator('#approve').isEnabled(),'Full playback enables an eligible approval');
  await tab.keyboard.press('Enter');await tab.waitForFunction(()=>document.querySelector('#message').textContent==='人工验收通过');
  check(reviews.length===1&&reviews[0].decision==='reviewed_pass'&&reviews[0].confirmed,'Upper Enter accepts the fully played candidate');
  await tab.locator('#repair-panel').scrollIntoViewIfNeeded();
  const frame=tab.frameLocator('#repair-frame');await frame.locator('#status').filter({hasText:'丁'}).waitFor();
  await frame.locator('#status').click();await tab.keyboard.press('Space');await tab.keyboard.press('Enter');
  check(await frame.locator('#strokes mask').count()===0,'Repair pane has no global Space playback binding');
  check(saves===0&&generations===0&&reviews.length===1,'Repair keys must not save, regenerate, or accept');
  blocked=true;await tab.reload();await tab.waitForFunction(()=>document.querySelector('#message').textContent==='已加载 丁');
  await tab.keyboard.press('Space');await tab.waitForFunction(()=>!document.querySelector('#confirmed').disabled);await tab.keyboard.press('Enter');
  check(reviews.length===1,'Geometry failures must block Enter approval');
  check(await tab.locator('#approve').isDisabled(),'Geometry failures disable the approval button');
  check((await tab.locator('#approval-hint').textContent()).includes('合成差异'),'Explain the disabled approval button');
  return 'PASS: upper Space playback, Enter approval, typing guard, geometry gate and reason, no repair shortcuts; no production writes';
 }finally{await tab.close();}
}
