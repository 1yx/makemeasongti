import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const base = process.argv[2] || "build/gsc1";
const browser = await chromium.launch();
try {
  const p = await browser.newPage({viewport:{width:1100,height:850}});
  const errors = [];
  p.on("pageerror", e => errors.push(String(e)));
  await p.goto(pathToFileURL(base + "/compare.html").href + "#拿");
  assert.match(await p.locator("#title").innerText(), /^拿/);
  assert.equal(await p.locator("main svg").count(), 3);
  await p.locator("#lines").check();
  await p.getByRole("button", {name:"7", exact:true}).click();
  assert.equal(await p.locator("main polyline").count(), 3);
  await p.locator("#chain button").first().click();
  assert.match(await p.locator("#title").innerText(), /^手/);
  await p.locator("#group").selectOption("递归后退步");
  assert.ok(await p.locator("#chars button").count());
  await p.locator("#search").fill("拿");
  assert.match(await p.locator("#title").innerText(), /^拿/);
  await p.locator("#lines").uncheck();
  await p.screenshot({path:base+"/comparison-preview.png",fullPage:true});
  if(process.argv.includes("--gallery")){
    await p.locator("#link").click();
    await p.waitForSelector("#title");
    assert.match(await p.locator("#title").innerText(), /^拿/);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
