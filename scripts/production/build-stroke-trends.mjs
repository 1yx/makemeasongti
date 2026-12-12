// 建笔名走势索引（OpenSpec stroke-name-trends）：对 data/reviewed 的全部已验收字逐笔按当前中线规则现场算新中线、取走势签名，
// 写 <数据目录>/stroke-trends/index.json（带规则指纹；索引入库、按笔缓存不入库，都可随时重建）。
//   node scripts/production/build-stroke-trends.mjs                      全部已验收字，缺省按核数分片并行（规则不变时只补新字，秒级）
//   node scripts/production/build-stroke-trends.mjs --chars 两习月 --out /tmp/t   只处理这些字（索引标 partial，页面会提示）；字少时单片
//   node scripts/production/build-stroke-trends.mjs --chars @字表.txt --jobs 4 --force
// 选项：--jobs <n> 分几片并行（缺省：全量时取可用核数，给了 --chars 时为 1；1 就是原来的单片逐字）；--force 不用缓存重算；--quiet 不报进度；
//       --json <文件> 把报告写成 JSON；--data <数据目录>（缺省 <仓库根>/data）；--out <输出目录>（缺省 <数据目录>/stroke-trends）
// 并行的做法（OpenSpec folded-stroke-median-sampling 任务 1.6）：把已验收字按码点序切成连续的几片，每片起一个子进程跑本脚本的旧路径（各写各的索引、
// 缓存，缓存从主缓存拷一份过去，命中的不重量），全部成功后把各片的索引按片序并成一个——片是连续的，签名第一次出现的先后、算不出的笔的先后都与
// 单片逐字完全一样，索引逐字节相同（只有生成时间不同）；各片新量的缓存行追加到主缓存。有一片失败就整体退出，主索引与主缓存不动。
// 逐笔量测本身不变（还是 app/lib/stroke-trends-index.mjs 的 buildStrokeTrendsIndex），只是分给几个进程同时算。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {buildStrokeTrendsIndex, DEFAULT_ROOT, INDEX_SCHEMA, summarize, readJson, writeJsonAtomic, byCodePoint} from '../../app/lib/stroke-trends-index.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args[i + 1]; };
const root = path.resolve(option('--root', DEFAULT_ROOT));
const dataDir = path.resolve(option('--data', path.join(root, 'data')));
const outDir = path.resolve(option('--out', path.join(dataDir, 'stroke-trends')));
const charsOpt = option('--chars', null);
const chars = charsOpt ? (charsOpt.startsWith('@') ? Array.from(fs.readFileSync(charsOpt.slice(1), 'utf8').replace(/\s+/g, '')) : Array.from(charsOpt)) : null;
const force = args.includes('--force'), quiet = args.includes('--quiet');
const json = option('--json', null);
const jobs = Math.max(1, Math.min(64, Number(option('--jobs', chars ? 1 : os.availableParallelism())) || 1));

function finish(report) {
  if (json) { fs.mkdirSync(path.dirname(path.resolve(json)), {recursive: true}); fs.writeFileSync(path.resolve(json), JSON.stringify(report, null, 2) + '\n'); }
  console.log(summarize(report));
  console.log(`索引：${path.join(outDir, 'index.json')}${json ? `；报告：${path.resolve(json)}` : ''}`);
}

// 单片：原来的路径
function single() {
  const report = buildStrokeTrendsIndex({root, dataDir, outDir, chars, force, log: quiet ? () => {} : message => console.error(message)});
  finish(report);
}

