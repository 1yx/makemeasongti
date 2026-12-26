// Unihan selects a radical. The IDS tree determines whether and where it is visible.
export const numberOfKey = (key) => Number(key.split("-")[0]);

// Only the first kRSUnicode assignment determines membership. The suffix -0
// keeps the simplified form separate from the unmarked Kangxi radical.
export function assignments(text, characters) {
  const radicalOf = new Map(),
    restOf = new Map(),
    keys = new Map(),
    marked = new Set(),
    unifiedOf = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const [cp, field, value] = line.split("\t");
    if (field !== "kRSUnicode") continue;
    if (!/^U\+[0-9A-F]{4,6}$/.test(cp))
      throw Error(`Invalid code point: ` + cp);
    const ch = String.fromCodePoint(parseInt(cp.slice(2), 16));
    if (!characters.has(ch)) continue;
    const first = value?.trim().split(/\s+/)[0];
    const match = /^(\d+)('{0,3})\.(-?\d+)$/.exec(first ?? "");
    if (!match || !Number(match[1]) || Number(match[1]) > 214 || keys.has(ch))
      throw Error(`Invalid or duplicate kRSUnicode for ` + ch);
    const r = Number(match[1]);
    radicalOf.set(ch, r);
    restOf.set(ch, Number(match[3]));
    keys.set(ch, String(r) + (match[2] ? "-0" : ""));
    if (match[2]) marked.add(ch);
    unifiedOf.set(r, String.fromCodePoint(0x2f00 + r - 1).normalize("NFKC"));
  }
  for (const ch of characters)
    if (!keys.has(ch)) throw Error(`Missing kRSUnicode for ` + ch);
  return { radicalOf, restOf, keys, marked, unifiedOf };
}
// Unambiguous components, including private-use positional variants.
const VARIANTS = {
  氵: 85,
  扌: 64,
  忄: 61,
  钅: 167,
  纟: 120,
  讠: 149,
  灬: 86,
  亻: 9,
  艹: 140,
  辶: 162,
  "\uE09E": 118,
  "\uE0C6": 157,
  犭: 94,
  饣: 184,
  衤: 145,
  礻: 113,
  罒: 122,
  冫: 15,
  刂: 18,
  攵: 66,
  宀: 40,
  亠: 8,
  匚: 22,
  匸: 23,
  冂: 13,
  囗: 31,
  凵: 17,
  厂: 27,
  夂: 34,
  夊: 35,
  疒: 104,
  卩: 26,
  厶: 28,
  廴: 54,
  廾: 55,
  彡: 59,
  彐: 58,
  隹: 172,
  殳: 79,
  見: 147,
  糹: 120,
  訁: 149,
  釒: 167,
  烏: 196,
  魚: 195,
  馬: 187,
  車: 159,
  門: 169,
  頁: 181,
  風: 182,
  飛: 183,
  食: 184,
  香: 186,
  首: 185,
  "\uE0D2": 130,
  "\uE0C8": 159,
  "\uE09A": 167,
  "\uE43E": 167,
  "\uE43D": 9,
  "\uE0E3": 9,
};

// Presentation equivalence within a radical, never a membership override.
const LABELS = {
  "\uE09E": "⺮",
  "\uE0C6": "⻊",
  "\uE0C8": "车",
  "\uE09A": "钅",
  "\uE43E": "钅",
  "\uE43D": "人",
  "\uE0E3": "人",
  "\uE0D2": "月",
  車: "车",
  貝: "贝",
  門: "门",
  馬: "马",
  魚: "鱼",
  鳥: "鸟",
  見: "见",
  風: "风",
  飛: "飞",
  長: "长",
  頁: "页",
  韋: "韦",
  麥: "麦",
  黃: "黄",
  齒: "齿",
  龍: "龙",
  龜: "龟",
  烏: "乌",
  齊: "齐",
  鹵: "卤",
  糹: "纟",
  訁: "讠",
  釒: "钅",
  巛: "川",
  戶: "户",
  襾: "西",
  覀: "西",
  靑: "青",
};
const labelOf = (id) => LABELS[id] ?? id;

// Additional top-level shapes only for radicals with a single form.
const TOP_VARIANTS = new Map(
  [
    [4, "㇒"],
    [5, "㇆乚乛"],
    [15, "\uE00D"],
    [16, "\uE0D6"],
    [21, "\uE011"],
    [23, "匚"],
    [25, "\uE018"],
    [26, "㔾"],
    [27, "\uE024"],
    [35, "夂"],
    [37, "\uE043"],
    [42, "\uE03E"],
    [43, "\uE03F"],
    [49, "巳"],
    [58, "彑\uE432"],
    [71, "旡"],
    [73, "日"],
    [74, "\uE0D2"],
    [75, "朩"],
    [80, "母"],
    [83, "民"],
    [87, "爫"],
    [93, "牜"],
    [96, "王玨"],
    [101, "\uE08C"],
    [102, "申"],
    [103, "\uE091"],
    [123, "\uE093\uE042"],
    [125, "耂"],
    [135, "\uE0C2"],
    [146, "覀"],
    [160, "\uE0C9"],
    [167, "\uE0CF"],
    [173, "\uE0D0"],
    [197, "卤"],
    [198, "\uE838"],
  ].map(([r, ids]) => [r, new Set(ids)]),
);

