import fs from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { skeleton } from "../../geometry/skeleton.mjs";

const [repo, dir] = process.argv.slice(2);
const { Repertoire } = await import(pathToFileURL(repo + "/app/lib/repertoire.mjs"));
const { loadFonts, extractGlyph } = await import(pathToFileURL(repo + "/app/lib/font-extract.mjs"));
const read = path => fs.readFileSync(path, "utf8");
const cat = JSON.parse(read("data/catalog.json"));
const packed = fs.readFileSync(repo + "/vendor/hanzi-chai-repertoire/repertoire.json.deflate");
const source = read(repo + "/vendor/hanzi-chai/packages/hanzi-chai/src/classifier.ts");
const sha = s => createHash("sha256").update(s).digest("hex");
if (sha(packed) !== cat.source.sha256 || sha(source) !== cat.source.classifier_sha256)
  throw Error("Structure inputs changed");
const classifier = Object.fromEntries([...source.match(/const 默认分类器 = \{([\s\S]*?)\n\};/)[1].matchAll(/^\s*(\S+):\s*([1-5]),/gm)].map(m => [m[1],m[2]]));
const rep = new Repertoire(packed), fonts = loadFonts(repo + "/vendor/wenjin/ttf");
const chars = JSON.parse(read(dir + "/input.json"));
for (const [char, item] of Object.entries(chars)) {
  const svg = extractGlyph(fonts, char);
  if (!svg.path) throw Error("Missing font outline " + char);
  const path = "/font-inputs/" + char.codePointAt(0).toString(16) + ".json";
  if (fs.existsSync("data" + path) && JSON.parse(read("data" + path)).path !== svg.path)
    throw Error("Original ink changed " + char);
  fs.writeFileSync(dir + "/data" + path, JSON.stringify(svg));
  if (!cat.characters[char]) {
    const sequence = rep.expand(char), dependencies = [...rep.closure(char)];
    for (const dep of dependencies) {
      const [glyph_index, glyph] = rep.selected(dep);
      cat.models[dep] ??= {glyph_index, glyph, name:rep.db.get(dep).name};
    }
    const code = sequence.map(s => classifier[s[0]]).join("");
    const sk = skeleton(char, cat.models);
    if (sk.length !== sequence.length || code.length !== sequence.length)
      throw Error("Incomplete structure " + char);
    cat.characters[char] = {char, tier:0, count:sequence.length, code, sequence, dependencies,
      components:[...new Set(sk.flatMap(s => s.path.filter(p => !p.includes("["))))]};
  }
  const entry = cat.characters[char];
  if (item.official && (entry.code !== item.official || entry.count !== item.count))
    throw Error("Official order conflict " + char);
}
fs.writeFileSync(dir + "/data/catalog.json", JSON.stringify(cat));
