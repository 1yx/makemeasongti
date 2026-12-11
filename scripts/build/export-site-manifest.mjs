// Export the manifest chinese-typing-practice.com reads for its /radicals/ pages.
// Site contract: src/lib/radicals/manifest.ts in that repo (radical-pages design D3).
//   node scripts/build/export-site-manifest.mjs           write build/site-manifest.json
//   node scripts/build/export-site-manifest.mjs --check   exit 1 when the file is stale
// Inputs: build/gsc_tier_{1,2,3}.txt, data/catalog.json, data/auto-status.json. Output only;
// nothing here is part of algorithmHash, so exporting never marks candidates stale.
// Re-run after assemble.mjs: the site refuses a manifest whose fingerprint differs from the release.
//
// parts[i] is the id of the top-level operand owning stroke i (for a ⿰ character the left operand is
// the radical). catalog `sequence` cannot be used directly: it labels strokes with leaf components
// (扌 is E413 plus 提), which would leave highlighted radicals missing strokes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {Repertoire} from '../../app/lib/repertoire.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const OUTPUT = 'build/site-manifest.json';
export const SCHEMA = 1;
// The 20 radicals the site lists (data/radicals/radicals.json) plus the rest of the tier-1 top 20 by
// Kangxi radical. \uE0C6 is the left form of 足, \uE09E the bamboo top, 灬 the four-dot bottom form of 火 (its own page; the 火 page only lists characters whose top-level operand is 火).
export const DEFAULT_COMPONENTS = ['氵','木','口','扌','钅','亻','王','纟','土','讠','忄','月','女','虫','石','火','鱼','\uE0C6','犭','山','艹','辶','日','贝','宀','\uE09E','灬'];
// A component cut from a character is recentred and scaled to fill TARGET in the 1024 em box.
export const TARGET = 896;
export const MAX_SCALE = 2;
const NUMBER = /-?\d*\.?\d+(?:e[+-]?\d+)?/gi;

const round = (v, d) => { const k = 10 ** d; return Math.round(v * k) / k; };

// Stroke ownership per the hanzi-chai decomposition in catalog.models.
export class Ownership {
  constructor(catalog) {
    this.models = catalog.models ?? {};
    this.characters = catalog.characters;
    this.leafCache = new Map();
    this.ownedCache = new Map();
    this.active = new Set();
  }

  // Same expansion as Repertoire.expand, read from catalog.models: [feature, leaf component owning the stroke, index]
  leaf(id) {
    if (this.leafCache.has(id)) return this.leafCache.get(id);
    if (this.active.has(id)) throw Error(`Cyclic reference involving ${id}`);
    const glyph = this.models[id]?.glyph;
    if (!glyph) throw Error(`Missing component ${id}`);
    this.active.add(id);
    let out;
    try {
      if (glyph.type === 'basic_component') {
        out = glyph.strokes.map((s, i) => [s.feature, id, i]);
      } else if (glyph.type === 'identity') {
        out = this.leaf(glyph.source);
      } else if (glyph.type === 'derived_component') {
        const base = this.leaf(glyph.source);
        out = [];
        for (let i = 0; i < glyph.strokes.length; i++) {
          const s = glyph.strokes[i];
          if (s.feature !== 'reference') { out.push([s.feature, id, i]); continue; }
          // Upstream skips out-of-range references; mirror it so the result matches catalog `sequence`.
          if (!Number.isInteger(s.index) || s.index < 0 || s.index >= base.length) continue;
          out.push(base[s.index]);
        }
      } else if (glyph.type === 'compound' || glyph.type === 'spliced_component') {
        out = Repertoire.order(glyph.operandList.map(o => this.leaf(o)), glyph.order, id);
      } else {
        throw Error(`Unknown glyph type ${glyph.type}`);
      }
    } finally {
      this.active.delete(id);
    }
    if (!out.length) throw Error(`Empty stroke sequence for ${id}`);
    this.leafCache.set(id, out);
    return out;
  }

  // Every stroke of id attributed to id itself.
  owned(id) {
    if (!this.ownedCache.has(id)) this.ownedCache.set(id, this.leaf(id).map(([f, l, i]) => [f, l, i, id]));
    return this.ownedCache.get(id);
  }

  // parts for one character; aborts if the expansion disagrees with the catalog sequence.
  parts(ch) {
    const entry = this.characters[ch];
    const glyph = this.models[ch]?.glyph;
    if (!entry || !glyph) throw Error(`Missing character ${ch}`);
    let rows;
    if (glyph.type === 'compound' || glyph.type === 'spliced_component') {
      rows = Repertoire.order(glyph.operandList.map(o => this.owned(o)), glyph.order, ch);
    } else {
      rows = this.leaf(ch).map(([f, l, i]) => [f, l, i, ch]);
    }
    if (JSON.stringify(rows.map(([f, l, i]) => [f, l, i])) !== JSON.stringify(entry.sequence)) {
      throw Error(`Stroke expansion of ${ch} differs from catalog sequence`);
    }
    return rows.map(r => r[3]);
  }
}

export function readRelease(dir = root) {
  const out = [];
  for (const tier of [1, 2, 3]) {
    const file = `build/gsc_tier_${tier}.txt`;
    fs.readFileSync(path.join(dir, file), 'utf8').split('\n').forEach((line, i) => {
      if (!line.trim()) return;
      const g = JSON.parse(line);
      if (g.medians.length !== g.strokes.length) throw Error(`${file}:${i + 1} medians and strokes differ`);
      out.push({tier, char: g.char, strokes: g.strokes, medians: g.medians});
    });
  }
  return out;
}

