// Run with Playwright browser_run_code_unsafe. All API writes are intercepted.
async (page) => {
 const tab=await page.context().newPage();let checks=0,repairs=0,current;
 const check=(ok,message)=>{if(!ok)throw Error(message);};
 try{
  const original=await(await tab.request.get('http://localhost:4405/api/character?char='+encodeURIComponent('人'))).json();
  const samples=await(await tab.request.get('http://localhost:4401/scripts/archive/phase2-validation/candidates-after.json')).json();
  const sample=samples.legacy_ren||samples.correspondence.find(c=>c.char==='人').after;
  const fixture=()=>({...structuredClone(sample),source:original.candidate.source,revision:'phase2-native-repair',status:'awaiting_geometry'});
  current=fixture();
  await tab.route('**/api/character?**',route=>route.fulfill({json:{...original,candidate:current,accepted:false,review:'pending'}}));
  await tab.route('**/api/**',async route=>{
   if(route.request().method()!=='POST')return route.fallback();
   const body=route.request().postDataJSON(),url=new URL(route.request().url());
   if(url.pathname==='/api/check'){checks++;current={...current,geometry:body.metrics,status:'needs_review',reasons:['composite_difference']};return route.fulfill({json:current});}
   if(url.pathname==='/api/repair'){repairs++;check(body.metrics.missing_px===0&&body.metrics.overflow_px===0,'Native cuts must actually remove the difference');current={...current,geometry:body.metrics,status:'machine_pass',reasons:[],glyph:{...current.glyph,strokes:current.order.map(i=>current.raw[i])}};return route.fulfill({json:current});}
   throw Error('Unexpected write: '+url.pathname);
  });
  await tab.goto('http://localhost:4405/?char='+encodeURIComponent('人'));
  await tab.waitForFunction(()=>document.querySelector('#message').textContent==='已加载 人');
  check(checks===1&&repairs===1,'Generation checks automatically try a safe native-cut repair');
  check((await tab.locator('#metrics').textContent()).includes('合成缺失 0 / 溢出 0'),'Show the repaired geometry');
  current=fixture();current.raw=[...current.strokes];
  await tab.reload();await tab.waitForFunction(()=>document.querySelector('#message').textContent==='已加载 人');
  check(checks===2&&repairs===1,'No improvement must not trigger a repair write');
  check(current.status==='needs_review','Retain the failed candidate for manual repair');
  return 'PASS: automatic native-cut repair on improvement, no repair write when unchanged; production data untouched';
 }finally{await tab.close();}
}
