// Optional comparator. No saved bridges, drafts, target medians or corrected glyphs.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const root = path.resolve(process.env.LEGACY_ROOT || "../dev");
const { generate } = await import(
  pathToFileURL(path.join(root, "app/lib/bridges/generate.mjs"))
);
const read = (f) => JSON.parse(fs.readFileSync(f));
const { characters, models } = read("data/catalog.json");
fs.mkdirSync("build/old", { recursive: true });
for (const k of process.argv[2]) {
  const file = "build/old/" + k + ".json";
  let out;
  try {
    const { glyph, reasons } = generate(
      read("data/font-inputs/" + k.codePointAt(0).toString(16) + ".json"),
      characters[k],
      models,
    );
    out = { glyph, reasons };
  } catch (e) {
    out = { error: e.message };
  }
  fs.writeFileSync(file, JSON.stringify(out));
  console.log(k, out.glyph?.strokes?.length);
}
