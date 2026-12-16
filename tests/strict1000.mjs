import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const dir = "data/candidates/gsc1_strict1000/";
const { summary, rows } = JSON.parse(fs.readFileSync(dir + "evaluation.json"));
const chars = JSON.parse(fs.readFileSync("build/gsc1/plan.json")).chars.slice(
  0,
  1000,
);
assert.equal(rows.map((r) => r.char).join(""), chars);
for (const r of rows) {
  const bytes = fs.readFileSync(dir + "glyphs/" + r.char + ".json");
  assert.equal(createHash("sha256").update(bytes).digest("hex"), r.sha256);
  const g = JSON.parse(bytes);
  assert.equal(g.char, r.char);
  assert.equal(g.strokes.length, g.medians.length);
  assert.ok(g.medians.every((line) => line.length >= 2));
  for (const m of r.donors) {
    assert.notEqual(m.char, r.char);
    if (m.char !== "骨架") assert.ok(["pi", "human"].includes(m.approval.via));
  }
}
const br = await chromium.launch();
try {
  const page = await br.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const url = pathToFileURL(dir + "index.html").href;
  await page.goto(url);
  assert.equal(await page.locator("article").count(), 40);
  await page.getByText(/^继续显示/).click({ timeout: 5000 });
  assert.equal(await page.locator("article").count(), 80);
  for (const [group, label, key] of [
    [1, "前 500 字", "first"],
    [2, "后 500 字", "second"],
    [0, "全部 1000 字", "all"],
  ]) {
    await page
      .getByRole("button", { name: label, exact: true })
      .click({ timeout: 5000 });
    const active = rows.filter((x) => group === 0 || x.group === group);
    assert.equal(active.length, summary[key].total);
    for (const [name, pred] of [
      ["机器阻断", (x) => x.state === "bad"],
      ["机器退步", (x) => x.previous === "ok" && x.state !== "ok"],
      ["共同通过", (x) => x.state === "ok" && x.pi === "pass"],
      ["对照未达标", (x) => x.score && !x.score.strict],
      ["全部列出", () => true],
    ]) {
      const filtered = active.filter(pred);
      await page
        .getByRole("button", {
          name: name + " " + filtered.length,
          exact: true,
        })
        .click({ timeout: 5000 });
      assert.deepEqual(
        await page.locator("article h2").allTextContents(),
        filtered.slice(0, 40).map((x) => x.char),
      );
    }
  }
  await page.goto(url + "?charList=压");
  await page.getByText("6 点", { exact: true }).click({ timeout: 5000 });
  assert.equal(
    await page
      .locator("figure")
      .last()
      .locator("path")
      .last()
      .getAttribute("d"),
    JSON.parse(fs.readFileSync(dir + "glyphs/压.json")).strokes[5],
  );
  await page.locator("#query").fill("昔");
  assert.equal(await page.locator("article").count(), 1);
  await page.locator("#guides").check();
  assert.ok((await page.locator("polyline").count()) > 0);
  assert.deepEqual(errors, []);
  console.log(
    "Verified",
    rows.length,
    "files, both cohorts, filters, search and medians",
  );
} finally {
  await br.close();
}
