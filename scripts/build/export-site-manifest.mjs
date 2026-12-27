// Export the manifest chinese-typing-practice.com reads for its /radicals/ pages.
// Site contract: src/lib/radicals/manifest.ts in that repo (radical-pages design D3; radical-membership-by-manifest reads radical／form，不升 schema).
//   node scripts/build/export-site-manifest.mjs           write build/site-manifest.json
//   node scripts/build/export-site-manifest.mjs --check   exit 1 when the file is stale
// Inputs: build/gsc_tier_{1,2,3}.txt, data/catalog.json, data/auto-status.json and the Unihan 18.0 kRSUnicode slice
// (scripts/candidate-inspection/inputs/, read through scripts/candidate-inspection/radical-forms.mjs). Output only;
// nothing here is part of algorithmHash, so exporting never marks candidates stale. Re-run after assemble.mjs: the site
// refuses a manifest whose fingerprint differs from the release.
//
// parts[i] is the id of the top-level operand owning stroke i (for a ⿰ character the left operand is
// the radical). catalog `sequence` cannot be used directly: it labels strokes with leaf components
// (扌 is E413 plus 提), which would leave highlighted radicals missing strokes.
// When the radical sits inside a top-level operand (能: the 月 form is inside the left one), that operand is opened
// along the path to the radical, down to the shallowest layer where the radical shows, and the strokes there belong to
// that layer's operands (厶 and the 月 form); every operand holding the same form at that layer is opened too (弱: both
// 弓), the way 朋 highlights both 月 at the top layer. Other characters keep their top-level parts.
//
// schema 仍是 1，只加字段. characters[char] = {tier, radical, form, pos, parts}. radical is the kRSUnicode key: the Kangxi radical number,
// or "number-0" for its primed (Chinese simplified) form (纟 对 糸 is "120-0" 对 "120"). form is the entry the character
// belongs to: the key itself when the key has a single form, "number-1", "number-2", … when it has several (忄／心),
// null when a multi-form key cannot place it (慕). pos is the radical's slot as a single string from locate/locateVariant:
// IDC + operand index at the top level ("⿰0", "⿱1", "⿺0"; multi-hit chars like 林 keep the first "⿰0"), "nested" when
// the radical sits deeper, "self" for the radical char itself, "fallback" when unlocated. components[] has one entry per form that has accepted characters,
// in (number, form) order; id is the component character of that form, ids every top-level component id the form
// takes (⻊ stays U+E0C6, the bottom 肉 form U+E0D2 belongs to 月), so the site highlights strokes whose part is in ids.
// The locating rules are the ones in scripts/candidate-inspection/radical-forms.mjs, shared with the review grouping script.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {Repertoire} from '../../app/lib/repertoire.mjs';
import {RadicalForms, tablesFromSlice, numberOfKey, SLICE} from '../candidate-inspection/radical-forms.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export {SLICE};
export const OUTPUT = 'build/site-manifest.json';
// schema 不升（2026-12-11 用户定）：radical、form、按写法条目生成的 components 都是加字段，旧读法透明；站点按 form 判成员不靠版本号。
export const SCHEMA = 1;
// A component cut from a character is recentred and scaled to fill TARGET in the 1024 em box.
export const TARGET = 896;
export const MAX_SCALE = 2;
const NUMBER = /-?\d*\.?\d+(?:e[+-]?\d+)?/gi;

