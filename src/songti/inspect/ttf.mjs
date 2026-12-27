// 文津 TTF 轮廓提取（替代 fontTools + NormalPen，零依赖）。
// 输出与原 Python 实现字节级一致：
//  - 坐标格式化复刻 Python str(round(v, 6))（整数保留 .0，-0 保留符号）
//  - 复刻 fontTools glyf.draw 的起点规则：点表左旋使第一个 on-curve 点位于
//    末尾，moveTo(末点)，随后按段消费；隐含中点 = 0.5*(a+b)（先缩放后取中点）
//  - path 字段仅在末尾追加一个 "Z"；contours 数组每项末尾加 " Z"
// 仅支持 simple glyph（三套文津字体无 composite）；遇到即抛错。
import fs from "node:fs";
import crypto from "node:crypto";

class Reader {
  constructor(buf, off = 0) {
    this.b = buf;
    this.p = off;
  }
  u8() {
    return this.b[this.p++];
  }
  i8() {
    return this.b.readInt8(this.p++);
  }
  u16() {
    const v = this.b.readUInt16BE(this.p);
    this.p += 2;
    return v;
  }
  i16() {
    const v = this.b.readInt16BE(this.p);
    this.p += 2;
    return v;
  }
  u32() {
    const v = this.b.readUInt32BE(this.p);
    this.p += 4;
    return v;
  }
}

// cmap (3,10)/(0,4) format 12 优先，其次 (3,1)/(0,3) format 4（同 fontTools getBestCmap）
function readCmap(font, dir) {
  const r = new Reader(font, dir.cmap[0]);
  r.u16();
  const n = r.u16();
  const subs = [];
  for (let i = 0; i < n; i++)
    subs.push({ platform: r.u16(), encoding: r.u16(), offset: r.u32() });
  const priority = [
    [3, 10],
    [0, 6],
    [0, 4],
    [3, 1],
    [0, 3],
    [0, 2],
    [0, 1],
    [0, 0],
  ];
  for (const [pid, eid] of priority) {
    const sub = subs.find((s) => s.platform === pid && s.encoding === eid);
    if (!sub) continue;
    const base = dir.cmap[0] + sub.offset;
    const format = font.readUInt16BE(base);
    const map = new Map();
    if (format === 12) {
      // format(2)+reserved(2)+length(4)+language(4)，nGroups 在 +12，groups 在 +16
      const count = font.readUInt32BE(base + 12);
      for (let g = 0; g < count; g++) {
        const o = base + 16 + 12 * g;
        const start = font.readUInt32BE(o),
          end = font.readUInt32BE(o + 4),
          glyph = font.readUInt32BE(o + 8);
        for (let c = start; c <= end; c++)
          if (glyph + (c - start)) map.set(c, glyph + (c - start));
      }
      return map;
    }
    if (format === 4) {
      const segCountX2 = font.readUInt16BE(base + 6);
      const segCount = segCountX2 >> 1;
      const segBase = base + 14; // endCode 起点；其后 reservedPad(2)+startCode+idDelta+idRangeOffset
      const ends = Array.from({ length: segCount }, (_, i) =>
        font.readUInt16BE(segBase + 2 * i),
      );
      const starts = Array.from({ length: segCount }, (_, i) =>
        font.readUInt16BE(segBase + segCountX2 + 2 + 2 * i),
      );
      const deltas = Array.from({ length: segCount }, (_, i) =>
        font.readUInt16BE(segBase + 2 * segCountX2 + 2 + 2 * i),
      );
      const rangeBase = segBase + 3 * segCountX2 + 2; // idRangeOffset 数组起点
      for (let s = 0; s < segCount; s++) {
        for (let c = starts[s]; c <= ends[s] && c !== 0xffff; c++) {
          let glyph;
          const ro = font.readUInt16BE(rangeBase + 2 * s);
          if (ro === 0) glyph = (c + deltas[s]) & 0xffff;
          else {
            // glyphId 地址 = &idRangeOffset[s] + ro + 2*(c - startCode[s])
            const addr = rangeBase + 2 * s + ro + 2 * (c - starts[s]);
            if (addr + 2 > dir.cmap[0] + dir.cmap[1]) continue;
            glyph = font.readUInt16BE(addr);
            if (glyph) glyph = (glyph + deltas[s]) & 0xffff;
          }
          if (glyph) map.set(c, glyph);
        }
      }
      return map;
    }
  }
  throw Error("No supported cmap subtable");
}

function readGlyfContours(font, dir, glyphIndex, scale) {
  const n = dir.loca[1] / 4; // 三套文津字体均为 long loca
  const r = new Reader(font, dir.loca[0]);
  const offs = Array.from({ length: n }, () => r.u32());
  const s = offs[glyphIndex],
    e = offs[glyphIndex + 1];
  if (e <= s) return [];
  const g = new Reader(font, dir.glyf[0] + s);
  const nc = g.i16();
  if (nc < 0) throw Error("Composite glyph not supported");
  g.p += 8; // xMin yMin xMax yMax
  const endPts = Array.from({ length: nc }, () => g.u16());
  g.p += 2 + g.u16(); // instructionLength + instructions
  // flags
  const numPts = nc ? endPts[nc - 1] + 1 : 0;
  const flags = [];
  while (flags.length < numPts) {
    const f = g.u8();
    flags.push(f);
    if (f & 8) {
      const rep = g.u8();
      for (let i = 0; i < rep; i++) flags.push(f);
    }
  }
  const xs = [];
  for (let i = 0; i < numPts; i++) {
    const f = flags[i];
    if (f & 2) {
      const d = f & 16 ? g.u8() : -g.u8();
      xs.push(d);
    } else if (f & 16) xs.push(0);
    else xs.push(g.i16());
  }
  const ys = [];
  for (let i = 0; i < numPts; i++) {
    const f = flags[i];
    if (f & 4) {
      const d = f & 32 ? g.u8() : -g.u8();
      ys.push(d);
    } else if (f & 32) ys.push(0);
    else ys.push(g.i16());
  }
  let x = 0,
    y = 0;
  const pts = flags.map((f, i) => {
    x += xs[i];
    y += ys[i];
    return { x: x * scale, y: y * scale, on: !!(f & 1) }; // 先缩放（与 TransformPen 一致）
  });
  const contours = [];
  let start = 0;
  for (const end of endPts) {
    contours.push(pts.slice(start, end + 1));
    start = end + 1;
  }
  return contours;
}

