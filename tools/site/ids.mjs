// Map written stroke indices to IDS operands, retaining interleaved pen order.
// In an order record, zero consumes the remainder of a single operand.
export function ordered(parts, order, ch) {
  if (order == null) return parts.flat();
  parts = parts.map((p) => [...p]);
  const strokes = [];
  for (const item of order) {
    const { index, strokes: count } = item;
    if (!Number.isInteger(index) || index < 0 || index >= parts.length)
      throw Error(`Invalid order index in ${ch}`);
    if (!Number.isInteger(count) || count < 0 || count > parts[index].length)
      throw Error(`Invalid order stroke count in ${ch}`);
    const take = count === 0 ? parts[index].length : count;
    strokes.push(...parts[index].slice(0, take));
    parts[index] = parts[index].slice(take);
  }
  if (parts.some((p) => p.length)) throw Error(`Order omits strokes in ${ch}`);
  return strokes;
}

export class Ownership {
  constructor(catalog) {
    this.models = catalog.models ?? {};
    this.characters = catalog.characters;
    this.leafCache = new Map();
    this.ownedCache = new Map();
    this.active = new Set();
  }

  // A leaf occurrence records the feature, original component and its local index.
  leaf(id) {
    if (this.leafCache.has(id)) return this.leafCache.get(id);
    if (this.active.has(id)) throw Error(`Cyclic reference involving ${id}`);
    const glyph = this.models[id]?.glyph;
    if (!glyph) throw Error(`Missing component ${id}`);
    this.active.add(id);
    let out;
    try {
      if (glyph.type === "basic_component") {
        out = glyph.strokes.map((s, i) => [s.feature, id, i]);
      } else if (glyph.type === "identity") {
        out = this.leaf(glyph.source);
      } else if (glyph.type === "derived_component") {
        const base = this.leaf(glyph.source);
        out = [];
        for (let i = 0; i < glyph.strokes.length; i++) {
          const s = glyph.strokes[i];
          if (s.feature !== "reference") {
            out.push([s.feature, id, i]);
            continue;
          }
          // Upstream skips out-of-range references; mirror it so the result matches catalog `sequence`.
          if (
            !Number.isInteger(s.index) ||
            s.index < 0 ||
            s.index >= base.length
          )
            continue;
          out.push(base[s.index]);
        }
      } else if (
        glyph.type === "compound" ||
        glyph.type === "spliced_component"
      ) {
        out = ordered(
          glyph.operandList.map((o) => this.leaf(o)),
          glyph.order,
          id,
        );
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
    if (!this.ownedCache.has(id))
      this.ownedCache.set(
        id,
        this.leaf(id).map(([f, l, i]) => [f, l, i, id]),
      );
    return this.ownedCache.get(id);
  }

  // Opening ancestors only preserves all siblings as intact operands.
  parts(ch, open = []) {
    const entry = this.characters[ch];
    const glyph = this.models[ch]?.glyph;
    if (!entry || !glyph) throw Error(`Missing character ${ch}`);
    // Validate the graph before recursing into opened subtrees.
    this.leaf(ch);
    const isCompound = (g) =>
      g.type === "compound" || g.type === "spliced_component";
    const opened = new Set(
      open.flatMap((p) =>
        p.slice(1).map((_, k) => p.slice(0, k + 1).join(".")),
      ),
    );
    const rowsOf = (id, at) => {
      const g = this.models[id]?.glyph;
      return isCompound(g) && opened.has(at)
        ? ordered(
            g.operandList.map((o, i) => rowsOf(o, `${at}.${i}`)),
            g.order,
            id,
          )
        : this.owned(id);
    };
    let rows;
    if (isCompound(glyph)) {
      rows = ordered(
        glyph.operandList.map((o, i) => rowsOf(o, String(i))),
        glyph.order,
        ch,
      );
    } else {
      rows = this.leaf(ch).map(([f, l, i]) => [f, l, i, ch]);
    }
    if (
      JSON.stringify(rows.map(([f, l, i]) => [f, l, i])) !==
      JSON.stringify(entry.sequence)
    ) {
      throw Error(`Stroke expansion of ${ch} differs from catalog sequence`);
    }
    return rows.map((r) => r[3]);
  }
}