// -0 归正：JSON 落盘后 -0 读回来是 0，deepStrictEqual 按 Object.is 区分两者——样本字刷新后中线上出现 -0 时，清单测试「与发布文件同步」会因此失败
const round = (v, d) => { const k = 10 ** d, r = Math.round(v * k) / k; return r === 0 ? 0 : r; };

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
  // open: paths (as locate().paths gives them) to the operands that are the radical further down; the operands on the
  // way there are opened, so the strokes inside belong to that layer's operands instead (能: 厶, 厶, then the 月 form).
  parts(ch, open = []) {
    const entry = this.characters[ch];
    const glyph = this.models[ch]?.glyph;
    if (!entry || !glyph) throw Error(`Missing character ${ch}`);
    const isCompound = g => g.type === 'compound' || g.type === 'spliced_component';
    const opened = new Set(open.flatMap(p => p.slice(1).map((_, k) => p.slice(0, k + 1).join('.'))));
    const rowsOf = (id, at) => {
      const g = this.models[id]?.glyph;
      return isCompound(g) && opened.has(at) ? Repertoire.order(g.operandList.map((o, i) => rowsOf(o, `${at}.${i}`)), g.order, id) : this.owned(id);
    };
    let rows;
    if (isCompound(glyph)) {
      rows = Repertoire.order(glyph.operandList.map((o, i) => rowsOf(o, String(i))), glyph.order, ch);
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

// 部件字的先后：字表里的字在前，私用区的位置变体在后，各自按码点升序。
const isPua = id => [...id].every(c => c.codePointAt(0) >= 0xE000 && c.codePointAt(0) <= 0xF8FF);
const byId = (a, b) => isPua(a) - isPua(b) || byCodePoints(a, b);
const keyOrder = (a, b) => numberOfKey(a) - numberOfKey(b) || (a.length > b.length ? 1 : a.length < b.length ? -1 : 0);

// 归部：一批字的部首键（kRSUnicode 第一个值；切片里没有的字报错，不猜）。
export function radicalKeys(chars, slice = path.join(root, SLICE)) {
  const {keys} = tablesFromSlice(JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json'), 'utf8')), slice);
  return new Map([...chars].map(ch => {
    const key = keys.get(ch);
    if (!key) throw Error(`已验收字 ${ch} 不在 kRSUnicode 切片里（${path.basename(slice)}），无法归部`);
    return [ch, key];
  }));
}

// 按键与写法分组，生成写法条目。只有一种写法的键，条目就是键；多种写法的键，条目为「号-1」「号-2」……（已验收字数降序、
// 部件字码点升序），定位不到的字 form 为 null。条目的 id 是这一种写法的部件字：部首本字在前（竹、足、邑），其次严格规则
// 认出的部件字（字表里的字在前、私用区的在后），然后是部首本字的顶层部件（本字是合体字时整字才高亮得了），最后是变体部件。
// ids 是站点的高亮集合（笔画的 parts 在 ids 里的笔高亮），对认得出的字要恰好高亮它们自己的部首笔画：会多高亮出别的字的
// 非部首笔画的部件不收（贝 的 人 会高亮 负 的头），因此高亮不了的字记进 dropped。认不出的字若自己的部件恰好是变体部件
// （天、王），会被整字高亮——变体部件作高亮集合的自然结果。
// members 是这一种写法里可以高亮的字：{char, numbers: 这个字里属于该写法的笔序（0 起）, canonical: 高亮的是不是条目的 id}。
// 藏在下一层的字认得出、归条目，parts 拆到那一层（buildManifest 按 locate 的 paths 拆）后照常高亮，同一层同写法的几处一起高亮
// （弱 的两个弓）；单一种写法的键里整字与认不出的字同样归条目。
// 返回 {entries, formOf, posOf, dropped}，entries 按键（号升序，不带撇号的在前）、写法序号排列。
export function formEntries(byKey, parts, forms, classified = new Map()) {
  const entries = [], formOf = new Map(), posOf = new Map(), dropped = [];
  for (const key of [...byKey.keys()].sort(keyOrder)) {
    const chars = byKey.get(key), r = numberOfKey(key);
    const {single, label, results} = classified.get(key) ?? forms.classify(chars, r);
    // 每种写法一组：chars 是这一种写法的全部已验收字（编号按字数），members 是定位到顶层、可以高亮的字
    const groups = new Map();
    for (const ch of chars) {
      const x = results.get(ch);
      posOf.set(ch, x.pos);
      if (single) formOf.set(ch, key);
      if (x.id === null) continue;
      const l = single ? label : x.label;
      if (!groups.has(l)) groups.set(l, {label: l, chars: [], self: [], strict: new Set(), variant: new Set(), operands: new Set(), members: []});
      const g = groups.get(l);
      g.chars.push(ch);
      // 只收认得出的部件：本字整字；顶层的按定位到的写法；藏在下一层的，parts 已拆到那一层，笔落在定位到的写法上
      const matched = x.pos === 'self' ? null : x.variant ? x.ids : [x.id];
      const numbers = parts[ch].flatMap((p, i) => (matched === null || matched.includes(p)) ? [i] : []);
      if (!numbers.length) continue;
      g.members.push({char: ch, numbers, self: x.pos === 'self'});
      if (x.pos === 'self') { g.self.push(ch); for (const p of new Set(parts[ch])) g.operands.add(p); }
      else for (const id of new Set(parts[ch].filter(p => matched.includes(p)))) (x.variant ? g.variant : g.strict).add(id);
    }
    const candidates = g => [...new Set([...g.self, ...[...g.strict].sort(byId), ...[...g.operands].sort(byId), ...[...g.variant].sort(byId)])];
    const list = [...groups.values()];
    if (!single) list.sort((a, b) => b.chars.length - a.chars.length || byId(candidates(a)[0] ?? forms.unifiedOf.get(r), candidates(b)[0] ?? forms.unifiedOf.get(r)));
    // 一个字都认不出的键也有条目（没有样本字，导出时报告缺失）
    if (single && !list.length) list.push({label, chars: [], self: [], strict: new Set(), variant: new Set(), operands: new Set(), members: []});
    list.forEach((g, i) => {
      // ids 恰好高亮每个认得出的字自己的部首笔画：成员除自己的部首笔画外一笔都不能多——会多高亮的部件不收。
      // 认不出的字（整字）不参与：它们的部首笔画本来就说不上，
      // 若自己的部件恰好是本键的变体部件（天、王），会被整字高亮，这是变体部件作高亮集合的自然结果。
      const own = new Map(g.members.map(m => [m.char, m.numbers]));
      const harm = new Map();
      for (const ch of g.chars) parts[ch].forEach((p, i) => { if (!(own.get(ch) ?? []).includes(i)) harm.set(p, (harm.get(p) ?? 0) + 1); });
      // 部首本字的各个操作数须同时安全。若一部分会误亮邻笔，不能只留下另一半。
      const whole = [...g.operands].every(id => !harm.has(id));
      const ids = candidates(g).filter(id => !harm.has(id) &&
        (whole || !g.operands.has(id) || g.strict.has(id) || g.variant.has(id)));
      const form = single ? key : `${r}-${i + 1}`;
      for (const ch of g.chars) formOf.set(ch, form);
      const members = [];
      for (const m of g.members) {
        const numbers = m.numbers.filter(i => ids.includes(parts[m.char][i]));
        // 部首本字要么整字高亮，要么不高亮（只高亮一半等于声称另一半不是部首）
        if (!numbers.length || (m.self && numbers.length !== parts[m.char].length)) { dropped.push(`${form}←${m.char}`); continue; }
        members.push({char: m.char, numbers, self: m.self, canonical: m.self || numbers.every(i => parts[m.char][i] === ids[0])});
      }
      entries.push({radical: key, form, label: g.label, ids, members});
    });
  }
  return {entries, formOf, posOf, dropped};
}

// dir is the project root the inputs are read from; slice lets a test hand in a doctored copy of the kRSUnicode slice.
export function buildManifest({now = new Date(), dir = root, slice = path.join(dir, SLICE)} = {}) {
  const release = readRelease(dir).sort((a, b) => byCodePoints(a.char, b.char));
  const readAt = p => JSON.parse(fs.readFileSync(path.join(dir, p), 'utf8'));
  const catalog = readAt('data/catalog.json');
  const status = readAt('data/auto-status.json');
  const ownership = new Ownership(catalog);
  const tables = tablesFromSlice(catalog, slice);
  const forms = new RadicalForms(catalog, tables);
  const byChar = new Map(release.map(g => [g.char, g]));
  if (byChar.size !== release.length) throw Error('发布字表含重复字');
  // 归部与写法条目
  const byKey = new Map();
  for (const g of release) {
    const key = tables.keys.get(g.char);
    if (!key) throw Error(`已验收字 ${g.char} 不在 kRSUnicode 切片里（${path.basename(slice)}），无法归部`);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(g.char);
  }
  // 部首藏在某个顶层部件里的字（能 的月形、质 的 贝）：按定位给的路径把藏着它的部件拆到那一层，笔才归属得到部首，站点高亮得了
  const parts = {};
  const classified = new Map();
  for (const [key, chars] of byKey) {
    const group = forms.classify(chars, numberOfKey(key));
    classified.set(key, group);
    for (const ch of chars) {
      parts[ch] = ownership.parts(ch, group.results.get(ch).paths);
      if (parts[ch].length !== byChar.get(ch).strokes.length) throw Error(`${ch} 的逐笔归属与发布笔数不一致`);
    }
  }
  const {entries, formOf, posOf, dropped} = formEntries(byKey, parts, forms, classified);
  // 部件字形：样本字先挑高亮的是条目 id（部首本字或通行写法）的字，没有再放宽到变体部件；挑法沿用（人工验收字，其次笔数少、级别低、码点小）。
  const exported = [];
  const missing = [];
  const fromVariant = [];
  // 只挑高亮恰好是一个部首的字作样本：林、朋、弱 高亮出两个 木、月、弓，切出来是两个部首；部首本字整字自采
  const oneRadical = m => {
    if (m.self) return true;
    const own = parts[m.char][m.numbers[0]];
    return m.numbers.every(i => parts[m.char][i] === own) && m.numbers.length === ownership.leaf(own).length;
  };
  for (const e of entries) {
    const info = m => ({char: m.char, tier: byChar.get(m.char).tier, strokeCount: byChar.get(m.char).strokes.length, reviewed: status.rows?.[m.char]?.v === 'reviewed_pass' ? 1 : 0});
    const single = e.members.filter(oneRadical);
    const canonical = single.filter(m => m.canonical);
    const member = pickSource(e.ids[0], canonical.map(info)) ?? pickSource(e.ids[0], single.map(info));
    if (!member) { missing.push(e.form); continue; }
    const m = e.members.find(x => x.char === member.char);
    if (!m.canonical) fromVariant.push(`${e.form}←${m.char}`);
    const glyph = byChar.get(m.char);
    const numbers = m.numbers;
    // 样本字的笔序与归属自洽：这些笔的部件都是本条目可高亮的部件
    if (!numbers.length || numbers.some(i => !e.ids.includes(parts[m.char][i]))) throw Error(`条目 ${e.form}（${e.ids.join(' ')}）的样本字 ${m.char} 的笔序与归属不符`);
    const whole = pathBBox(glyph.strokes);
    const n = normalize(numbers.map(i => glyph.strokes[i]), numbers.map(i => glyph.medians[i]), [(whole[0] + whole[2]) / 2, (whole[1] + whole[3]) / 2]);
    exported.push({
      id: e.ids[0],
      radical: e.radical,
      form: e.form,
      ids: e.ids,
      source: m.char,
      stroke_numbers: numbers.map(i => i + 1),
      stroke_features: numbers.map(i => catalog.characters[m.char].sequence[i][0]),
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
    characters: Object.fromEntries(release.map(g => [g.char, {tier: g.tier, radical: tables.keys.get(g.char), form: formOf.get(g.char) ?? null, pos: posOf.get(g.char), parts: parts[g.char]}])),
  };
  return {manifest, missing, fromVariant, dropped};
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const {manifest, missing, fromVariant, dropped} = buildManifest();
  const file = path.join(root, OUTPUT);
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    const same = current && JSON.stringify({...current, generated_at: 0}) === JSON.stringify({...manifest, generated_at: 0});
    if (!same) { console.error(`${OUTPUT} 与 build/ 发布文件不一致，请重跑 export-site-manifest.mjs`); process.exit(1); }
    console.log(`${OUTPUT} 与发布文件一致`);
  } else {
    fs.writeFileSync(file, JSON.stringify(manifest) + '\n');
    const all = Object.values(manifest.characters);
    const keys = new Set(all.map(c => c.radical)), forms = new Set(all.map(c => c.form).filter(f => f !== null));
    const unplaced = Object.entries(manifest.characters).filter(([, c]) => c.form === null).map(([ch]) => ch);
    console.log(`${OUTPUT}: ${manifest.release.accepted} 字，指纹 ${manifest.release.release_sha256.slice(0, 8)}；部首 ${new Set([...keys].map(numberOfKey)).size} 个号 → ${keys.size} 个键 → ${forms.size} 个写法条目（切出字形 ${manifest.components.length} 个）；定位不到（form 为 null）${unplaced.length} 字：${unplaced.join('') || '无'}`);
    if (fromVariant.length) console.log(`样本字取自变体部件的条目 ${fromVariant.length} 个：${fromVariant.join(' ')}`);
    if (dropped.length) console.log(`认出了写法、但高亮会多带别的字的笔画而没高亮的字 ${dropped.length} 个：${dropped.join(' ')}`);
  }
  if (missing.length) console.warn(`没有已验收样本字的写法条目：${missing.join(' ')}`);
}
