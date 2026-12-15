import fs from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
const dir = "data/candidates/gsc1_overlap/";
const { summary, rows } = JSON.parse(fs.readFileSync(dir + "evaluation.json"));
assert.equal(summary.strict, 185);
assert.equal(summary.pending, "");
assert.equal(summary.regressed, "");
for (const k of "才手史") {
  const row = rows.find((r) => r.char === k);
  assert.ok(row.score.iou.every((x) => x === 1));
  assert.ok(row.score.direction.every(Boolean));
  assert.equal(row.pi, "pass");
}
const browser = await chromium.launch();
try {
  const p = await browser.newPage({ viewport: { width: 1024, height: 940 } });
  await p.goto(pathToFileURL(dir + "index.html").href);
  assert.deepEqual(
    await p.locator("h2").allTextContents(),
    Array.from("才手史圾"),
  );
  const card = p.locator("article").last();
  await card.getByText("5 横折折撇", { exact: true }).click({ timeout: 3000 });
  await p.locator("#sharedInk").check();
  const after = card.locator("figure").last();
  assert.equal(await after.locator('[data-pair="5-6"]').count(), 1);
  assert.equal(
    await after.locator("g > path:not([data-pair])").last().getAttribute("d"),
    JSON.parse(fs.readFileSync(dir + "glyphs/圾.json")).strokes[4],
  );
  await after.screenshot({ path: "build/crossing-5.png" });
  await p.locator("#sharedInk").uncheck();
  for (const [i, k] of Array.from("才手史").entries())
    await p
      .locator("article")
      .nth(i)
      .locator("figure")
      .last()
      .screenshot({ path: "build/crossing-" + k + ".png" });
} finally {
  await browser.close();
}
