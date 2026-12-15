// Run after generating both batches.
import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { shoulderChecks } from "../engine/validate.mjs";
const read = (f) => JSON.parse(fs.readFileSync(f));
for (const group of ["blind", "water"]) {
  const base = "build/" + group + "/",
    summary = read(base + "summary.json");
  assert.deepEqual(summary.failed, []);
  for (const k of summary.targets) {
    const g = read(base + "glyphs/" + k + ".json"),
      d = read(base + "detail/" + k + ".json");
    assert.ok(d.matches.every((m) => !summary.targets.includes(m.char)));
    assert.deepEqual(
      d.matches.flatMap((m) => m.slots).sort((a, b) => a - b),
      g.strokes.map((_, i) => i + 1),
    );
    assert.equal(g.strokes.length, g.medians.length);
    assert.ok(g.medians.every((m) => m.length > 1));
    if (group === "water")
      assert.deepEqual(
        read(base + "detail/" + k + "-qa.json").verdict.blocking,
        [],
      );
  }
}
for (const [k, kind] of Object.entries({
  港: "shoulder",
  液: "shoulder",
  淮: "shoulder",
  灌: "shoulder",
  澳: "junction",
  潘: "junction",
  漆: "junction",
  潜: "parallel",
})) {
  const { changes } = read("build/water/detail/" + k + ".json"),
    g = read("build/water/glyphs/" + k + ".json");
  assert.ok(
    changes.some((c) => c.kind === kind),
    k,
  );
  if (kind === "shoulder")
    assert.equal(shoulderChecks(g.strokes, changes)[0].status, "ok");
}
const q = read("build/water/glyphs/潜.json");
assert.ok(
  q.medians[5][0][1] > 800 &&
    q.medians[7][0][0] < 660 &&
    q.medians[3].at(-1)[0] < 650,
);
const browser = await chromium.launch();
try {
  const page = await browser.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const group of ["water", "blind"]) {
    await page.goto(pathToFileURL("build/" + group + "/index.html").href);
    assert.equal(
      await page.locator("#list button").count(),
      group === "water" ? 52 : 500,
    );
    await page.locator("#strip button").first().click();
    await page.check("#lines");
    assert.equal(await page.locator("#big polyline").count(), 1);
  }
  await page.goto(pathToFileURL("build/compare.html").href);
  await page.selectOption("#mode", "loss");
  assert.equal(
    await page.locator("#chars button").count(),
    Array.from(read("reports/comparison.json").oldOnly).length,
  );
  await page.fill("#find", "仙");
  await page.locator("#strokes button").nth(1).click();
  assert.equal(await page.locator("#cards svg").count(), 3);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
console.log(
  "552 glyphs, junctions, medians and three interactive views checked",
);
