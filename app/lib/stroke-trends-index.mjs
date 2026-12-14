// 笔名走势索引的生成（OpenSpec stroke-name-trends，design D4、D5、D9）：对 data/reviewed 的全部已验收字逐笔按当前中线规则现场算新中线、取走势签名，
// 写 <数据目录>/stroke-trends/index.json。索引由已验收字与规则指纹完全决定、可随时重建（索引入库，按笔缓存不入库）。页面读它；产物比索引新时（修桥、按需刷新、
// 画板写回都会改产物，规则没变走势也会变），请求里把改动的字增量更新进索引（updateStrokeTrendsIndex，与全量重建逐字节相同），改动太多就后台全量重建。
// 按笔缓存存的是量测结果（最终中线的点、每条腿的直／曲／钩／长度／首末测站中点——签名只用得到这些），键是「中线规则指纹、轮廓路径、笔名、原中线长度」的哈希，
// 逐笔追加到 stroke-trends/cache.jsonl（JSON 行，中断可续跑）；建索引时再从量测结果算签名。中线规则不变时只有新增的字、切分改了的笔要重量；
// 签名模块怎么改都只是把四万笔重新归类的几秒钟。索引的规则指纹是中线规则（与按需刷新同一份 medianRulesHash）加上签名模块的源码哈希——
// 两者任一改了索引都要重建，页面据此判过期。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {outlineMedianForStroke, polylineLength} from './bridges/outline-median.mjs';
import {trendFor, encodeShape, legsFitLine, legsOfLine, taperKind} from './stroke-trends.mjs';
import {medianRulesHash} from '../server/median-refresh.mjs';

export const DEFAULT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const INDEX_SCHEMA = 'stroke-trends-index-v2';
export const BUILD_COMMAND = 'node scripts/production/build-stroke-trends.mjs';

// 规则指纹：<中线规则哈希>.<签名模块源码哈希前 8 位>。缓存键只用前者
export function trendRulesHash(root = DEFAULT_ROOT) {
  const own = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'app/lib/stroke-trends.mjs'))).digest('hex').slice(0, 8);
  return `${medianRulesHash(root)}.${own}`;
}

export const byCodePoint = (a, b) => a.codePointAt(0) - b.codePointAt(0) || (a < b ? -1 : a > b ? 1 : 0);

// 一笔的缓存键：中线规则指纹、轮廓路径、笔名、原中线长度
export const strokeCacheKey = (medianRules, strokePath, name, old) => crypto.createHash('sha256')
  .update(`${medianRules}\u0000${strokePath}\u0000${name}\u0000${Math.round(polylineLength(old))}`).digest('hex').slice(0, 24);

// 目录里出现过的全部笔名（按码点排序，索引里每个笔名都有一栏，没有已验收笔的也列出）
export function catalogStrokeNames(catalog) {
  return [...new Set(Object.values(catalog ?? {}).flatMap(e => (e?.sequence ?? []).map(s => s?.[0]).filter(Boolean)))].sort(byCodePoint);
}

export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

// 画板上保存的手画中线（data/hand-medians/<字>.json 的 strokes 里带点的条目）：{笔号: 点}。文件不是这个格式、条目没有两点的线的不算。
// 保存过的笔在索引里按这条线归类（用户改了中线，回到走势页分类要跟着变），覆盖标记那边读的是同一个文件的笔号
export function readSavedLines(dataDir, char) {
  const saved = new Map();
  const file = path.join(dataDir, 'hand-medians', char + '.json');
  if (!fs.existsSync(file)) return saved;
  const d = readJson(file);
  if (d?.schema !== 'hand-median-v1') return saved;
  const points = s => Array.isArray(s?.points) && s.points.length >= 2 && s.points.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite));
  for (const s of Array.isArray(d.strokes) ? d.strokes : []) if (Number.isInteger(s?.stroke) && points(s)) saved.set(s.stroke, s.points);
  return saved;
}

export function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

