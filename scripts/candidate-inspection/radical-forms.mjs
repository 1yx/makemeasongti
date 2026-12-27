// 部首写法的定位规则，只有这一份：审查用的分组脚本（tier1-radical-forms.mjs）与站点清单的导出脚本
// （scripts/build/export-site-manifest.mjs）都从这里取——某部件 id 是不是康熙部首号 r 的写法、在字的部件树
// （data/catalog.json，hanzi-chai）里怎么找到它、显示用的写法标签。两张表由调用方给（tablesFromSlice 从入库的
// Unihan 切片建），radicalOf 是 Map(字 → 康熙部首号)，restOf 是 Map(字 → 余笔数)，unifiedOf 是 Map(部首号 → 康熙统一样字，
// NFKC 后的通行字）。
//   const forms = new RadicalForms(catalog, tablesFromSlice(catalog));
//   forms.locate(ch, r)        严格规则，→ {id, label, pos, depth, paths}；定位不到时 id 为 null、pos 为 fallback
//   forms.locateVariant(ch, r) 单一种写法的键里补认变体部件（只看顶层），认不出返回 null
//   forms.classify(chars, r)   同一个键的一批字：先严格定位，只有一种写法时再补变体 → {single, label, results}
// id 是目录里的部件字（私用区的位置变体照用）；pos 是 self（本字是部首字）、⿰0 这类顶层位置、nested（藏在下一层）；
// paths 是 nested 时同一种写法在那一层的各个部件从根出发的操作数路径（能 的月形是 [0, 1]，弱 的两个弓是 [0, 0]、[1, 0]）。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// 入库的 Unihan 18.0.0 切片：目录里每个有 kRSUnicode 的字，原行照抄。来源、哈希与许可见同目录 PROVENANCE.md。
export const SLICE = 'scripts/candidate-inspection/inputs/unihan-18.0.0-kRSUnicode.txt';
// kRSUnicode 的值是「部首号［撇号］.余笔数」，一个字可归多个部首时以空格列出多个值；撇号标部首的简化形式（' 中国简化，如 纟 对 糸）。
const FIRST = /^(\d+)('{0,3})\./;

// 第一个值 → {r: 部首号, mark: 撇号, rest: 余笔数}；不认识的值返回 null。
export function parseRSUnicode(value) {
  const first = value.trim().split(/\s+/)[0];
  const m = FIRST.exec(first);
  return m ? {r: Number(m[1]), mark: m[2], rest: Number(first.slice(m[0].length))} : null;
}

// 清单里的部首键：号不带撇号就是号（"85"），带撇号是「号-0」（"120-0"，纟 对 糸）。
export const keyOf = (r, mark) => (mark ? `${r}-0` : `${r}`);

// 读 Unihan 格式的切片：Map(码点 → kRSUnicode 的值)。
export function readRSUnicode(file) {
  file = path.resolve(root, file);
  const values = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = /^U\+([0-9A-F]+)\tkRSUnicode\t(.+)$/.exec(line);
    if (m) values.set(parseInt(m[1], 16), m[2].trim());
  }
  return values;
}

// 康熙部首号 → 统一样字（康熙部首区 U+2F00 起的字的 NFKC）。
export const unifiedOfNumber = r => String.fromCodePoint(0x2F00 + r - 1).normalize('NFKC');

// 目录的字 → 部首号、余笔数与部首键；带撇号的字（部首的简化形式）；部首号 → 统一样字。目录里没有 kRSUnicode 的字不进表（调用方决定要不要报错）。
export function tablesFromSlice(catalog, file = SLICE) {
  const values = readRSUnicode(file);
  const radicalOf = new Map(), restOf = new Map(), keys = new Map(), marked = new Set(), unifiedOf = new Map();
  for (const ch of Object.keys(catalog.characters ?? {})) {
    const value = values.get(ch.codePointAt(0));
    if (!value) continue;
    const parsed = parseRSUnicode(value);
    if (!parsed) throw Error(`kRSUnicode 值不认识：${ch} ${value}`);
    radicalOf.set(ch, parsed.r);
    restOf.set(ch, parsed.rest);
    keys.set(ch, keyOf(parsed.r, parsed.mark));
    if (parsed.mark) marked.add(ch);
    if (!unifiedOf.has(parsed.r)) unifiedOf.set(parsed.r, unifiedOfNumber(parsed.r));
  }
  return {radicalOf, restOf, keys, marked, unifiedOf, values};
}

