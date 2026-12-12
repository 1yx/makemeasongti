// 笔名走势索引的生成（OpenSpec stroke-name-trends，design D4、D5、D9）：对 data/reviewed 的全部已验收字逐笔按当前中线规则现场算新中线、取走势签名，
// 写 <数据目录>/stroke-trends/index.json。索引由已验收字与规则指纹完全决定、可随时重建（索引入库，按笔缓存不入库）；页面只读它，请求里不触发生成。
// 按笔缓存存的是量测结果（最终中线的点、每条腿的直／曲／钩／长度／首末测站中点——签名只用得到这些），键是「中线规则指纹、轮廓路径、笔名、原中线长度」的哈希，
// 逐笔追加到 stroke-trends/cache.jsonl（JSON 行，中断可续跑）；建索引时再从量测结果算签名。中线规则不变时只有新增的字、切分改了的笔要重量；
// 签名模块怎么改都只是把四万笔重新归类的几秒钟。索引的规则指纹是中线规则（与按需刷新同一份 medianRulesHash）加上签名模块的源码哈希——
// 两者任一改了索引都要重建，页面据此判过期。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {outlineMedianForStroke, polylineLength} from './bridges/outline-median.mjs';
import {trendFor} from './stroke-trends.mjs';
import {medianRulesHash} from '../server/median-refresh.mjs';

export const DEFAULT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const INDEX_SCHEMA = 'stroke-trends-index-v1';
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
    const g = readJson(path.join(dataDir, 'reviewed', char + '.json'));
    const entry = catalog[char];
    if (!g?.strokes || !entry?.sequence) { outside++; return; }
    entry.sequence.forEach((step, i) => {
      const name = step?.[0], strokePath = g.strokes[i], old = g.medians?.[i];
      if (!names[name]) return;
      const fail = reason => { names[name].total++; names[name].failed.push([char, i + 1, reason]); };
      if (!strokePath || !old?.length) { fail('没有轮廓或原中线'); return; }
      const k = strokeCacheKey(medianRules, strokePath, name, old);
      let e = cache.get(k);
      if (e) hit++;
      else {
        miss++;
        e = fromMeasured(outlineMedianForStroke(strokePath, name, old));
        cache.set(k, e);
        batch.push(JSON.stringify({v: CACHE_VERSION, k, ...e}) + '\n');
        if (batch.length >= 200) flush();
      }
      // 签名每次都从量测结果算：四万笔几秒钟，换来签名规则可以随便改
      const t = signature(toMeasured(e), name);
      strokes++; names[name].total++;
      if (t.sig) (names[name].sigs[t.sig] ??= []).push([char, i + 1]);
      else names[name].failed.push([char, i + 1, t.reason]);
    });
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

export const summarize = r => [
  `规则 ${r.rules}；${r.chars} 字 ${r.strokes} 笔；类 ${Object.values(r.classes).reduce((s, v) => s + v, 0)}（${Object.keys(r.classes).length} 个笔名）；算不出 ${r.failed}`,
  `缓存命中 ${r.cache.hit}、新算 ${r.cache.miss}；用时 ${r.seconds.toFixed(1)} 秒`,
  ...r.classChanges.slice(0, 12).map(c => `类数变化：${c}`),
].join('\n');