// 缓存行：{v: 2, k, m: {line, legs}} 算出了中线，{v: 2, k, r} 算不出。legs 每项 [直线?, 钩?, 长度, 首测站中点, 末测站中点]。
// 第一版存的是签名字符串，签名模块一改就全作废；旧版（没有 v）的行不要
export const CACHE_VERSION = 2;
const loadCache = file => {
  const cache = new Map();
  if (!fs.existsSync(file)) return cache;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    try { const e = JSON.parse(line); if (e.v === CACHE_VERSION && e.k) cache.set(e.k, e.m ? {m: e.m} : {r: e.r}); } catch { /* 写到一半被打断的行不要 */ }
  }
  return cache;
};

// outlineMedianForStroke 的结果里签名用得到的部分，与它的精简形互转
const toMeasured = e => (e.r ? {line: null, reason: e.r} : {line: e.m.line, profile: {legs: e.m.legs.map(([straight, hook, len, a, b]) => ({straight, hook, len, stations: a && b ? [{p: a}, {p: b}] : []}))}});
const fromMeasured = r => (r.line ? {m: {line: r.line, legs: r.profile.legs.map(g => [g.straight, g.hook, g.len, g.stations[0]?.p ?? null, g.stations.at(-1)?.p ?? null])}} : {r: r.reason});

// chars：只处理这些字（隔离测试、补一小批时用；索引标 partial）；force：不用缓存、清空缓存重算；at：写进索引的时间（测试里固定它好逐字节比对）；
// signature：从量测结果算签名的函数（缺省 trendFor；测试里换一个，验证换签名规则不用重量中线）
export function buildStrokeTrendsIndex({root = DEFAULT_ROOT, dataDir = path.join(root, 'data'), outDir = path.join(dataDir, 'stroke-trends'), chars = null, force = false, at = new Date().toISOString(), signature = trendFor, log = () => {}} = {}) {
  const started = Date.now();
  const catalog = readJson(path.join(root, 'data/catalog.json'))?.characters ?? {};
  const medianRules = medianRulesHash(root), rules = trendRulesHash(root);
  fs.mkdirSync(outDir, {recursive: true});
  const cacheFile = path.join(outDir, 'cache.jsonl');
  if (force && fs.existsSync(cacheFile)) fs.writeFileSync(cacheFile, '');
  const cache = loadCache(cacheFile);
  const indexFile = path.join(outDir, 'index.json');
  const previous = readJson(indexFile);
  const reviewed = fs.readdirSync(path.join(dataDir, 'reviewed')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).sort(byCodePoint);
  const wanted = chars ? new Set(Array.from(chars)) : null;
  const list = wanted ? reviewed.filter(c => wanted.has(c)) : reviewed;
  const names = {};
  for (const name of catalogStrokeNames(catalog)) names[name] = {total: 0, failed: [], sigs: {}};
  let strokes = 0, hit = 0, miss = 0, outside = 0;
  const batch = [];
  const flush = () => { if (batch.length) { fs.appendFileSync(cacheFile, batch.join('')); batch.length = 0; } };
  list.forEach((char, n) => {
    const c = collectChar({char, g: readJson(path.join(dataDir, 'reviewed', char + '.json')), entry: catalog[char], names, medianRules, cache, signature, saved: readSavedLines(dataDir, char), onMiss: e => batch.push(e)});
    strokes += c.strokes; hit += c.hit; miss += c.miss; outside += c.outside;
    if ((n + 1) % 200 === 0) log(`${n + 1}/${list.length} 字，${strokes} 笔，新算 ${miss}`);
  });
  flush();
  const index = {schema: INDEX_SCHEMA, rules, at, partial: !!wanted, chars: list.length - outside, strokes, names};
  writeJsonAtomic(indexFile, index);
  const classCount = v => Object.keys(v?.sigs ?? {}).length;
  const classChanges = Object.keys(names).filter(nm => previous?.names?.[nm] && classCount(previous.names[nm]) !== classCount(names[nm]))
    .map(nm => `${nm} ${classCount(previous.names[nm])} → ${classCount(names[nm])}`);
  return {rules, at, chars: index.chars, strokes, failed: Object.values(names).reduce((s, v) => s + v.failed.length, 0),
    failedByName: Object.fromEntries(Object.entries(names).filter(([, v]) => v.failed.length).map(([nm, v]) => [nm, v.failed.length])),
    classes: Object.fromEntries(Object.entries(names).map(([nm, v]) => [nm, classCount(v)])),
    classChanges, cache: {hit, miss}, seconds: (Date.now() - started) / 1000};
}