// 键「号」或「号-0」→ 部首号。
export const numberOfKey = key => Number(key.split('-')[0]);

// 位置变体的部首号（康熙）；不是字表里的字，只能手写。U+E09E 是竹头、U+E0C6 是左足旁（目录里的私用区部件）。
export const VARIANTS = {'氵': 85, '扌': 64, '忄': 61, '钅': 167, '纟': 120, '讠': 149, '灬': 86, '亻': 9, '艹': 140, '辶': 162, '\uE09E': 118, '\uE0C6': 157,
  '犭': 94, '饣': 184, '衤': 145, '礻': 113, '罒': 122, '冫': 15, '刂': 18, '攵': 66, '宀': 40, '亠': 8, '匚': 22, '匸': 23, '冂': 13, '囗': 31,
  '凵': 17, '厂': 27, '夂': 34, '夊': 35, '疒': 104, '卩': 26, '厶': 28, '廴': 54, '廾': 55, '彡': 59, '彐': 58, '隹': 172, '殳': 79, '見': 147, '糹': 120, '訁': 149, '釒': 167, '烏': 196, '魚': 195, '馬': 187, '車': 159, '門': 169, '頁': 181, '風': 182, '飛': 183, '食': 184, '香': 186, '首': 185};
VARIANTS['\uE0D2'] = 130;
VARIANTS['\uE0C8'] = 159; VARIANTS['\uE09A'] = 167; VARIANTS['\uE43E'] = 167; VARIANTS['\uE43D'] = 9; VARIANTS['\uE0E3'] = 9;

// 显示用的写法：目录里私用区的竹头、左足旁换成通行的部首变体字；月底位的肉形、康熙统一样字换成简体通行写法（車 对 车，
// 巛 对 川、戶 对 户、襾 对 西、靑 对 青——部首的通行写法做了 self，样字做部件时得归同一个写法）。
export const LABELS = {'\uE09E': '⺮', '\uE0C6': '⻊', '\uE0C8': '车', '\uE09A': '钅', '\uE43E': '钅', '\uE43D': '人', '\uE0E3': '人', '\uE0D2': '月',
  '車': '车', '貝': '贝', '門': '门', '馬': '马', '魚': '鱼', '鳥': '鸟', '見': '见', '風': '风', '飛': '飞', '長': '长', '頁': '页', '韋': '韦',
  '麥': '麦', '黃': '黄', '齒': '齿', '龍': '龙', '龜': '龟', '烏': '乌', '齊': '齐', '鹵': '卤', '糹': '纟', '訁': '讠', '釒': '钅',
  '巛': '川', '戶': '户', '襾': '西', '覀': '西', '靑': '青'};
export const labelOf = id => LABELS[id] ?? id;

