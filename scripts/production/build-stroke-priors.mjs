// 建已登记逐笔先验的索引：从已验收产物收割与其他部件无接笔的部件实例。
//   node scripts/production/build-stroke-priors.mjs [--root 仓库根] [--data 数据目录] [--quiet]
// 输出 <数据目录>/priors/stroke-priors.json（确定性：键按码点排序、不含时间戳）与 stroke-priors.meta.json（构建时间、索引哈希、统计）。
// --data 缺省为 <仓库根>/data；隔离测试用它指向临时目录。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildStrokePriorsIndex, writeStrokePriors, loadStrokePriors, DEFAULT_ROOT} from '../../app/lib/stroke-prior.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args[i + 1]; };
const root = path.resolve(option('--root', DEFAULT_ROOT));
const dataDir = path.resolve(option('--data', path.join(root, 'data')));
const quiet = args.includes('--quiet');
const report = args.includes('--report');

const started = Date.now();
const built = buildStrokePriorsIndex({root, dataDir});
writeStrokePriors(dataDir, built);
const loaded = loadStrokePriors(dataDir, {root});
if (!loaded) throw Error('索引写后读不回');
if (!quiet) {
  const m = built.meta;
  console.log(`先验索引：${m.components} 个部件、${m.instances} 个实例，来自 ${m.chars} 个已验收字；已验收文件 ${m.reviewed}，验收记录不符 ${m.skippedReview}，笔数不符 ${m.skippedCount}，部件对不上 ${m.skippedMap}；${((Date.now() - started) / 1000).toFixed(1)} 秒`);
  console.log(`索引哈希 ${m.index_sha256}，文件 ${path.join(dataDir, 'priors', 'stroke-priors.json')}`);
}
if (report) {
  // 覆盖率报告写进 change 目录；字清单放 data/tmp（不入库），供抽样与人工复看用。
  const {coverageReport} = await import('../../app/lib/stroke-prior.mjs');
  const {text, stopLoss, numbers} = coverageReport({root, dataDir, priors: loaded});
  const changeDir = path.join(root, 'openspec/changes/verify-strokes-against-registered-priors');
  fs.mkdirSync(changeDir, {recursive: true});
  const tmp = path.join(dataDir, 'tmp');
  fs.mkdirSync(tmp, {recursive: true});
  const lists = {coverable: numbers.backlog.coverableChars, pool: numbers.poolChars};
  const links = [];
  for (const [name, chars] of Object.entries(lists)) {
    const file = path.join(tmp, `prior-${name}.charList.txt`);
    fs.writeFileSync(file, chars.join(''));
    links.push(`- ${name}（${chars.length} 字）：\`${path.relative(root, file)}\``);
  }
  fs.writeFileSync(path.join(changeDir, 'coverage.md'), text + '## 字清单\n\n' + links.join('\n') + '\n');
  console.log(text);
  if (stopLoss) console.log('止损：可核对的积压字低于四成。');
}