// 一个字的逐笔量测与归类：全量构建与增量更新共用。没命中的量测结果经 onMiss 交给调用方追加进缓存。
// saved（{笔号: 点}）是画板上保存的手画中线：有的笔不按轮廓量的自动中线归类，按保存的中线归类
function collectChar({char, g, entry, names, medianRules, cache, signature, onMiss, saved}) {
  const out = {strokes: 0, hit: 0, miss: 0, outside: 0};
  if (!g?.strokes || !entry?.sequence) { out.outside = 1; return out; }
  entry.sequence.forEach((step, i) => {
      const name = step?.[0], strokePath = g.strokes[i], old = g.medians?.[i];
      if (!names[name]) return;
      const fail = reason => { names[name].total++; names[name].failed.push([char, i + 1, reason]); };
      if (!strokePath || !old?.length) { fail('没有轮廓或原中线'); return; }
      const k = strokeCacheKey(medianRules, strokePath, name, old);
      let e = cache.get(k);
      if (e) out.hit++;
      else {
        out.miss++;
        e = fromMeasured(outlineMedianForStroke(strokePath, name, old));
        cache.set(k, e);
        onMiss(JSON.stringify({v: CACHE_VERSION, k, ...e}) + '\n');
      }
      // 签名每次都从量测结果算：四万笔几秒钟，换来签名规则可以随便改
      // 直的横按轮廓截面宽拆成「常规横」「类似提」两类（stroke-trends.mjs taperKind）：只对轮廓判，签名不变
      const savedLine = saved?.get(i + 1);
      const variant = name === '横' ? (taperKind(strokePath) ?? '常规横') : null;
      const t = signature(savedLine ? withSavedLine(e, savedLine, name) : toMeasured(e), name, {variant});
      out.strokes++; names[name].total++;
      if (t.sig) (names[name].sigs[t.structure ?? t.sig] ??= []).push([char, i + 1, t.sig, encodeShape(savedLine ?? e.m.line)]);
      else names[name].failed.push([char, i + 1, t.reason]);
    });
  return out;
}

// 画板上保存了手画中线的笔：中线换成保存的那条。腿先用这一笔轮廓剖面的腿——与自动中线的笔同一套切法，同样的形状落进同一类；
// 剖面的腿在这条中线上对不上拐点时（亸 6 的剖面只给一条腿、自动中线丢了撇腿；或者手画的线拐在别处），把保存的中线自己切成腿
const withSavedLine = (e, line, name) => {
  const measured = toMeasured(e), legs = measured.profile?.legs ?? [];
  return {line, profile: {legs: legsFitLine(line, legs) ? legs : legsOfLine(line, name)}};
};

// 产物或画板记录比索引新的字：修桥、按需刷新、画板写回都会改 data/reviewed/<字>.json；画板上保存、删除手画中线改 data/hand-medians/<字>.json
// （保存过的笔按手画中线归类）——规则指纹不变而走势可能变，索引要跟着更新
export function changedProductsSince(dataDir, sinceMs) {
  const changed = [];
  for (const sub of ['reviewed', 'hand-medians']) {
    const folder = path.join(dataDir, sub);
    if (!fs.existsSync(folder)) continue;
    for (const f of fs.readdirSync(folder)) {
      if (!f.endsWith('.json')) continue;
      // 画板记录只在字还有产物时才算：没有产物的字不重新归类（增量更新对它只是去掉旧记录，不该由画板记录触发）
      if (sub === 'hand-medians' && !fs.existsSync(path.join(dataDir, 'reviewed', f))) continue;
      try { if (fs.statSync(path.join(folder, f)).mtimeMs > sinceMs) changed.push(f.slice(0, -5)); } catch { /* 刚被删掉的字不管 */ }
    }
  }
  return [...new Set(changed)].sort(byCodePoint);
}

