// 生产目录构建与文津轮廓按需提取（prepare.py 的 JS 移植）。
// 用法：node scripts/production/prepare.mjs [--char 田 | --catalog-only]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {Repertoire} from '../../app/lib/repertoire.mjs';
import {loadFonts, extractGlyph} from '../../app/lib/font-extract.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');

function write(file, data) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

// --catalog-only：只重建 data/catalog.json，不碰 data/components/必.json（那份模板在部件迁移核验里原地更新过中线，D25，不能再被这里盖回去）
const catalogOnly = process.argv.includes('--catalog-only');

function catalog() {
  const packed = fs.readFileSync(`${ROOT}/vendor/hanzi-chai-repertoire/repertoire.json.deflate`);
  const repertoire = new Repertoire(packed);
  const classifierText = fs.readFileSync(`${ROOT}/vendor/hanzi-chai/packages/hanzi-chai/src/classifier.ts`, 'utf8');
  const block = classifierText.match(/const 默认分类器 = \{([\s\S]*?)\n\};/)[1];
  const classifier = {};
  for (const [, name, code] of block.matchAll(/^\s*(\S+):\s*([1-5]),/gm)) classifier[name] = code;
  // TSV（utf-8-sig 去掉 BOM）
  const tsvRaw = fs.readFileSync(`${ROOT}/vendor/tsv/汉字笔顺表_通用规范汉字8105.tsv`, 'utf8').replace(/^\ufeff/, '');
  const [header, ...rows] = tsvRaw.split('\n').filter(l => l.trim());
  const cols = header.split('\t');
  const tsv = {};
  for (const row of rows) {
    const cells = row.split('\t');
    const entry = {};
    cols.forEach((c, i) => entry[c] = cells[i]);
    tsv[entry.汉字] = entry;
  }
  const codeKey = cols.find(k => k.startsWith('笔顺码'));
  const targets = new Map(); // 保持插入顺序（tier1→2→3→pilot 补充）
  for (const tier of [1, 2, 3]) {
    for (const line of fs.readFileSync(`${ROOT}/vendor/gsc/gsc_tier_${tier}.txt`, 'utf8').split('\n')) {
      if (line.trim()) targets.set(line.trim().split(/\s+/).pop(), tier);
    }
  }
  if (targets.size !== 8105) throw Error(`Expected 8105 GSC targets, got ${targets.size}`);
  // 保留显式的非 GSC 回归字，不扩大 GSC 目标集
  const pilot = JSON.parse(fs.readFileSync(`${ROOT}/scripts/radical-transfer-validation/inputs.json`, 'utf8'));
  for (const row of pilot.targets) if (!targets.has(row.char)) targets.set(row.char, 0);
  // GSC 之外、只为手动切分而加的繁体字（站点按明朝体字形报修的）：同上不扩大 GSC 目标集
  const extra = JSON.parse(fs.readFileSync(`${ROOT}/scripts/production/extra-targets.json`, 'utf8'));
  for (const char of extra.targets) if (!targets.has(char)) targets.set(char, 0);

  const componentsCache = new Map();
  function components(char) {
    if (componentsCache.has(char)) return componentsCache.get(char);
    // 源依赖不一定是被包含部件（王 引用 三 但替换全部笔画）
    const [, model] = repertoire.selected(char);
    let children = model.operandList || [];
    if (model.type === 'identity') children = [model.source];
    else if (model.type === 'derived_component') {
      // 引用集合恰为 set(range(len(expand(source)))) 时才算包含源部件
      const references = new Set(model.strokes.filter(s => s.feature === 'reference').map(s => s.index));
      const sourceLen = repertoire.expand(model.source).length;
      children = references.size === sourceLen && [...references].every(i => Number.isInteger(i) && i >= 0 && i < sourceLen) ? [model.source] : [];
    }
    const set = new Set([char]);
    for (const child of children) for (const c of components(child)) set.add(c);
    componentsCache.set(char, set);
    return set;
  }
  const byCodePoint = (a, b) => a.codePointAt(0) - b.codePointAt(0);
  const characters = {}, inverted = {}, used = new Set();
  for (const [char, tier] of targets) {
    const sequence = repertoire.expand(char);
    const code = sequence.map(s => classifier[s[0]]).join('');
    if (tier && code !== tsv[char][codeKey]) throw Error(`Unresolved TSV mismatch: ${char}`);
    const dependencies = [...repertoire.closure(char)].sort(byCodePoint);
    for (const d of dependencies) used.add(d);
    const members = [...components(char)].sort(byCodePoint);
    characters[char] = {char, tier, count: sequence.length, code, sequence, components: members, dependencies};
    for (const component of members) (inverted[component] ||= []).push(char);
  }
  const models = {};
  for (const char of [...used].sort(byCodePoint)) {
    const [glyphIndex, glyph] = repertoire.selected(char);
    models[char] = {glyph_index: glyphIndex, glyph, name: repertoire.db.get(char).name};
  }
  const data = {schema: 2, source: {url: 'https://chaifen.app/data/0.4.0/repertoire.json.deflate',
    sha256: crypto.createHash('sha256').update(packed).digest('hex'),
    classifier_sha256: crypto.createHash('sha256').update(classifierText).digest('hex')},
    gsc_count: 8105, characters, models, inverted,
    fallbacks: repertoire.fallbackTags, skipped_references: repertoire.skippedReferences};
  const native = pilot.targets.find(r => r.char === '珌').contours;
  const template = {char: '必', review: 'reviewed_pass', source: pilot.source,
    native: pilot.source.native_contour_indices.map(i => native[i])};
  const accepted = fs.readFileSync(`${ROOT}/data/reviewed/珌.json`);
  if (crypto.createHash('sha256').update(accepted).digest('hex') !== pilot.source.template_sha256)
    throw Error('Accepted 珌 template changed; regenerate and review the transfer input');
  const templateFile = `${ROOT}/data/components/必.json`;
  if (!catalogOnly && fs.existsSync(templateFile) && JSON.stringify(JSON.parse(fs.readFileSync(templateFile, 'utf8'))) !== JSON.stringify(template))
    throw Error('Existing 必 template differs; preserve it before updating');
  if (!catalogOnly) write(templateFile, template);
  write(`${ROOT}/data/catalog.json`, data);
  console.log(JSON.stringify({gsc: 8105, with_regressions: Object.keys(characters).length, models: Object.keys(models).length, components: Object.keys(inverted).length}));
}

const char = process.argv.includes('--char') ? process.argv[process.argv.indexOf('--char') + 1] : null;
if (char) {
  const data = extractGlyph(loadFonts(`${ROOT}/vendor/wenjin/ttf`), char);
  write(`${ROOT}/data/font-inputs/${char.codePointAt(0).toString(16)}.json`, data);
  console.log(JSON.stringify(data));
} else catalog();