const fmtCache = new Map();
function fmt(v) {
  let s = fmtCache.get(v);
  if (s === undefined) {
    const r = Math.round(v * 1e6) / 1e6;
    s = Object.is(r, -0)
      ? "-0.0"
      : Number.isInteger(r)
        ? r.toFixed(1)
        : String(r);
    fmtCache.set(v, s);
  }
  return s;
}

// 复刻 fontTools BasePen._qCurveToOne → "Q cx cy x y"
function emitSegment(terms, control, end) {
  terms.push("Q", fmt(control.x), fmt(control.y), fmt(end.x), fmt(end.y));
}

// 复刻 fontTools glyf.draw 的 simple-glyph 走线
function contourTerms(points) {
  if (!points.some((p) => p.on)) {
    // 全 off-curve：隐含起点 = 最后与第一个 off-curve 的中点
    const first = points[0],
      last = points[points.length - 1];
    const start = { x: 0.5 * (last.x + first.x), y: 0.5 * (last.y + first.y) };
    const walk = [...points, start];
    const terms = ["M", fmt(start.x), fmt(start.y)];
    for (let i = 0; i < walk.length - 1; i++) {
      const c = walk[i],
        nx = walk[i + 1];
      if (i === walk.length - 2) emitSegment(terms, c, nx);
      else
        emitSegment(terms, c, { x: 0.5 * (c.x + nx.x), y: 0.5 * (c.y + nx.y) });
    }
    return terms; // 结束点 = 起点，closePath 不追加 L
  }
  const firstOn = points.findIndex((p) => p.on);
  const contour = [
    ...points.slice(firstOn + 1),
    ...points.slice(0, firstOn + 1),
  ];
  const flags = contour.map((p) => p.on);
  let current = contour[contour.length - 1];
  const terms = ["M", fmt(current.x), fmt(current.y)];
  let rest = contour,
    restFlags = flags;
  while (rest.length) {
    const nextOn = restFlags.indexOf(true) + 1;
    if (nextOn === 1) {
      if (rest.length > 1) {
        terms.push("L", fmt(rest[0].x), fmt(rest[0].y));
        current = rest[0];
      }
    } else {
      const seg = rest.slice(0, nextOn); // off-curves + 末 on-curve
      for (let i = 0; i < seg.length - 2; i++) {
        const c = seg[i],
          n = seg[i + 1];
        emitSegment(terms, c, { x: 0.5 * (c.x + n.x), y: 0.5 * (c.y + n.y) });
      }
      emitSegment(terms, seg[seg.length - 2], seg[seg.length - 1]);
      current = seg[seg.length - 1];
    }
    rest = rest.slice(nextOn);
    restFlags = restFlags.slice(nextOn);
  }
  // closePath：末点 != 起点时补 L（坐标对象引用相等即同一点）
  const startPt = contour[contour.length - 1];
  if (current !== startPt) terms.push("L", fmt(startPt.x), fmt(startPt.y));
  return terms;
}

export function loadFonts(ttfDir) {
  return fs
    .readdirSync(ttfDir)
    .filter((p) => p.endsWith(".ttf"))
    .sort()
    .map((name) => {
      const buf = fs.readFileSync(`${ttfDir}/${name}`);
      const r = new Reader(buf, 4);
      const numTables = r.u16();
      const dir = {};
      for (let i = 0; i < numTables; i++) {
        const off = 12 + 16 * i;
        const tag = buf.toString("latin1", off, off + 4);
        dir[tag] = [buf.readUInt32BE(off + 8), buf.readUInt32BE(off + 12)];
      }
      const head = new Reader(buf, dir.head[0] + 18);
      const unitsPerEm = head.u16();
      const indexToLocFormat = buf.readInt16BE(dir.head[0] + 50);
      if (indexToLocFormat !== 1)
        throw Error(`${name}: expected long loca format`);
      if (dir.loca[1] % 4) throw Error(`${name}: bad loca length`);
      return {
        name,
        buf,
        cmap: readCmap(buf, dir),
        sha256: crypto.createHash("sha256").update(buf).digest("hex"),
        contoursOf: (glyphIndex) =>
          readGlyfContours(buf, dir, glyphIndex, 1024 / unitsPerEm),
      };
    });
}

export function extractGlyph(fonts, char) {
  if ([...char].length !== 1) throw Error("Expected one Unicode scalar");
  const cp = char.codePointAt(0);
  if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff))
    throw Error("Expected one Unicode scalar");
  for (const { name, cmap, sha256, contoursOf } of fonts) {
    const glyphIndex = cmap.get(cp);
    if (!glyphIndex) continue;
    const contours = contoursOf(glyphIndex).map(contourTerms);
    const outline = [...contours.map((c) => c.join(" ")), "Z"].join(" ");
    return {
      char,
      font_file: name,
      font_sha256: sha256,
      path: outline,
      contours: contours.map((c) => c.join(" ") + " Z"),
      hash: crypto.createHash("sha256").update(outline).digest("hex"),
    };
  }
  throw Error(`No glyph for ${char}`);
}
