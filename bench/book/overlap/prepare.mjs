// Prepare the two initial-generation groups consumed by reference_rounds.sources.
import fs from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const script = fileURLToPath(import.meta.url);
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const read = name => fs.readFileSync(name);
const json = name => JSON.parse(read(name));
const inkName = ch => ch.codePointAt(0).toString(16) + ".json";
const load = name => import(pathToFileURL(name));

function split(chars, catalog, expected) {
  const keys = [...chars];
  if (!Number.isSafeInteger(expected) || expected < 1 || keys.length !== expected)
    throw Error("Expected " + expected + " distinct characters, found " + keys.length);
  if (new Set(keys).size !== keys.length) throw Error("Duplicate input character");
  if (keys.some(k => !/^\p{Script=Han}$/u.test(k))) throw Error("Invalid character");
  // The legacy engines still write literal character file names.
  if (new Set(keys.map(k => k.normalize("NFD"))).size !== keys.length)
    throw Error("The legacy file layout cannot safely store equivalent code points");
  const core = [], extra = [];
  for (const ch of keys)
    (Object.hasOwn(catalog.characters, ch) ? core : extra).push(ch);
  return { core: core.join(""), extra: extra.join("") };
}

async function extend(extra, catalog, paths, inputs) {
  const packed = read(paths.repertoire), source = read(paths.classifier);
  if (sha(packed) !== catalog.source.sha256 || sha(source) !== catalog.source.classifier_sha256)
    throw Error("Structure inputs changed");
  const table = source.toString("utf8").match(/const 默认分类器\s*=\s*\{([\s\S]*?)\n\};/);
  if (!table) throw Error("Cannot locate the default stroke classifier");
  const classifier = new Map([...table[1].matchAll(/^\s*(\S+):\s*([1-5]),/gm)]
    .map(([, name, code]) => [name, code]));
  const { Repertoire } = await load(paths.repertoireModule);
  const { loadFonts, extractGlyph } = await load(paths.fontModule);
  const { skeleton } = await load(paths.skeleton);
  const rep = new Repertoire(packed), fonts = loadFonts(paths.fonts);
  for (const char of extra) {
    const svg = extractGlyph(fonts, char);
    const sequence = rep.expand(char), dependencies = [...rep.closure(char)];
    for (const dep of dependencies) {
      const [glyph_index, glyph] = rep.selected(dep);
      catalog.models[dep] ??= { glyph_index, glyph, name: rep.db.get(dep).name };
    }
    const code = sequence.map(([name]) => classifier.get(name)).join("");
    const sk = skeleton(char, catalog.models);
    if (!sequence.length || sk.length !== sequence.length || code.length !== sequence.length
        || !svg.path || svg.char !== char)
      throw Error("Incomplete structure or ink for U+" + char.codePointAt(0).toString(16));
    catalog.characters[char] = {
      char, tier: 0, count: sequence.length, code, sequence, dependencies,
      components: [...new Set(sk.flatMap(s => s.path.filter(p => !p.includes("["))))],
    };
    const path = join(inputs, inkName(char));
    if (fs.existsSync(path)) throw Error("Unexpected existing extra input");
    fs.writeFileSync(path, JSON.stringify(svg), { flag: "wx" });
  }
  return {
    repertoire: sha(packed), classifier: sha(source),
    extractor: sha(read(paths.fontModule)), expansion: sha(read(paths.repertoireModule)),
    skeleton: sha(read(paths.skeleton)), fonts: fonts.map(({ name, sha256 }) => ({ name, sha256 })),
  };
}

