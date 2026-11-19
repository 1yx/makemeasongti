// hanzi-chai 字库选择与符号化笔顺展开（repertoire.py 的 JS 移植，无字体几何）。
import zlib from 'node:zlib';

function memoize(fn) {
  const cache = new Map();
  return function (arg) {
    if (cache.has(arg)) return cache.get(arg);
    const v = fn.call(this, arg);
    cache.set(arg, v);
    return v;
  };
}

export class Repertoire {
  constructor(packed) {
    const rows = JSON.parse(zlib.inflateSync(packed));
    this.db = new Map(rows.map(r => [String.fromCodePoint(r.unicode), r]));
    if (rows.length !== this.db.size) throw Error('Duplicate codepoints');
    this.fallbackTags = {};
    this.skippedReferences = {};
    this.active = new Set();
  }

  // Python lru_cache 语义：按字符记忆
  selected = memoize(function (ch) {
    if (!this.db.has(ch)) throw Error(`Missing character ${ch}`);
    const glyphs = this.db.get(ch).glyphs;
    for (let i = 0; i < glyphs.length; i++) {
      const glyph = glyphs[i];
      if (!glyph.tags || !glyph.tags.length || glyph.tags.includes('G')) return [i, glyph];
    }
    if (!glyphs.length) throw Error(`No glyph for ${ch}`);
    const priority = ['G', 'H', 'T', 'J', 'K', 'N', 'V', 'M', 'S', 'B', 'U'];
    // Python min((...), default=0)：仅空序列用默认 0，不要混入计算
    const score = tags => {
      const idxs = (tags || []).map(t => {const i = priority.indexOf(t); return i >= 0 ? i : -1;});
      return idxs.length ? Math.min(...idxs) : 0;
    };
    let best = 0;
    for (let i = 1; i < glyphs.length; i++) if (score(glyphs[i].tags) < score(glyphs[best].tags)) best = i;
    this.fallbackTags[ch] = {glyph_index: best, tags: glyphs[best].tags || []};
    return [best, glyphs[best]];
  });

  expand = memoize(function (ch) {
    if (this.active.has(ch)) throw Error(`Cyclic reference involving ${ch}`);
    this.active.add(ch);
    try {
      const [, glyph] = this.selected(ch);
      const kind = glyph.type;
      let strokes;
      if (kind === 'basic_component') {
        strokes = glyph.strokes.map((s, i) => [s.feature, ch, i]);
      } else if (kind === 'identity' || kind === 'derived_component') {
        const base = this.expand(glyph.source);
        if (kind === 'identity') {
          strokes = [...base];
        } else {
          strokes = [];
          for (let i = 0; i < glyph.strokes.length; i++) {
            const s = glyph.strokes[i];
            if (s.feature !== 'reference') {
              strokes.push([s.feature, ch, i]);
              continue;
            }
            const index = s.index;
            if (!Number.isInteger(index) || index < 0 || index >= base.length) {
              // 上游故意跳过越界引用；保留证据
              (this.skippedReferences[ch] ||= []).push({stroke_index: i, source: glyph.source, source_index: index, source_count: base.length});
              continue;
            }
            strokes.push(base[index]);
          }
        }
      } else if (kind === 'compound' || kind === 'spliced_component') {
        const parts = glyph.operandList.map(p => [...this.expand(p)]);
        strokes = Repertoire.order(parts, glyph.order, ch);
      } else {
        throw Error(`Unknown glyph type ${kind}`);
      }
      if (!strokes.length) throw Error(`Empty stroke sequence for ${ch}`);
      return strokes;
    } finally {
      this.active.delete(ch);
    }
  });

  static order(parts, order, ch) {
    if (order == null) return parts.flat();
    parts = parts.map(p => [...p]);
    const strokes = [];
    for (const item of order) {
      const {index, strokes: count} = item;
      if (!Number.isInteger(index) || index < 0 || index >= parts.length) throw Error(`Invalid order index in ${ch}`);
      if (!Number.isInteger(count) || count < 0 || count > parts[index].length) throw Error(`Invalid order stroke count in ${ch}`);
      const take = count === 0 ? parts[index].length : count;
      strokes.push(...parts[index].slice(0, take));
      parts[index] = parts[index].slice(take);
    }
    if (parts.some(p => p.length)) throw Error(`Order omits strokes in ${ch}`);
    return strokes;
  }

  dependencies(ch) {
    const [, glyph] = this.selected(ch);
    if (glyph.type === 'identity' || glyph.type === 'derived_component') return [glyph.source];
    return glyph.operandList || [];
  }

  closure(ch, seen = new Set()) {
    if (!seen.has(ch)) {
      seen.add(ch);
      for (const child of this.dependencies(ch)) this.closure(child, seen);
    }
    return seen;
  }
}
