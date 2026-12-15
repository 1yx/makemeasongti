// Run after the first 500 production candidates and the blind comparison.
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
const root = "data/candidates/gsc1_production/";
const read = (f) => JSON.parse(fs.readFileSync(f));
const { summary, rows } = read(root + "evaluation.json");
const plan = read("build/gsc1_production/plan.json");
assert.equal(plan.policy, "self");
assert.equal(plan.excluded, "");
assert.equal(rows.length, 500);
assert.equal(rows.map((x) => x.char).join(""), plan.chars);
assert.ok(rows.some((x) => x.donors.some((m) => plan.chars.includes(m.char))));
for (const x of rows) {
  assert.ok(x.donors.every((m) => m.char !== x.char));
  assert.ok(x.shape_checks.every((m) => m.donor !== x.char));
  const glyph = read(root + "glyphs/" + x.char + ".json");
  assert.equal(glyph.char, x.char);
  assert.deepEqual(
    x.donors.flatMap((m) => m.slots).sort((a, b) => a - b),
    glyph.strokes.map((_, i) => i + 1),
  );
}
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const url = pathToFileURL(root + "index.html").href;
  await page.goto(url);
  assert.equal(await page.locator("article").count(), 500);
  for (const [name, pred] of [
    ["字形未改但 Pi 改判", (r) => !r.changed && r.pi && r.previous_pi !== r.pi],
    ["改动字", (r) => r.changed],
    ["机器退步", (r) => r.previous === "ok" && r.state !== "ok"],
    ["新增阻断", (r) => r.previous !== "bad" && r.state === "bad"],
    ["机器新通过", (r) => r.previous !== "ok" && r.state === "ok"],
    ["机器复看", (r) => r.state === "warn"],
    ["机器阻断", (r) => r.state === "bad"],
    ["仅Pi提示", (r) => r.state === "ok" && ["unsure", "fail"].includes(r.pi)],
    ["仅桥记录变化", (r) => !r.changed && r.bridges_changed],
    ["Pi 新疑问", (r) => r.previous_pi === "pass" && r.pi && r.pi !== "pass"],
    ["全部列出", () => true],
  ]) {
    await page
      .getByRole("button", { name, exact: true })
      .click({ timeout: 5000 });
    const ks = await page.locator("article h2").allTextContents();
    assert.deepEqual(
      ks,
      rows.filter(pred).map((x) => x.char),
    );
    console.log(name, ks.length);
  }
  await page.goto(url + "?charList=写");
  await page.getByText("1 点", { exact: true }).click({ timeout: 5000 });
  assert.equal(
    await page
      .locator("figure")
      .last()
      .locator("path")
      .last()
      .getAttribute("d"),
    read(root + "glyphs/写.json").strokes[0],
  );
  assert.ok((await page.locator("article").innerText()).includes("生产模板"));
  assert.deepEqual(errors, []);
  if (!summary.pending)
    assert.equal(
      fs.readFileSync(root + "index.html", "utf8"),
      fs.readFileSync("data/candidates/gsc1_topology/index.html", "utf8"),
    );
} finally {
  await browser.close();
}