async function main() {
  const string = { type: "string" };
  const { values } = parseArgs({ options: {
    root: string, repo: string, work: string, chars: string, expected: string,
    vendor: string, fonts: string, repertoire: string, classifier: string,
    help: { type: "boolean" },
  } });
  if (values.help) {
    console.log("node prepare.mjs [--root V2] [--repo REPO] [--work OUT] [--chars TXT] " +
      "[--expected 7917] [--vendor DIR] [--fonts TTF_DIR] [--repertoire FILE] [--classifier FILE]");
    return;
  }
  const root = resolve(values.root ?? join(dirname(script), "../../.."));
  const repo = resolve(values.repo ?? join(root, "../.."));
  const vendor = resolve(values.vendor ?? join(repo, "vendor"));
  const dest = resolve(values.work ?? join(root, "build/overlap"));
  const data = join(root, "data");
  const list = resolve(values.chars ?? join(root, "gsc_makemeahanzi.txt"));
  const chars = read(list).toString("utf8").replace(/\s/gu, "");
  const rawCatalog = read(join(data, "catalog.json"));
  const catalog = JSON.parse(rawCatalog);
  const groups = split(chars, catalog, Number(values.expected ?? 7917));
  const paths = {
    repertoireModule: join(repo, "app/lib/repertoire.mjs"),
    fontModule: join(repo, "app/lib/font-extract.mjs"),
    skeleton: join(root, "geometry/skeleton.mjs"),
    fonts: resolve(values.fonts ?? join(vendor, "wenjin/ttf")),
    repertoire: resolve(values.repertoire ?? join(vendor, "hanzi-chai-repertoire/repertoire.json.deflate")),
    classifier: resolve(values.classifier ?? join(vendor, "hanzi-chai/packages/hanzi-chai/src/classifier.ts")),
  };
  if (fs.existsSync(dest)) throw Error("Choose a new work directory");
  if (!relative(data, dest).startsWith("..")) throw Error("Work directory is inside data");
  fs.mkdirSync(dirname(dest), { recursive: true });
  const stage = fs.mkdtempSync(join(dirname(dest), ".overlap-"));
  const ext = join(stage, "extended/data");
  const inputs = join(ext, "font-inputs");
  fs.mkdirSync(inputs, { recursive: true });
  try {
    // Keep existing donor inputs reachable without copying fonts or touching data/.
    const extras = new Set([...groups.extra].map(inkName));
    for (const name of fs.readdirSync(join(data, "font-inputs"))) {
      if (!/^[0-9a-f]+\.json$/.test(name) || extras.has(name)) continue;
      const source = join(data, "font-inputs", name);
      fs.symlinkSync(relative(inputs, source), join(inputs, name));
    }
    const sources = groups.extra ? await extend(groups.extra, catalog, paths, inputs) : {};
    const hashes = {};
    for (const ch of chars) {
      const ink = read(join(inputs, inkName(ch)));
      const row = JSON.parse(ink);
      if (!row.path || (row.char && row.char !== ch)) throw Error("Missing or mismatched source ink");
      const spec = catalog.characters[ch];
      if (!(spec.count > 0 && spec.count === spec.sequence.length && spec.count === spec.code.length))
        throw Error("Unexpected stroke count");
      hashes[inkName(ch)] = sha(ink);
    }
    const expanded = JSON.stringify(catalog);
    fs.writeFileSync(join(ext, "catalog.json"), expanded);
    for (const [name, keys] of Object.entries(groups))
      fs.writeFileSync(join(stage, name + ".txt"), keys);
    const counts = { total: [...chars].length, core: [...groups.core].length, extra: [...groups.extra].length };
    const plan = { schema: 1, counts, requested: sha(chars), prepare: sha(read(script)),
      core: sha(groups.core), extra: sha(groups.extra), catalog: sha(rawCatalog),
      expanded: sha(expanded), sources, inputs: hashes };
    fs.writeFileSync(join(stage, "overlap.json"), JSON.stringify(plan));
    fs.renameSync(stage, dest);
    console.log(JSON.stringify(counts));
  } catch (error) {
    // stage is a private temporary directory created by this invocation.
    fs.rmSync(stage, { recursive: true, force: true });
    throw error;
  }
}

await main();