// 只有一种写法时，目录里可由顶层操作数直接认出的同形或位置变体。键是部首号，
// 值只列部件 id，不按整字打补丁。不能仅凭「同一部」或「唯一的未知部件」推断，
// 否则会把另一侧的整个声旁也涂上颜色。部件 id 只在该字所属的部首内有效。
const TOP_VARIANTS = new Map([
  [4, '㇒'], [5, '㇆乚乛'], [15, '\uE00D'], [16, '\uE0D6'], [21, '\uE011'],
  [23, '匚'], [25, '\uE018'], [26, '㔾'], [27, '\uE024'], [35, '夂'], [37, '\uE043'],
  [42, '\uE03E'], [43, '\uE03F'], [49, '巳'], [58, '彑\uE432'], [71, '旡'],
  [73, '日'], [74, '\uE0D2'], [75, '朩'], [80, '母'], [83, '民'], [87, '爫'],
  [93, '牜'], [96, '王玨'], [101, '\uE08C'], [102, '申'], [103, '\uE091'],
  [123, '\uE093\uE042'], [125, '耂'], [135, '\uE0C2'], [146, '覀'], [160, '\uE0C9'],
  [167, '\uE0CF'], [173, '\uE0D0'], [197, '卤'], [198, '\uE838'],
].map(([r, ids]) => [r, new Set(ids)]));

export class RadicalForms {
  constructor(catalog, {radicalOf, unifiedOf, restOf = new Map(), marked = new Set()} = {}) {
    this.models = catalog.models ?? {};
    this.characters = catalog.characters ?? {};
    this.radicalOf = radicalOf;
    this.unifiedOf = unifiedOf;
    this.restOf = restOf;
    this.marked = marked;
  }

  // 字本身就是部首字：kRSUnicode 余笔数为 0，并且是康熙部首的统一样字、部首的简化形式（带撇号：车 对 車、贝 对 貝），或统一样字
  // 不在目录里时的通行写法（青 对 靑、户 对 戶、西 对 襾、川 对 巛）。同号而余笔数为 0 的别的字是康熙列的异体字（刁 对 刀、
  // 才 对 手、甲 申 电 由 对 田、甩 对 用、考 对 老），不算。
  isRadicalChar(ch, r) {
    if (this.radicalOf.get(ch) !== r || this.restOf.get(ch) !== 0) return false;
    const unified = this.unifiedOf.get(r);
    return ch === unified || this.marked.has(ch) || !this.characters[unified];
  }

  // 某部件 id 是不是部首号 r 的写法（严格规则）：位置变体查表；阝 按位置分（康熙 163 是 邑，在 ⿰ 的右边；170 是 阜，在左边）；
  // 肉部（130）的字在目录里写成 月，按写法归 月；部首的统一样字（糸、攴 不在字表里，照样算），或部首字（它的简体、通行写法：车、贝、青、户）。
  isRadicalForm(id, r, operator, index) {
    if (id === '阝') return r === (operator === '⿰' && index === 1 ? 163 : 170);
    if (VARIANTS[id] !== undefined) return VARIANTS[id] === r;
    if (r === 130 && (id === '月' || id === '\uE0D2')) return true;
    return id === this.unifiedOf.get(r) || this.isRadicalChar(id, r);
  }

  // 在字的部件树里找部首 r 的写法：本字是部首字 → self；否则在所有层里找「本身就是部首写法」的部件，取最浅的一层，
  // 同层按左／上优先。部件字（叩 里的 口、林 里的 木）不算写法，往下再找。找不到时 id 为 null。
  // 藏在下一层时带 paths：这一层里同一种写法（id 相同）的各个部件的路径，导出脚本按它把藏着部首的部件拆到这一层，
  // 站点才高亮得了（export-site-manifest.mjs 的 Ownership.parts）。本字、顶层、定位不到时为空。
  locate(ch, r) {
    if (this.isRadicalChar(ch, r)) return {id: ch, label: labelOf(ch), pos: 'self', depth: 0, paths: []};
    const found = [];
    const walk = (glyph, depth, path) => {
      const ops = glyph?.operandList || [];
      for (const [i, o] of ops.entries()) {
        if (this.isRadicalForm(o, r, glyph.operator, i)) found.push({id: o, pos: `${glyph.operator}${i}`, depth, order: i, path: [...path, i]});
        walk(this.models[o]?.glyph, depth + 1, [...path, i]);
      }
    };
    walk(this.models[ch]?.glyph, 1, []);
    if (!found.length) return {id: null, label: null, pos: 'fallback', depth: -1, paths: []};
    found.sort((a, b) => a.depth - b.depth || a.order - b.order);
    const best = found[0];
    // 藏在第二层及以下的（路径长度 ≥ 2）才要拆：顶层的部件本来就在 parts 里
    const paths = best.depth > 1 ? found.filter(f => f.depth === best.depth && f.id === best.id).map(f => f.path) : [];
    return {id: best.id, label: labelOf(best.id), pos: best.depth === 1 ? best.pos : 'nested', depth: best.depth, paths};
  }

