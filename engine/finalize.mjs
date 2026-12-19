import { tiMedian } from "../geometry/ti-median.mjs";
import { shouldReverse } from "./direction.mjs";
import fs from "node:fs";
import {
  outlineMedianForStroke,
  outlineMedian,
  segDist,
} from "../geometry/outline-median.mjs";
import { measure, rasterize } from "../geometry/raster-node.mjs";
const read = (f) => JSON.parse(fs.readFileSync(f));
import { restore } from "./restore.mjs";
const distance = (p, line) =>
  Math.min(...line.slice(1).map((b, i) => segDist(p, line[i], b)));
import { judgeAcceptance } from "../geometry/acceptance-judgment.mjs";
import { pullOutsideMedianPoints } from "../geometry/median-outside.mjs";
const cat = read("data/catalog.json").characters;
const out = process.env.OUTPUT + "/";
for (const char of process.argv[2])
  try {
    const file = out + "glyphs/" + char + ".json",
      g = read(file),
      d = read(out + "detail/" + char + ".json"),
      raw = read(
        "data/font-inputs/" + char.codePointAt(0).toString(16) + ".json",
      ).path;
    const flags = [],
      delta = [],
      reversed = [],
      witness = [];
    g.strokes = g.strokes.map((s) => (s.includes("Q") ? s : restore(raw, s)));

    const tiStrategies = [];
    g.medians = g.strokes.map((s, i) => {
      const guide = d.guides[i],
        name = d.names[i];
      let result;
      try {
        result = outlineMedianForStroke(s, name, guide);
      } catch {}
      witness.push(result?.witness ?? { insufficient: true });
      // 原剖面保留给鼓包验收。参考缘方案独立由宋体轮廓定向。
      const ti = tiMedian(s, name);
      if (ti)
        tiStrategies.push({ stroke: i + 1, kind: ti.kind, side: ti.side });
      let line = ti?.line ?? result?.line;
      if (!line) {
        flags.push([i + 1, result?.reason || "measurement"]);
        line = outlineMedian(s, name).points ?? guide;
      }
      const err = (a, b) => Math.max(...a.map((p) => distance(p, b)));
      delta.push(Math.round(Math.max(err(line, guide), err(guide, line))));
      if (!ti && shouldReverse(line, guide, name)) {
        reversed.push(i + 1);
        line = line.slice().reverse();
      }
      return line;
    });
    d.ti_strategies = tiStrategies;
    fs.writeFileSync(out + "detail/" + char + ".json", JSON.stringify(d));
    const pull = pullOutsideMedianPoints(g.strokes, g.medians);
    if (pull.medians) g.medians = pull.medians;
    const m = measure(g.strokes, rasterize([raw], 1024), g.medians, 1024);
    const row = {
      char,
      flags,
      delta,
      reversed,
      missing: m.missing_px,
      overflow: m.overflow_px,
      fragment: m.fragmented_strokes,
      empty: m.empty_strokes,
      uncovered: m.median_uncovered_px,
    };
    console.log(
      char,
      row.missing,
      row.overflow,
      row.uncovered,
      row.fragment,
      flags.map((a) => a[0]),
      delta.map((x, i) => (x > 70 ? [i + 1, x] : null)).filter(Boolean),
      reversed,
    );
    const verdict = judgeAcceptance({
      char,
      glyph: g,
      sequence: cat[char].sequence,
      geometry: m,
      log: [],
      guide: d.guides,
      stroke_witness: witness,
    });
    fs.writeFileSync(file, JSON.stringify(g));
    fs.writeFileSync(
      out + "detail/" + char + "-check.json",
      JSON.stringify({ ...row, verdict }),
    );
  } catch (e) {
    console.error(char, e.stack);
  }