export class RadicalForms {
  constructor(
    catalog,
    { radicalOf, unifiedOf, restOf = new Map(), marked = new Set() } = {},
  ) {
    this.models = catalog.models ?? {};
    this.characters = catalog.characters ?? {};
    this.radicalOf = radicalOf;
    this.unifiedOf = unifiedOf;
    this.restOf = restOf;
    this.marked = marked;
  }

  // Zero residual strokes alone do not make an alternate character the radical itself.
  isRadicalChar(ch, r) {
    if (this.radicalOf.get(ch) !== r || this.restOf.get(ch) !== 0) return false;
    const unified = this.unifiedOf.get(r);
    return ch === unified || this.marked.has(ch) || !this.characters[unified];
  }

  isRadicalForm(id, r, operator, index) {
    if (id === "阝")
      return r === (operator === "⿰" && index === 1 ? 163 : 170);
    if (VARIANTS[id] !== undefined) return VARIANTS[id] === r;
    if (r === 130 && (id === "月" || id === "\uE0D2")) return true;
    return id === this.unifiedOf.get(r) || this.isRadicalChar(id, r);
  }

  // Expand all occurrences of the same component at its shallowest level.
  locate(ch, r) {
    if (this.isRadicalChar(ch, r))
      return { id: ch, label: labelOf(ch), pos: "self", depth: 0, paths: [] };
    const found = [];
    const walk = (glyph, depth, path) => {
      const ops = glyph?.operandList || [];
      for (const [i, o] of ops.entries()) {
        if (this.isRadicalForm(o, r, glyph.operator, i))
          found.push({
            id: o,
            pos: `${glyph.operator}${i}`,
            depth,
            order: i,
            path: [...path, i],
          });
        walk(this.models[o]?.glyph, depth + 1, [...path, i]);
      }
    };
    walk(this.models[ch]?.glyph, 1, []);
    if (!found.length)
      return { id: null, label: null, pos: "fallback", depth: -1, paths: [] };
    found.sort((a, b) => a.depth - b.depth || a.order - b.order);
    const best = found[0];

    const paths =
      best.depth > 1
        ? found
            .filter((f) => f.depth === best.depth && f.id === best.id)
            .map((f) => f.path)
        : [];
    return {
      id: best.id,
      label: labelOf(best.id),
      pos: best.depth === 1 ? best.pos : "nested",
      depth: best.depth,
      paths,
    };
  }

  locateVariant(ch, r) {
    const glyph = this.models[ch]?.glyph;
    const ops = glyph?.operandList ?? [];
    const variants = TOP_VARIANTS.get(r);
    if (!variants || !ops.some((o) => variants.has(o))) return null;
    const ids = [
      ...new Set(
        ops.filter(
          (o, i) =>
            variants.has(o) || this.isRadicalForm(o, r, glyph.operator, i),
        ),
      ),
    ];
    return {
      id: ids[0],
      ids,
      label: labelOf(ids[0]),
      pos: glyph.operator + ops.indexOf(ids[0]),
      depth: 1,
      variant: true,
    };
  }

  // A split radical must retain every constituent exactly once, in the same
  // order and in distinct branches. A compound may have other parts between them.
  locateSplit(ch, r) {
    const root = this.models[ch]?.glyph;
    const id = this.unifiedOf.get(r);
    const model = this.models[id]?.glyph;
    const pieces = model?.operandList ?? [];
    if (
      !root?.operandList ||
      pieces.length < 2 ||
      new Set(pieces).size !== pieces.length
    )
      return null;
    const hits = new Map(pieces.map((o) => [o, []]));
    const visit = (node, path) => {
      node?.operandList?.forEach((o, i) => {
        const next = [...path, i];
        hits.get(o)?.push(next);
        visit(this.models[o]?.glyph, next);
      });
    };
    visit(root, []);
    if (pieces.some((o) => hits.get(o).length !== 1)) return null;
    const paths = pieces.map((o) => hits.get(o)[0]);
    if (paths.some((p, i) => i && p[0] <= paths[i - 1][0])) return null;
    const depth = Math.max(...paths.map((p) => p.length));
    return {
      id,
      ids: pieces,
      label: labelOf(id),
      pos: depth > 1 ? "nested" : root.operator + paths[0][0],
      depth,
      paths: depth > 1 ? paths : [],
      variant: true,
    };
  }

  // An unresolved member can inherit a single form, never choose between forms.
  classify(chars, r) {
    const results = new Map(chars.map((ch) => [ch, this.locate(ch, r)]));
    const labels = new Set(
      [...results.values()].filter((x) => x.id !== null).map((x) => x.label),
    );
    const single = labels.size <= 1;
    let label = single ? ([...labels][0] ?? null) : null;
    if (single) {
      if (!label)
        for (const ch of chars)
          if (this.isRadicalChar(ch, r)) {
            label = labelOf(ch);
            break;
          }
      label ??= labelOf(this.unifiedOf.get(r) ?? "?");
      for (const [ch, x] of results) {
        if (x.id === null)
          results.set(
            ch,
            this.locateSplit(ch, r) ?? this.locateVariant(ch, r) ?? x,
          );
        else if (x.depth === 1) results.set(ch, this.locateVariant(ch, r) ?? x);
      }
    }
    return { single, label, results };
  }
}
