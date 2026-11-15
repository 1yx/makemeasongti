// Run with Playwright browser_run_code_unsafe; mutation requests are intercepted.
async (page) => {
 const tab=await page.context().newPage(),generated=[],reviews=[],cache={};let skipOne=false;
 const check=(ok,message)=>{if(!ok)throw Error(message);};
 try{
  await tab.route('**/api/catalog?**',async route=>{const response=await route.fetch(),data=await response.json();data.rows=data.rows.filter(r=>['一','二'].includes(r.char)&&!generated.includes(r.char));data.rows.forEach(r=>r.accepted=skipOne&&r.char==='一');data.total=data.rows.length;await route.fulfill({json:data});});
  await tab.route('**/api/generate',async route=>{const {char}=route.request().postDataJSON();generated.push(char);const response=await tab.request.get('http://localhost:4405/api/character?char='+encodeURIComponent(char));cache[char]=(await response.json()).candidate;await route.fulfill({json:cache[char]});});
  await tab.route('**/api/check',async route=>{const {char}=route.request().postDataJSON();await route.fulfill({json:cache[char]});});
  await tab.route('**/api/review',async route=>{const body=route.request().postDataJSON();reviews.push(body);await route.fulfill({json:{decision:body.decision}});});
  await tab.goto('http://localhost:4405/?char='+encodeURIComponent('一'));
  await tab.waitForFunction(()=>document.getElementById('title').textContent.startsWith('一')&&!document.getElementById('batch').disabled);
  await tab.keyboard.press('k');await tab.waitForFunction(()=>document.getElementById('title').textContent.startsWith('二')&&!document.getElementById('batch').disabled);
  await tab.keyboard.press('j');await tab.waitForFunction(()=>document.getElementById('title').textContent.startsWith('一')&&!document.getElementById('batch').disabled);
  await tab.locator('#q').focus();await tab.keyboard.press('k');check((await tab.locator('#title').innerText()).startsWith('一'),'Typing must not navigate');
  await tab.locator('#q').fill('');await tab.locator('#q').evaluate(e=>e.blur());await tab.keyboard.press('y');check(reviews.length===0,'Approval requires playback');
  await tab.getByRole('button',{name:'播放完整笔顺',exact:true}).click();await tab.waitForFunction(()=>!document.getElementById('confirmed').disabled);
  await tab.keyboard.press('y');await tab.waitForFunction(()=>!document.getElementById('batch').disabled);check(reviews.length===1&&reviews[0].decision==='reviewed_pass'&&reviews[0].confirmed,'y confirms after playback');
  await tab.keyboard.press('n');await tab.waitForFunction(()=>!document.getElementById('batch').disabled);check(reviews[1]?.decision==='needs_review'&&reviews[1].reason==='人工审查需修复','n records repair status: '+JSON.stringify(reviews));
  await tab.getByRole('button',{name:'自动生成当前页',exact:true}).click();await tab.waitForFunction(()=>!document.getElementById('batch').disabled);
  check(JSON.stringify(generated)===JSON.stringify(['一','二']),'Generate a frozen page snapshot even when the filtered list changes');
  generated.length=0;skipOne=true;await tab.locator('#search button').click();await tab.waitForFunction(()=>!document.querySelector('#batch').disabled);
  await tab.locator('#page-batch').click();await tab.waitForFunction(()=>!document.querySelector('#batch').disabled);check(JSON.stringify(generated)===JSON.stringify(['二']),'Current-page generation skips accepted characters');
  return 'PASS: j/k navigation, typing guard, y playback confirmation, n repair, frozen current-page batch; no production mutations';
 }finally{await tab.close();}
}
