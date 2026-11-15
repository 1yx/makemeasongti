// Run with Playwright browser_run_code_unsafe after generating 乃; all writes are blocked.
async (page) => {
 const tab=await page.context().newPage();let writes=0;
 try{
  await tab.route('**/api/**',route=>{if(route.request().method()==='POST'){writes++;return route.fulfill({status:400,json:{error:'Writes blocked in this check'}});}return route.continue();});
  await tab.goto('http://localhost:4405/?char='+encodeURIComponent('乃'));
  await tab.waitForFunction(()=>document.querySelector('#message').textContent==='已加载 乃');
  const before=await tab.evaluate(async()=>{const c=(await(await fetch('/api/character?char='+encodeURIComponent('乃'))).json()).candidate;return c.revision;});
  await tab.locator('#auto-repair').click();
  await tab.waitForFunction(()=>document.querySelector('#message').textContent.startsWith('算法未改动：'));
  const message=await tab.locator('#message').textContent();
  if(!message.includes('可完整播放后验收'))throw Error('Explain that the residual is within tolerance');
  const after=await tab.evaluate(async()=>{const c=(await(await fetch('/api/character?char='+encodeURIComponent('乃'))).json()).candidate;return c.revision;});
  if(writes!==0||before!==after)throw Error('No-op repair must preserve the candidate and avoid writes');
  return {passed:true,message,writes};
 }finally{await tab.close();}
}
