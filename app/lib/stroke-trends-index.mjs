// 笔名走势索引的生成（OpenSpec stroke-name-trends，design D4、D5、D9）：对 data/reviewed 的全部已验收字逐笔按当前中线规则现场算新中线、取走势签名，
// 写 <数据目录>/stroke-trends/index.json。索引由已验收字与规则指纹完全决定、可随时重建，不入库；页面只读它，请求里不触发生成。
// 按笔缓存：键是「规则指纹、轮廓路径、笔名、原中线长度」的哈希，结果逐笔追加到 stroke-trends/cache.jsonl（JSON 行，中断可续跑）；
// 规则不变时只有新增的字、切分改了的笔要重算。规则指纹是中线规则（与按需刷新同一份 medianRulesHash）加上签名模块的源码哈希——签名规则改了索引同样要重。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {outlineMedianForStroke, polylineLength} from './bridges/outline-median.mjs';
import {trendFor} from './bridges/stroke-trends.mjs';
import {medianRulesHash} from '../server/median-refresh.mjs';

export const DEFAULT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const INDEX_SCHEMA = 'stroke-trends-index-v1';
export const BUILD_COMMAND = 'node scripts/production/build-stroke-trends.mjs';

// 规则指纹：<中线规则哈希>.<签名模块源码哈希前 8 位>
export function trendRulesHash(root = DEFAULT_ROOT) {
  const own = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'app/lib/bridges/stroke-trends.mjs'))).digest('hex').slice(0, 8);
  return `${medianRulesHash(root)}.${own}`;
}

export const byCodePoint = (a, b) => a.codePointAt(0) - b.codePointAt(0) || (a < b ? -1 : a > b ? 1 : 0);

export const strokeCacheKey = (rules, strokePath, name, old) => crypto.createHash('sha256')
  .update(`${rules}\u0000${strokePath}\u0000${name}\u0000${Math.round(polylineLength(old))}`).digest('hex').slice(0, 24);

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

const loadCache = file => {
  const cache = new Map();
  if (!fs.existsSync(file)) return cache;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    try { const e = JSON.parse(line); if (e.k) cache.set(e.k, {s: e.s, r: e.r}); } catch { /* 写到一半被打断的行不要 */ }
  }
  return cache;
};

// chars：只处理这些字（隔离测试、补一小批时用；索引标 partial）；force：不用缓存、清空缓存重算；at：写进索引的时间（测试里固定它好逐字节比对）
export function buildStrokeTrendsIndex({root = DEFAULT_ROOT, dataDir = path.join(root, 'data'), outDir = path.join(dataDir, 'stroke-trends'), chars = null, force = false, at = new Date().toISOString(), log = () => {}} = {}) {
  const started = Date.now();
  const catalog = readJson(path.join(root, 'data/catalog.json'))?.characters ?? {};
  const rules = trendRulesHash(root);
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
      const k = strokeCacheKey(rules, strokePath, name, old);
      let e = cache.get(k);
      if (e) hit++;
      else {
        miss++;
        const t = trendFor(outlineMedianForStroke(strokePath, name, old), name);
        e = t.sig ? {s: t.sig} : {r: t.reason};
        cache.set(k, e);
        batch.push(JSON.stringify({k, ...e}) + '\n');
        if (batch.length >= 200) flush();
      }
      strokes++; names[name].total++;
      if (e.s) (names[name].sigs[e.s] ??= []).push([char, i + 1]);
      else names[name].failed.push([char, i + 1, e.r]);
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
