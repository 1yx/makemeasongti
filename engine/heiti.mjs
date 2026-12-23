// Use the same system face as the lower right panel of the four-panel comparison.
// Only export masks to the audit process. Never write font data to the pool.
import { chromium } from "playwright";
const browser = await chromium.launch();
try {
  const p = await browser.newPage();
  await p.setContent(
    '<html lang="zh-CN"><span style="font:500 128px Heiti SC">汉</span></html>',
  );
  await p.evaluate(() => document.fonts.ready);
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeId } = await cdp.send("DOM.querySelector", {
    nodeId: root.nodeId,
    selector: "span",
  });
  const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
  if (
    !fonts.some((f) =>
      /Heiti ?SC|黑体-简/.test(f.familyName + f.postScriptName),
    )
  ) {
    console.error("Heiti SC missing; mark structure check unavailable");
    console.log("{}");
  } else {
    const data = await p.evaluate((chars) => {
      const c = document.createElement("canvas");
      c.width = c.height = 192;
      const ctx = c.getContext("2d");
      ctx.font = '500 160px "Heiti SC"';
      ctx.textAlign = "center";
      const result = {};
      for (const k of chars) {
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, 192, 192);
        ctx.fillStyle = "black";
        ctx.fillText(k, 96, 151);
        result[k] = c.toDataURL().split(",")[1];
      }
      return result;
    }, process.argv[2]);
    console.log(JSON.stringify(data));
  }
} finally {
  await browser.close();
}
