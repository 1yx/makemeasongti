// Run with Playwright browser_run_code_unsafe; reads saved 卜, blocks all writes.
async (page) => {
 const tab=await page.context().newPage(),check=(ok,message)=>{if(!ok)throw Error(message);};
 try{
  await tab.route('**/api/**',route=>route.request().method()==='POST'?route.fulfill({status:400,json:{error:'Writes disabled in this check'}}):route.continue());
  await tab.goto('http://localhost:4405/?char='+encodeURIComponent('卜'));
  await tab.waitForFunction(()=>document.querySelector('#message').textContent==='已加载 卜');
  check(await tab.locator('#drawing [data-difference]').count()===1,'Difference layer is visible by default');
  await tab.locator('#show-difference').check();
  const enlarged=await tab.locator('#drawing [data-difference]').getAttribute('href');
  await tab.locator('#enlarge-difference').uncheck();
  const result=await tab.evaluate(async()=>{
   const c=(await(await fetch('/api/character?char='+encodeURIComponent('卜'))).json()).candidate;
   const layer=document.querySelector('#drawing [data-difference]'),img=new Image();img.src=layer.getAttribute('href');await img.decode();
   const canvas=document.createElement('canvas');canvas.width=canvas.height=1024;const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);const rgba=ctx.getImageData(0,0,1024,1024).data;
   let missing=0,overflow=0;for(let i=0;i<rgba.length;i+=4){if(rgba[i+3]===0)continue;if(rgba[i]===255&&rgba[i+1]===0&&rgba[i+2]===128)missing++;else if(rgba[i]===0&&rgba[i+1]===170&&rgba[i+2]===255)overflow++;else throw Error('Unexpected difference color');}
   return {missing,overflow,expected:c.geometry,exact:img.src};
  });
  check(result.missing===result.expected.missing_px&&result.overflow===result.expected.overflow_px,'Visible exact pixels must equal measured missing and overflow');
  check(enlarged!==result.exact||result.missing+result.overflow===0,'Enlargement changes only nonempty display layers');
  await tab.locator('#play').click();await tab.waitForFunction(()=>document.querySelector('#drawing mask'));
  check(await tab.locator('#drawing [data-difference]').count()===0,'Hide the final composite difference during playback');
  await tab.waitForFunction(()=>!document.querySelector('#confirmed').disabled);
  check(await tab.locator('#drawing [data-difference]').count()===1,'Restore the layer after full playback');
  await tab.locator('#show-difference').uncheck();check(await tab.locator('#drawing [data-difference]').count()===0,'Toggle off removes the layer');
  return {passed:true,missing:result.missing,overflow:result.overflow};
 }finally{await tab.close();}
}
