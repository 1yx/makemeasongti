// 折笔（撇折、横撇）中线的折尖量测（只读）：对每笔算追踪中线自己的折角（撇折最左、横撇最右）到区域折尖顶点的距离 dTip
//（顶点＝区域在折尖方向最远的顶点；走到笔尖的中线这一距离在 10–20 之间，提前折回的越大）、它到折尖帽中心的距离 dCap
//（规则口径，与 acute-fold-median.mjs 的 foldCapCenter 同一取法；帽中心按定义离顶点 10–40，所以单看它分不出「到了笔尖」）、
// 到顶点的横向距离 dBBox、是否出区、草稿是否覆盖了这一笔，
// 按已验收／未验收与纟／糸／其它分列，给「两腿按区域量」的规则定触发阈值与预期变化清单。
//   node scripts/candidate-inspection/fold-tip-scan.mjs [字串] [--accepted] [--cand 候选.json] [--json 输出] [--list]
// 不给字就扫 data/auto 全部候选；--accepted 改读 data/reviewed 的冻结产物；--cand 读任意候选（如 generate-memory 的输出）。
// 只读 data/，不写候选、草稿、验收记录。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';
import {foldCapCenter, trackedFoldIndex} from '../../app/lib/bridges/acute-fold-median.mjs';
import {catalog, parseArgs, read} from './lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const {options, chars} = parseArgs(process.argv.slice(2), {flagOptions: ['--all', '--accepted', '--list'], valueOptions: ['--json', '--cand']});
const FOLDS = ['撇折', '横撇'];
const NUMBER = /-?\d*\.?\d+(?:e[+-]?\d+)?/gi;

function measure(feature, strokePath, median) {
  if (!FOLDS.includes(feature) || !strokePath || !median || median.length < 3) return null;
  // 个别冻结产物的路径让上游工具的 splitPath 断言失败（残缺段），跳过不量。
  let paths;
  try { paths = tool.svg.convertSVGPathToPaths(strokePath); } catch { return null; }
  if (!paths.length) return null;
  const polys = paths.map(p => tool.svg.getPolygonApproximation(p, 4));
  const cap = foldCapCenter(feature, paths, polys);
  const c = trackedFoldIndex(feature, median);
  const xs = (strokePath.match(NUMBER) || []).map(Number).filter((_, i) => i % 2 === 0);
  const sign = feature === '横撇' ? 1 : -1;
  const edge = sign < 0 ? Math.min(...xs) : Math.max(...xs);
  const vertex = tool.svg.getPolygonApproximation(paths[0], 2);
  const tip = vertex.reduce((best, p) => sign * p[0] > sign * best[0] ? p : best, vertex[0]);
  return {
    dCap: cap ? +Math.hypot(median[c][0] - cap[0], median[c][1] - cap[1]).toFixed(1) : null,
    dBBox: +Math.abs(median[c][0] - edge).toFixed(1),
    dTip: tip ? +Math.hypot(median[c][0] - tip[0], median[c][1] - tip[1]).toFixed(1) : null,
    fold: median[c].map(v => +v.toFixed(1)), cap: cap?.map(v => +v.toFixed(1)),
  };
}

function scanCandidate(c, {source}) {
  const out = [];
  const ops = catalog.models[c.char]?.glyph?.operandList || [];
  const group = ops[0] === '纟' ? '纟' : ops.includes('糸') ? '糸' : '其它';
  const hex = c.char.codePointAt(0).toString(16);
  const draftPath = path.join(root, 'data/bridges', `wenjin-${hex}.json`);
  const overrides = fs.existsSync(draftPath) ? (JSON.parse(fs.readFileSync(draftPath, 'utf8')).median_overrides || {}) : {};
  c.sequence.forEach(([feature], k) => {
    const strokePath = c.raw && c.order ? c.raw[c.order[k]] : c.strokes?.[k];
    const median = c.glyph?.medians?.[k] ?? c.medians?.[k];
    const m = measure(feature, strokePath, median);
    if (!m) return;
    out.push({char: c.char, stroke: k + 1, feature, group, source, accepted: source === 'accepted',
      outside: c.geometry?.strokes?.[k]?.median_points_outside ?? null, override: !!overrides[k], ...m});
  });
  return out;
}

const rows = [];
if (options.cand) {
  rows.push(...scanCandidate(JSON.parse(fs.readFileSync(path.resolve(options.cand), 'utf8')), {source: 'cand'}));
} else {
  const accepted = !!options.accepted;
  const list = chars.length ? chars : Object.keys(catalog.characters);
  for (const char of list) {
    if (accepted) {
      const g = read(`data/reviewed/${char}.json`);
      if (g) rows.push(...scanCandidate({char, sequence: catalog.characters[char].sequence, strokes: g.strokes, medians: g.medians, geometry: null}, {source: 'accepted'}));
    } else {
      const c = read(`data/auto/${char.codePointAt(0).toString(16)}.json`);
      if (c) rows.push(...scanCandidate(c, {source: 'auto'}));
    }
  }
}

const bucket = d => d == null ? '无帽' : d <= 10 ? '≤10' : d <= 20 ? '11–20' : d <= 40 ? '21–40' : '>40';
const groups = new Map();
for (const r of rows) {
  const key = `${r.accepted ? '已验收' : '未验收'}·${r.group}`;
  if (!groups.has(key)) groups.set(key, {strokes: 0, chars: new Set(), dTip: {}, dCap: {}, dBBox: {}, outside: 0, override: 0, far: []});
  const g = groups.get(key);
  g.strokes++; g.chars.add(r.char);
  const t = bucket(r.dTip); g.dTip[t] = (g.dTip[t] || 0) + 1;
  const b = bucket(r.dCap); g.dCap[b] = (g.dCap[b] || 0) + 1;
  const bb = bucket(r.dBBox); g.dBBox[bb] = (g.dBBox[bb] || 0) + 1;
  if (r.outside > 0) g.outside++;
  if (r.override) g.override++;
  if (r.dTip > 20) g.far.push(`${r.char}${r.stroke}(${r.dTip}${r.outside > 0 ? ',出区' + r.outside : ''})`);
}
console.log(`折笔 ${rows.length} 笔：`);
for (const [key, g] of [...groups.entries()].sort()) console.log(`  ${key}：${g.chars.size} 字 ${g.strokes} 笔 | 折角到顶点 ${JSON.stringify(g.dTip)} | 到帽中心 ${JSON.stringify(g.dCap)} | 到顶点横向 ${JSON.stringify(g.dBBox)} | 出区 ${g.outside} | 草稿覆盖 ${g.override}`);
if (options.list) for (const [key, g] of [...groups.entries()].sort()) if (g.far.length) console.log(`  ${key} 折角到顶点 >20：${g.far.join(' ')}`);
if (options.json) { fs.mkdirSync(path.dirname(path.resolve(options.json)), {recursive: true}); fs.writeFileSync(path.resolve(options.json), JSON.stringify({rows, summary: Object.fromEntries([...groups.entries()].map(([k, g]) => [k, {...g, chars: g.chars.size}]))}, null, 1)); console.log('已写入', options.json); }
