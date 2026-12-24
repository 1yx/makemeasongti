import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "playwright";

test("fragment reassignment preserves separate subpixel edge repairs", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // Load the same canvas implementation used by engine/verify.mjs.
    const source = (name) => fs.readFileSync("geometry/" + name, "utf8");
    await page.addScriptTag({
      content:
        source("pixel-patches.mjs").replace("export ", "") +
        "\n" +
        source("geometry.js")
          .replace(/^import .*$/m, "")
          .replace(/export \{.*$/m, "")
          .replaceAll("export function", "function"),
    });
    const result = await page.evaluate(() => {
      // The first stroke has a half-pixel overhang and one isolated cell
      // touching the second stroke. Whole-cell XOR alone leaves the overhang.
      const first = "M 20 20 L 30.5 20 L 30.5 30 L 20 30 Z";
      const second = "M 50 20 L 60 20 L 60 30 L 50 30 Z";
      const island = " M 49 23 L 50 23 L 50 24 L 49 24 Z";
      const goal = rasterize(
        [first.replaceAll("30.5", "30"), second, island],
        1024,
      );
      const paths = [first + island, second];
      const medians = [
        [
          [22, 25],
          [28, 25],
        ],
        [
          [52, 25],
          [58, 25],
        ],
      ];
      const fix = repairBoundary(paths, goal, medians);
      if (!fix) return null;
      const replay = applyPixelPatches(paths, fix.patches);
      const { missing_px, overflow_px, fragmented_strokes } = measure(
        replay,
        goal,
        medians,
        1024,
      );
      return {
        missing_px,
        overflow_px,
        fragmented_strokes,
        owners: replay.map((path) => rasterize([path], 1024)[876 * 1024 + 49]),
        refined: fix.patches.filter((p) => p.cells).length,
      };
    });
    assert.deepEqual(result, {
      missing_px: 0,
      overflow_px: 0,
      fragmented_strokes: [],
      owners: [0, 1],
      refined: 10,
    });
  } finally {
    await browser.close();
  }
});
