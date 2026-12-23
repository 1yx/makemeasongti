import fs from "node:fs";
import { chromium } from "playwright";
import { judgeAcceptance } from "../geometry/acceptance-judgment.mjs";
import { strokeWitnessFor } from "../geometry/outline-median.mjs";
import { skeleton } from "../geometry/skeleton.mjs";
import { measure, rasterize } from "../geometry/raster-node.mjs";
import { shoulderChecks } from "./validate.mjs";
const out = process.env.OUTPUT + "/";
const read = (f) => JSON.parse(fs.readFileSync(f));
const cat = read("data/catalog.json");
const b = await chromium.launch();
try {
  const p = await b.newPage();
  const src = "geometry/";
  const code =
    fs.readFileSync(src + "pixel-patches.mjs", "utf8").replace("export ", "") +
    "\n" +
    fs
      .readFileSync(src + "geometry.js", "utf8")
      .replace(/^import .*$/m, "")
      .replace(/export \{.*$/m, "")
      .replaceAll("export function", "function");
  await p.addScriptTag({ content: code });
  for (const char of process.argv[2])
    try {
      const file = out + "glyphs/" + char + ".json",
        g = read(file),
        path = read(
          "data/font-inputs/" + char.codePointAt(0).toString(16) + ".json",
        ).path;
      if (!fs.existsSync(out + "detail/" + char + "-check.json")) continue;
      const { metrics, medians, strokes, patches } = await p.evaluate(
        ({ g, path }) => {
          const raw = rasterize([path], 1024);
          let { strokes, medians } = g,
            metrics = measure(strokes, raw, medians, 1024),
            patches = [];
          if (metrics.strokes.some((s) => s.median_points_outside)) {
            medians = repairMedianEndpoints(strokes, medians);
            metrics = measure(strokes, raw, medians, 1024);
          }
          if (metrics.missing_px > 3 || metrics.overflow_px > 3) {
            const fix = repairBoundary(strokes, raw, medians);
            if (
              fix &&
              fix.metrics.missing_px <= 3 &&
              fix.metrics.overflow_px <= 3 &&
              !fix.metrics.fragmented_strokes.length
            ) {
              strokes = fix.strokes;
              patches = fix.patches;
              metrics = measure(strokes, raw, medians, 1024);
            }
          }
          return { metrics, medians, strokes, patches };
        },
        { g, path },
      );
      const glyph = { char, strokes, medians },
        sequence = cat.characters[char].sequence;
      const d = read(out + "detail/" + char + ".json");
      const atoms = skeleton(char, cat.models);
      const v = judgeAcceptance({
        char,
        glyph,
        sequence,
        geometry: metrics,
        reasons: d.matches.some((m) => m.char === "骨架")
          ? ["uncertain_stroke_correspondence"]
          : [],
        log: [],
        guide: d.guides,
        shoulder_checks: shoulderChecks(strokes, d.changes, atoms),
        stroke_witness: strokeWitnessFor(strokes, medians, sequence),
        atoms,
      });
      const node = measure(strokes, rasterize([path], 1024), medians, 1024);
      console.log(
        char,
        metrics.missing_px,
        metrics.overflow_px,
        v.verdict,
        v.blocking.join("|"),
        v.suspect_strokes.join(","),
        patches.length,
        node.missing_px,
        node.overflow_px,
      );
      fs.writeFileSync(file, JSON.stringify(glyph));
      const qa = out + "detail/" + char + "-qa.json";
      fs.writeFileSync(
        qa + ".tmp",
        JSON.stringify({ metrics, patches, verdict: v, node }),
      );
      fs.renameSync(qa + ".tmp", qa);
    } catch (e) {
      console.error(char, e.stack);
      process.exitCode = 1;
      if (!b.isConnected() || p.isClosed()) break;
    }
} finally {
  await b.close();
}
