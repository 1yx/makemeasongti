// Run with Playwright browser_run_code_unsafe; only page-local state changes.
async (page) => {
 const tab=await page.context().newPage();
 const check=(ok,message)=>{if(!ok)throw Error(message);};
 try{
  await tab.goto('http://localhost:4402/?char='+encodeURIComponent('一'));
  await tab.waitForFunction(()=>window.bridgeEditor&&document.querySelector('#bridge-reveal path'));
  const wraps=await tab.evaluate(()=>new Promise(resolve=>{let previous=null,wraps=0;const started=performance.now();function sample(){const path=document.querySelector('#bridge-reveal path');const offset=Number(path?.getAttribute('stroke-dashoffset'));if(previous!==null&&offset>previous+.5)wraps++;previous=offset;if(wraps>=2||performance.now()-started>2500)resolve(wraps);else requestAnimationFrame(sample);}sample();}));
  check(wraps>=2,'Bridge playback must restart continuously without clicking play');
  await tab.goto('http://localhost:4402/?char='+encodeURIComponent('珌'));
  await tab.waitForFunction(()=>window.bridgeEditor?.state.char==='珌'&&document.querySelector('#bridge-reveal path'));
  const expected=await tab.evaluate(()=>{const s=window.bridgeEditor.state;s.order.reverse();const i=s.order[0];s.reversed[i]=!s.reversed[i];window.bridgeEditor.toggle(0);window.bridgeLine=document.querySelector('#bridges [data-bridge]');window.bridgePoint=document.querySelector('#bridges [data-point]');const points=s.reversed[i]?[...s.medians[i]].reverse():s.medians[i];return points.map((p,j)=>(j?'L':'M')+p.join(' ')).join('');});
  await tab.waitForFunction(expected=>document.querySelector('#bridge-reveal path')?.getAttribute('d')===expected,expected);
  check(await tab.evaluate(()=>document.querySelector('#bridges [data-bridge]')===window.bridgeLine&&document.querySelector('#bridges [data-point]')===window.bridgePoint),'Animation must preserve editing controls');
  check(await tab.locator('#pieces button[aria-pressed=true]').count()===1,'Region selection remains available');
  return 'PASS: automatic repeat, current order and reversed directions, stable bridge controls, and region selection; no saved changes';
 }finally{await tab.close();}
}
