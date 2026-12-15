// Run after creating the GSC comparison with --baseline build/gsc1_recut.
import fs from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";

const root = "data/candidates/gsc1_shape/";
const read = (f) => JSON.parse(fs.readFileSync(f));
const { rows, summary } = read(root + "evaluation.json");
const heldOut = new Set(read("build/gsc1/plan.json").chars);
assert.equal(heldOut.size, 3500);
assert.equal(rows.length, 500);
assert.equal(summary.pending, "");
assert.equal(summary.regressed, "");
assert.equal(summary.strict, 185);
for (const r of rows) {
  const f = "glyphs/" + r.char + ".json";
  const glyph = read("build/gsc1_shape/" + f);
  assert.equal(r.shape_checks.length, glyph.strokes.length);
  for (const check of r.shape_checks) {
    if (check.donor) assert(!heldOut.has(check.donor));
    if (check.suspect) assert.notEqual(r.state, "ok");
  }
  if (r.changed) assert.deepEqual(read(root + f), glyph);
}
for (const k of "仅失吐对老穴") {
  const r = rows.find((x) => x.char === k);
  assert.equal(r.state, "ok");
  assert.equal(r.pi, "pass");
  assert.ok(r.changed);
}
const browser = await chromium.launch();
try {
  const p = await browser.newPage();
  await p.goto(pathToFileURL(root + "index.html").href);
  assert.equal(await p.locator("article").count(), summary.changed.length);
  await p.locator("#query").fill("仅");
  await p.locator("summary").click({ timeout: 3000 });
  await p.getByText("3 横撇", { exact: true }).click();
  await p.locator("#guides").check();
  assert.equal(await p.locator("polyline").count(), 2);
  assert.equal(
    await p.locator("figure").last().locator("path").last().getAttribute("d"),
    read(root + "glyphs/仅.json").strokes[2],
  );
  assert.equal(await p.locator("details p").count(), 4);
  await p.locator("article").screenshot({ path: "build/shape-output.png" });
} finally {
  await browser.close();
}