// 并行：分片 → 子进程 → 归并
async function parallel() {
  const started = Date.now(), at = new Date().toISOString();
  const self = fileURLToPath(import.meta.url);
  const reviewed = fs.readdirSync(path.join(dataDir, 'reviewed')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).sort(byCodePoint);
  const wanted = chars ? new Set(chars) : null;
  const list = wanted ? reviewed.filter(c => wanted.has(c)) : reviewed;
  const cacheFile = path.join(outDir, 'cache.jsonl'), indexFile = path.join(outDir, 'index.json');
  const previous = readJson(indexFile);
  const parts = Math.max(1, Math.min(jobs, Math.ceil(list.length / 50)));
  if (parts <= 1) { single(); return; }
  const size = Math.ceil(list.length / parts);
  const chunks = [];
  for (let i = 0; i < list.length; i += size) chunks.push(list.slice(i, i + size));
  fs.mkdirSync(outDir, {recursive: true});
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stroke-trends-build-'));
  const hasCache = !force && fs.existsSync(cacheFile);
  const base = [];
  const children = chunks.map((chunk, i) => {
    const dir = path.join(tmp, `part-${i}`);
    fs.mkdirSync(dir);
    const charFile = path.join(dir, 'chars.txt'), reportFile = path.join(dir, 'report.json');
    fs.writeFileSync(charFile, chunk.join(''));
    base[i] = hasCache ? fs.statSync(cacheFile).size : 0;
    if (hasCache) fs.copyFileSync(cacheFile, path.join(dir, 'cache.jsonl'));
    const child = spawn(process.execPath, [self, '--root', root, '--data', dataDir, '--out', dir, '--chars', '@' + charFile, '--json', reportFile, '--quiet', ...(force ? ['--force'] : [])], {stdio: ['ignore', 'ignore', 'pipe']});
    let err = '';
    child.stderr.on('data', d => { err += d; });
    const done = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code, signal) => resolve({code, signal, err})); });
    return {i, dir, reportFile, indexFile: path.join(dir, 'index.json'), chars: chunk.length, done};
  });
  if (!quiet) console.error(`分 ${children.length} 片并行（${list.length} 字，规则不变时各片从主缓存拷贝、只补没命中的）`);
  const cache = {hit: 0, miss: 0};
  let names = null, rules = null, charsSeen = 0, strokes = 0;
  for (const child of children) {
    const r = await child.done;
    if (r.code !== 0) {
      console.error(`第 ${child.i + 1} 片失败（退出码 ${r.code ?? r.signal}）：\n${r.err.split('\n').slice(-12).join('\n')}`);
      console.error('主索引与主缓存没有动。');
      process.exit(1);
    }
    const report = readJson(child.reportFile), index = readJson(child.indexFile);
    if (!report || !index || index.schema !== INDEX_SCHEMA) { console.error(`第 ${child.i + 1} 片没有写出索引或报告，主索引与主缓存没有动。`); process.exit(1); }
    if (rules === null) rules = index.rules;
    else if (rules !== index.rules) { console.error('各片的规则指纹不一样（构建期间规则变了），主索引与主缓存没有动。'); process.exit(1); }
    cache.hit += report.cache.hit; cache.miss += report.cache.miss;
    charsSeen += report.chars; strokes += report.strokes;
    // 按片序并入：names 的键是目录里的笔名（各片相同），sigs 的键按第一次出现的先后——片是连续的，与单片逐字一样
    if (names === null) names = index.names;
    else for (const [name, data] of Object.entries(index.names)) {
      const into = names[name];
      if (!into) { names[name] = data; continue; }
      into.total += data.total;
      into.failed.push(...data.failed);
      for (const [sig, strokesOfSig] of Object.entries(data.sigs)) (into.sigs[sig] ??= []).push(...strokesOfSig);
    }
    if (!quiet) console.error(`第 ${child.i + 1}/${children.length} 片完成：${child.chars} 字，${report.strokes} 笔，新算 ${report.cache.miss}，${report.seconds.toFixed(0)} 秒`);
  }
  // 缓存：各片在拷贝之后追加的行接到主缓存后面；--force 时主缓存清空重来。各片之间看不见对方的缓存，同一笔落在两片里会量两次——
  // 主缓存里已有、或前面的片已经写过的键不再写（单片时一笔只写一次，这里保持一样）
  const seen = new Set();
  if (!force && fs.existsSync(cacheFile)) for (const line of fs.readFileSync(cacheFile, 'utf8').split('\n')) { const k = /^\{"v":\d+,"k":"([^"]+)"/.exec(line); if (k) seen.add(k[1]); }
  if (force) fs.writeFileSync(cacheFile, '');
  let added = 0;
  for (const child of children) for (const line of fs.readFileSync(path.join(child.dir, 'cache.jsonl')).subarray(base[child.i]).toString().split('\n')) {
    if (!line) continue;
    const k = /^\{"v":\d+,"k":"([^"]+)"/.exec(line);
    if (k) { if (seen.has(k[1])) continue; seen.add(k[1]); }
    fs.appendFileSync(cacheFile, line + '\n'); added++;
  }
  const classCount = v => Object.keys(v?.sigs ?? {}).length;
  const index = {schema: INDEX_SCHEMA, rules, at, partial: !!wanted, chars: charsSeen, strokes, names};
  writeJsonAtomic(indexFile, index);
  fs.rmSync(tmp, {recursive: true, force: true});
  const failed = Object.values(names).reduce((s, v) => s + v.failed.length, 0);
  const classChanges = Object.keys(names).filter(nm => previous?.names?.[nm] && classCount(previous.names[nm]) !== classCount(names[nm]))
    .map(nm => `${nm} ${classCount(previous.names[nm])} → ${classCount(names[nm])}`);
  finish({rules, at, chars: charsSeen, strokes, failed,
    failedByName: Object.fromEntries(Object.entries(names).filter(([, v]) => v.failed.length).map(([nm, v]) => [nm, v.failed.length])),
    classes: Object.fromEntries(Object.entries(names).map(([nm, v]) => [nm, classCount(v)])),
    classChanges, cache, cacheAdded: added, seconds: (Date.now() - started) / 1000, jobs: children.length});
}

if (jobs <= 1) single(); else await parallel();