// Same algorithms as the site: glyph hash over {char, strokes, medians}, release fingerprint over
// code-point-sorted "char hash" lines.
export const glyphHash = g => crypto.createHash('sha256').update(JSON.stringify({char: g.char, strokes: g.strokes, medians: g.medians})).digest('hex');
const byCodePoints = (a, b) => {
  const pa = [...a].map(c => c.codePointAt(0));
  const pb = [...b].map(c => c.codePointAt(0));
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return pa.length - pb.length;
};
export function releaseFingerprint(list) {
  const lines = [...list].sort((a, b) => byCodePoints(a.char, b.char)).map(g => `${g.char} ${glyphHash(g)}`);
  return crypto.createHash('sha256').update(lines.join('\n')).digest('hex');
}

// [x0, y0, x1, y1] over path coordinates. Release paths use absolute M/L/Q/C/Z only, so numbers come in (x, y) pairs.
export function pathBBox(strokes) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const d of strokes) {
    const n = (d.match(NUMBER) || []).map(Number);
    for (let i = 0; i + 1 < n.length; i += 2) {
      box[0] = Math.min(box[0], n[i]); box[2] = Math.max(box[2], n[i]);
      box[1] = Math.min(box[1], n[i + 1]); box[3] = Math.max(box[3], n[i + 1]);
    }
  }
  return box;
}

// Recentre the component on `to` (the source glyph centre) and scale it uniformly into TARGET.
// Scaling an outline is rendering it at a larger size, so the shape stays the font's own.
export function normalize(strokes, medians, to) {
  const box = pathBBox(strokes);
  const from = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const scale = Math.min(MAX_SCALE, TARGET / (box[2] - box[0]), TARGET / (box[3] - box[1]));
  const fx = x => to[0] + scale * (x - from[0]);
  const fy = y => to[1] + scale * (y - from[1]);
  return {
    scale,
    from,
    to,
    strokes: strokes.map(d => { let i = 0; return d.replace(NUMBER, m => round(i++ % 2 === 0 ? fx(Number(m)) : fy(Number(m)), 3)); }),
    medians: medians.map(m => m.map(([x, y]) => [round(fx(x), 1), round(fy(y), 1)])),
  };
}

// Source preference: human-reviewed, then fewest strokes, then lower tier and code point.
export function pickSource(id, candidates) {
  const ranked = [...candidates].sort((a, b) => (b.reviewed - a.reviewed) || (a.strokeCount - b.strokeCount) || (a.tier - b.tier) || byCodePoints(a.char, b.char));
  return ranked[0] ?? null;
}

export function buildManifest({components = DEFAULT_COMPONENTS, now = new Date(), dir = root} = {}) {
  const release = readRelease(dir);
  const readAt = p => JSON.parse(fs.readFileSync(path.join(dir, p), 'utf8'));
  const catalog = readAt('data/catalog.json');
  const status = readAt('data/auto-status.json');
  const ownership = new Ownership(catalog);
  const byChar = new Map(release.map(g => [g.char, g]));
  const parts = {};
  for (const g of release) parts[g.char] = ownership.parts(g.char);
  const used = new Map(components.map(id => [id, []]));
  for (const g of release) for (const id of new Set(parts[g.char])) if (used.has(id)) used.get(id).push(g);
  const exported = [];
  const missing = [];
  for (const id of components) {
    const source = pickSource(id, used.get(id).map(g => ({char: g.char, tier: g.tier, strokeCount: g.strokes.length, reviewed: status.rows?.[g.char]?.v === 'reviewed_pass' ? 1 : 0})));
    if (!source) { missing.push(id); continue; }
    const glyph = byChar.get(source.char);
    const numbers = parts[source.char].flatMap((p, i) => p === id ? [i] : []);
    const whole = pathBBox(glyph.strokes);
    const n = normalize(numbers.map(i => glyph.strokes[i]), numbers.map(i => glyph.medians[i]), [(whole[0] + whole[2]) / 2, (whole[1] + whole[3]) / 2]);
    exported.push({
      id,
      source: source.char,
      stroke_numbers: numbers.map(i => i + 1),
      stroke_features: numbers.map(i => catalog.characters[source.char].sequence[i][0]),
      strokes: n.strokes,
      medians: n.medians,
      normalization: {scale: round(n.scale, 4), from: n.from.map(v => round(v, 1)), to: n.to.map(v => round(v, 1))},
    });
  }
  const manifest = {
    schema: SCHEMA,
    generated_at: now.toISOString(),
    release: {accepted: release.length, release_sha256: releaseFingerprint(release)},
    components: exported,
    characters: Object.fromEntries(release.map(g => [g.char, {tier: g.tier, parts: parts[g.char]}])),
  };
  return {manifest, missing};
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const {manifest, missing} = buildManifest();
  const file = path.join(root, OUTPUT);
  const show = c => `${[...c.id].map(x => x.codePointAt(0) >= 0xE000 ? `U+${x.codePointAt(0).toString(16).toUpperCase()}` : x).join('')}←${c.source}(${c.stroke_numbers.length}笔 ×${c.normalization.scale})`;
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    const same = current && JSON.stringify({...current, generated_at: 0}) === JSON.stringify({...manifest, generated_at: 0});
    if (!same) { console.error(`${OUTPUT} 与 build/ 发布文件不一致，请重跑 export-site-manifest.mjs`); process.exit(1); }
    console.log(`${OUTPUT} 与发布文件一致`);
  } else {
    fs.writeFileSync(file, JSON.stringify(manifest) + '\n');
    console.log(`${OUTPUT}: ${manifest.release.accepted} 字，指纹 ${manifest.release.release_sha256.slice(0, 8)}，部件 ${manifest.components.length} 个`);
    console.log(manifest.components.map(show).join('  '));
  }
  if (missing.length) console.warn(`没有已验收样本字的部件：${missing.join(' ')}`);
}
