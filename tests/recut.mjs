// Run after bench/recut.py. Check the exact batch, including prior successes.
import fs from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
const root = "data/candidates/gsc1_recut/";
const read = (f) => JSON.parse(fs.readFileSync(f));
const { summary, rows } = read(root + "evaluation.json");
const baseline = read("reports/gsc1-round01-pi.json").rows;
assert.deepEqual(
  rows.map((x) => x.char),
  baseline.map((x) => x.char),
);
assert.equal(rows.length, 500);
assert.equal(summary.confirmed, 185);
assert.equal(summary.regressed, "");
assert.equal(summary.demoted, "");
assert.equal(summary.remaining, "");
assert.equal(summary.pending, "");
for (const item of rows) {
  if (!item.changed) continue;
  const k = item.char;
  const glyph = read(root + "glyphs/" + k + ".json");
  assert.equal(glyph.char, k);
  assert.ok(glyph.medians.every((line) => line.length >= 2));
  assert.equal(glyph.strokes.length, glyph.medians.length);
}
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(pathToFileURL(root + "index.html").href);
  const expected = read("data/candidates/gsc1_shape/evaluation.json")
    .rows.filter((r) => r.state === "warn")
    .map((r) => r.char);
  assert.equal(expected.length, 53);
  assert.deepEqual(
    await page.locator("article h2").allTextContents(),
    expected,
  );
  await page.locator("#query").fill("才");
  await page.getByText("3 撇", { exact: true }).click({ timeout: 3000 });
  assert.equal(
    await page
      .locator("figure")
      .last()
      .locator("path")
      .last()
      .getAttribute("d"),
    read("build/gsc1_overlap/glyphs/才.json").strokes[2],
  );
  await page.getByText("历史对照", { exact: true }).click();
  assert.equal(await page.locator("article").count(), summary.changed.length);
  await page.locator("#query").fill("手");
  assert.equal(await page.locator("article").count(), 1);
  await page.locator("#guides").check();
  await page.getByText("1 平撇", { exact: true }).click({ timeout: 3000 });
  assert.equal(await page.locator("polyline").count(), 2);
  await page.locator("#query").fill("");
  await page.getByText("机器阻断", { exact: true }).click();
  assert.equal(await page.locator("article").count(), summary.machine.bad);
} finally {
  await browser.close();
}
