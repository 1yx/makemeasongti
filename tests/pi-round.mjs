import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright';
import fs from 'node:fs';
const dir=process.argv[2]??"build/gsc1/round01/pi-kaishu";
const stats=JSON.parse(fs.readFileSync(dir+"/evaluation.json")).summary.all;
const b=await chromium.launch();
try{
 const p=await b.newPage({viewport:{width:1100,height:950}});
 const errors=[];
 p.on("pageerror",e=>errors.push(e.message));
 await p.goto(pathToFileURL(dir+'/index.html').href+'#一');
 await p.locator('img').evaluateAll(items=>Promise.all(items.map(img=>img.decode())));
 assert.equal(await p.locator('#letters button').count(),stats.total);
 await p.locator('#next').click();
 assert.match(await p.locator('#title').innerText(),/^乙/);
 await p.locator('#group').selectOption("命中差异笔号");
 assert.equal(await p.locator('#letters button').count(),[...stats.localized].length);
 await p.locator('#search').fill('艺');
 assert.match(await p.locator('#title').innerText(),/^艺/);
 assert.deepEqual(errors,[]);
 if(stats.total===500){
   await p.locator('#search').fill('手');
   await p.locator('img').evaluateAll(items=>Promise.all(items.map(img=>img.decode())));
   await p.screenshot({path:dir+'/preview.png',fullPage:true});
   await p.locator('#play').click();
   await p.waitForSelector('#title');
   assert.match(await p.locator('#title').innerText(),/^手/);
 }
 console.log(stats.total,"rows and review controls verified");
}finally{await b.close()}
