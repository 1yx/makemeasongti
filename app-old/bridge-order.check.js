// Run with Playwright's browser_run_code_unsafe against an isolated server on 4403.
async (page) => {
  const tab=await page.context().newPage();
  const check=(ok,message)=>{if(!ok)throw Error(message);};
  try {
    await tab.goto('http://localhost:4403');
    await tab.waitForFunction(()=>window.bridgeEditor);
    const original=await tab.evaluate(()=>[...window.bridgeEditor.state.order]);
    check(await tab.getByRole('button',{name:/^(上移|下移)$/}).count()===0,'Old controls removed');
    const rows=tab.locator('#order li');
    const drag=async(from,to)=>{const a=await rows.nth(from).boundingBox(),b=await rows.nth(to).boundingBox();await tab.mouse.move(a.x+20,a.y+15);await tab.mouse.down();await tab.mouse.move(b.x+20,b.y+10,{steps:15});await tab.mouse.up();};
    await drag(0,2);
    await tab.waitForFunction(first=>window.bridgeEditor.state.order[0]!==first,original[0]);
    check(JSON.stringify(await tab.evaluate(()=>window.bridgeEditor.state.order.slice(0,3)))===JSON.stringify([original[1],original[0],original[2]]),'Drop inserts at indicated position');
    await tab.getByRole('button',{name:'撤销',exact:true}).click();
    await tab.waitForFunction(order=>JSON.stringify(window.bridgeEditor.state.order)===JSON.stringify(order),original);
    await drag(2,0);
    await tab.waitForFunction(first=>window.bridgeEditor.state.order[0]===first,original[2]);
    await tab.reload();
    await tab.waitForFunction(first=>window.bridgeEditor?.state.order[0]===first,original[2]);
    await rows.nth(0).focus();
    await tab.keyboard.press('Alt+ArrowDown');
    await tab.waitForFunction(first=>window.bridgeEditor.state.order[1]===first,original[2]);
    return 'PASS: drag down/up, undo, persistence, keyboard sorting';
  } finally {await tab.close();}
}
