// 建笔名走势索引（OpenSpec stroke-name-trends）：对 data/reviewed 的全部已验收字逐笔按当前中线规则现场算新中线、取走势签名，
// 写 <数据目录>/stroke-trends/index.json（带规则指纹；索引与缓存可随时重建，不入库）。
//   node scripts/production/build-stroke-trends.mjs                      全部已验收字（规则不变时只补新字，秒级）
//   node scripts/production/build-stroke-trends.mjs --chars 两习月 --out /tmp/t   只处理这些字（索引标 partial，页面会提示）
//   选项：--force 不用缓存重算；--json <文件> 把报告写成 JSON；--data <数据目录>（缺省 <仓库根>/data）；--out <输出目录>（缺省 <数据目录>/stroke-trends）
// 全量第一次约二十几分钟（每笔现场算中线三十毫秒上下）。
import fs from 'node:fs';
import path from 'node:path';
import {buildStrokeTrendsIndex, DEFAULT_ROOT, summarize} from '../../app/lib/stroke-trends-index.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args[i + 1]; };
const root = path.resolve(option('--root', DEFAULT_ROOT));
const dataDir = path.resolve(option('--data', path.join(root, 'data')));
const outDir = path.resolve(option('--out', path.join(dataDir, 'stroke-trends')));
const chars = option('--chars', null);
const report = buildStrokeTrendsIndex({root, dataDir, outDir, chars: chars ? (chars.startsWith('@') ? Array.from(fs.readFileSync(chars.slice(1), 'utf8').replace(/\s+/g, '')) : Array.from(chars)) : null,
  force: args.includes('--force'), log: message => console.error(message)});
const json = option('--json', null);
if (json) { fs.mkdirSync(path.dirname(path.resolve(json)), {recursive: true}); fs.writeFileSync(path.resolve(json), JSON.stringify(report, null, 2) + '\n'); }
console.log(summarize(report));
console.log(`索引：${path.join(outDir, 'index.json')}${json ? `；报告：${path.resolve(json)}` : ''}`);
