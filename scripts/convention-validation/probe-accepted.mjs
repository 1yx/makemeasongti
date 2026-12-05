// 约定归一（第一步：只统计）：口、日、艹、木 四类部件在已验收数据里的切法，用探测点落在哪一笔来分类。只读 data/。
import fs from 'node:fs';
import {loadStrokePriors} from '../../app/lib/stroke-prior.mjs';
import {rasterize, pathToSegments} from '../technical-validation/raster-node.mjs';
const root = new URL('../../', import.meta.url).pathname;
const read = f => fs.existsSync(root + f) ? JSON.parse(fs.readFileSync(root + f, 'utf8')) : null;
const priors = loadStrokePriors(root + 'data', {root, rebuild: false});
const SIZE = 512;
const bboxOf = paths => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of paths) for (const [x0, y0, x1, y1] of pathToSegments(p)) { b[0] = Math.min(b[0], x0, x1); b[1] = Math.min(b[1], y0, y1); b[2] = Math.max(b[2], x0, x1); b[3] = Math.max(b[3], y0, y1); } return b; };
function labelMap(strokes) {
  const L = new Int16Array(SIZE * SIZE).fill(-1);
  strokes.forEach((path, i) => { const m = rasterize([path], SIZE); for (let q = 0; q < m.length; q++) if (m[q] && L[q] < 0) L[q] = i + 1; });
  return L;
}
const owner = (L, [x, y]) => { const px = Math.floor(x * SIZE / 1024), py = Math.floor((900 - y) * SIZE / 1024); return px >= 0 && py >= 0 && px < SIZE && py < SIZE ? L[py * SIZE + px] : 0; };
const rel = (b, fx, fy) => [b[0] + fx * (b[2] - b[0]), b[1] + fy * (b[3] - b[1])];
const tally = (map, key) => { map[key] = (map[key] || 0) + 1; };
const show = o => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join('  ');
const out = {};
// 口：竖(1) 横折(2) 横(3)；日：竖 横折 横 横
for (const [name, expect] of [['口', ['竖', '横折', '横']], ['日', ['竖', '横折', '横', '横']]]) {
  const t = {TL: {}, TR: {}, BR: {}, BL: {}, byPos: {}}, byContext = {};
  let n = 0;
  for (const inst of priors.index.components[name] || []) {
    if (inst.strokes.length !== expect.length) continue;
    const product = read('data/reviewed/' + inst.char + '.json'); if (!product) continue;
    const strokes = inst.strokes.map(i => product.strokes[i]);
    if (strokes.some(s => !s)) continue;
    const L = labelMap(strokes), b = bboxOf(strokes);
    const name_ = k => k > 0 ? expect[k - 1] : '无';
    const tl = name_(owner(L, rel(b, 0.07, 0.93))), tr = name_(owner(L, rel(b, 0.93, 0.93))), br = owner(L, rel(b, 0.93, 0.07)) ? name_(owner(L, rel(b, 0.93, 0.07))) : '无', bl = name_(owner(L, rel(b, 0.07, 0.07)));
    // 右下角在多数字里不是端点相接而是横折的竖与底横相交：探测点取框内一点
    n++;
    tally(t.TL, tl); tally(t.TR, tr); tally(t.BR, br); tally(t.BL, bl);
    const key = `左上${tl}／右下${br}／左下${bl}`;
    tally(t.byPos, key);
    tally(byContext, (inst.context || '根').split('|').slice(0, 2).join('|') + ' ' + key);
  }
  out[name] = {n, ...t, byContext};
}
// 艹：横(1) 竖(2) 竖(3)：交叉块归谁
{
  const t = {cross: {}, pattern: {}};
  let n = 0;
  for (const inst of priors.index.components['艹'] || []) {
    if (inst.strokes.length !== 3) continue;
    const product = read('data/reviewed/' + inst.char + '.json'); if (!product) continue;
    const strokes = inst.strokes.map(i => product.strokes[i]);
    const L = labelMap(strokes), bh = bboxOf([strokes[0]]);
    const cx = [bboxOf([strokes[1]]), bboxOf([strokes[2]])].map(b => (b[0] + b[2]) / 2);
    const cy = (bh[1] + bh[3]) / 2;
    const owners = cx.map(x => owner(L, [x, cy]));
    n++;
    const key = owners.map(o => o === 1 ? '横' : o === 2 || o === 3 ? '竖' : o === 0 ? '空' : '?').join('＋');
    tally(t.cross, key);
  }
  out['艹'] = {n, ...t};
}
// 木：横(1) 竖(2) 撇(3) 捺(4)：横竖交叉块归谁；撇捺根部的归属
{
  const t = {cross: {}, root: {}};
  let n = 0;
  for (const inst of priors.index.components['木'] || []) {
    if (inst.strokes.length !== 4) continue;
    const product = read('data/reviewed/' + inst.char + '.json'); if (!product) continue;
    const strokes = inst.strokes.map(i => product.strokes[i]);
    const L = labelMap(strokes), bh = bboxOf([strokes[0]]), bv = bboxOf([strokes[1]]);
    const c = [(bv[0] + bv[2]) / 2, (bh[1] + bh[3]) / 2];
    const rootPt = [(bv[0] + bv[2]) / 2, bh[1] - 0.12 * (bv[3] - bv[1])];
    n++;
    tally(t.cross, owner(L, c) === 1 ? '横' : owner(L, c) === 2 ? '竖' : owner(L, c) ? '撇捺' : '空');
    tally(t.root, owner(L, rootPt) === 2 ? '竖' : owner(L, rootPt) === 3 ? '撇' : owner(L, rootPt) === 4 ? '捺' : owner(L, rootPt) ? '?' : '空');
  }
  out['木'] = {n, ...t};
}
for (const [name, r] of Object.entries(out)) {
  console.log(`== ${name}（${r.n} 个实例）`);
  for (const key of ['TL', 'TR', 'BR', 'BL', 'cross', 'root']) if (r[key]) console.log(`  ${key}: ${show(r[key])}`);
  if (r.byPos) console.log('  组合:', show(r.byPos));
  if (r.byContext) console.log('  按位置（前两类）:', Object.entries(r.byContext).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k.replace(/[\uE000-\uF8FF]/g, c => '+' + c.codePointAt(0).toString(16))}:${v}`).join('  '));
}