  // 单一写法可同时出现本形和位置变体。此时取第一处位置，逐笔归属保留所有同形操作数。
  locateVariant(ch, r) {
    const glyph = this.models[ch]?.glyph;
    const ops = glyph?.operandList ?? [];
    const variants = TOP_VARIANTS.get(r);
    if (!variants || !ops.some(o => variants.has(o))) return null;
    const ids = [...new Set(ops.filter((o, i) => variants.has(o) || this.isRadicalForm(o, r, glyph.operator, i)))];
    return {id: ids[0], ids, label: labelOf(ids[0]), pos: glyph.operator + ops.indexOf(ids[0]), depth: 1, variant: true};
  }

  // 有些部首被其他部件隔开，如「行」的左右两半。沿 IDS 寻找本字的
  // 全部直接操作数，要求各自唯一、分支不同、顺序相同，缺一项即不猜。只有一部分
  // 藏在下层时，只打开通向该部分的路径，不将整个父部件算入部首。
  locateSplit(ch, r) {
    const root = this.models[ch]?.glyph;
    const id = this.unifiedOf.get(r);
    const model = this.models[id]?.glyph;
    const pieces = model?.operandList ?? [];
    if (!root?.operandList || pieces.length < 2 || new Set(pieces).size !== pieces.length) return null;
    const hits = new Map(pieces.map(o => [o, []]));
    const visit = (node, path) => {
      node?.operandList?.forEach((o, i) => {
        const next = [...path, i];
        hits.get(o)?.push(next);
        visit(this.models[o]?.glyph, next);
      });
    };
    visit(root, []);
    if (pieces.some(o => hits.get(o).length !== 1)) return null;
    const paths = pieces.map(o => hits.get(o)[0]);
    if (paths.some((p, i) => i && p[0] <= paths[i - 1][0])) return null;
    const depth = Math.max(...paths.map(p => p.length));
    return {id, ids: pieces, label: labelOf(id), pos: depth > 1 ? 'nested' : root.operator + paths[0][0],
      depth, paths: depth > 1 ? paths : [], variant: true};
  }

  // 同一个键（部首号 r，撇号也相同）的一批字：先按严格规则定位；写法只有一种（或一种都没有）时，定位不到的字再按变体规则认，
  // 一律归这一种写法；不止一种写法时不再补，判断不了就是定位不到（导出时 form 为 null）。
  // 返回 {single, label, results}：results 是 Map(字 → 定位结果)；single 为真时 label 是这一种写法的标签，为假时为 null。
  classify(chars, r) {
    const results = new Map(chars.map(ch => [ch, this.locate(ch, r)]));
    const labels = new Set([...results.values()].filter(x => x.id !== null).map(x => x.label));
    const single = labels.size <= 1;
    let label = single ? [...labels][0] ?? null : null;
    if (single) {
      if (!label) for (const ch of chars) if (this.isRadicalChar(ch, r)) { label = labelOf(ch); break; }
      label ??= labelOf(this.unifiedOf.get(r) ?? '?');
      for (const [ch, x] of results) {
        if (x.id === null) results.set(ch, this.locateSplit(ch, r) ?? this.locateVariant(ch, r) ?? x);
        else if (x.depth === 1) results.set(ch, this.locateVariant(ch, r) ?? x);
      }
    }
    return {single, label, results};
  }
}