// 增量更新：把这些字在索引里的旧记录去掉，按现在的产物重量、归类；其余的字不动。索引的规则指纹须与当前一致（否则该全量重建）
export function updateStrokeTrendsIndex({root = DEFAULT_ROOT, dataDir = path.join(root, 'data'), outDir = path.join(dataDir, 'stroke-trends'), chars, at = new Date().toISOString(), signature = trendFor} = {}) {
  const started = Date.now();
  const indexFile = path.join(outDir, 'index.json'), cacheFile = path.join(outDir, 'cache.jsonl');
  const index = readJson(indexFile);
  const rules = trendRulesHash(root);
  if (!index || index.schema !== INDEX_SCHEMA) return {updated: 0, reason: '没有可更新的索引'};
  if (index.rules !== rules) return {updated: 0, reason: '索引按旧规则生成，须全量重建'};
  const catalog = readJson(path.join(root, 'data/catalog.json'))?.characters ?? {};
  const medianRules = medianRulesHash(root), cache = loadCache(cacheFile), names = index.names;
  const gone = new Set(chars);
  for (const data of Object.values(names)) {
    data.failed = (data.failed ?? []).filter(([c]) => !gone.has(c));
    for (const sig of Object.keys(data.sigs ?? {})) {
      data.sigs[sig] = data.sigs[sig].filter(([c]) => !gone.has(c));
      if (!data.sigs[sig].length) delete data.sigs[sig];
    }
  }
  const batch = [];
  const count = {strokes: 0, hit: 0, miss: 0, outside: 0};
  for (const char of chars) {
    const file = path.join(dataDir, 'reviewed', char + '.json');
    if (!fs.existsSync(file)) continue;   // 产物没了的字：只去掉旧记录
    const c = collectChar({char, g: readJson(file), entry: catalog[char], names, medianRules, cache, signature, saved: readSavedLines(dataDir, char), onMiss: e => batch.push(e)});
    for (const k of Object.keys(count)) count[k] += c[k];
  }
  if (batch.length) fs.appendFileSync(cacheFile, batch.join(''));
  // 归位成全量重建的顺序：每个笔名下各类的笔按字（码点）、笔号排，类的先后按第一笔出现的先后，算不出的笔也按字、笔号排——与全量重建逐字节相同
  for (const data of Object.values(names)) {
    const byChar = (a, b) => byCodePoint(a[0], b[0]) || a[1] - b[1];
    const sigs = {};
    for (const [sig, list] of Object.entries(data.sigs ?? {})) for (const e of list) (sigs[sig] ??= []).push(e);
    const all = Object.entries(sigs).flatMap(([sig, list]) => list.map(e => [sig, e])).sort((a, b) => byChar(a[1], b[1]));
    data.sigs = {};
    for (const [sig, e] of all) (data.sigs[sig] ??= []).push(e);
    data.failed = [...(data.failed ?? [])].sort(byChar);
    data.total = Object.values(data.sigs).reduce((s, l) => s + l.length, 0) + data.failed.length;
  }
  index.names = names;
  index.strokes = Object.values(names).reduce((s, v) => s + v.total, 0);
  index.at = at;
  writeJsonAtomic(indexFile, index);
  return {updated: chars.length, strokes: count.strokes, cache: {hit: count.hit, miss: count.miss}, at, seconds: (Date.now() - started) / 1000};
}

export const summarize = r => [
  `规则 ${r.rules}；${r.chars} 字 ${r.strokes} 笔；类 ${Object.values(r.classes).reduce((s, v) => s + v, 0)}（${Object.keys(r.classes).length} 个笔名）；算不出 ${r.failed}`,
  `缓存命中 ${r.cache.hit}、新算 ${r.cache.miss}；用时 ${r.seconds.toFixed(1)} 秒`,
  ...r.classChanges.slice(0, 12).map(c => `类数变化：${c}`),
].join('\n');
