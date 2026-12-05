// 约定归一（第二步）：积压候选里 口、日、艹、木 违反已验收约定的比例。只读 data/。
import fs from 'node:fs';
import {loadStrokePriors, componentTree, strokeNodes} from '../../app/lib/stroke-prior.mjs';
import {rasterize, pathToSegments} from '../technical-validation/raster-node.mjs';
const root = new URL('../../', import.meta.url).pathname;
const read = f => fs.existsSync(root + f) ? JSON.parse(fs.readFileSync(root + f, 'utf8')) : null;
const catalog = read('data/catalog.json');
const priors = loadStrokePriors(root + 'data', {root, rebuild: false});
const bboxOf = paths => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of paths) for (const [x0, y0, x1, y1] of pathToSegments(p)) { b[0] = Math.min(b[0], x0, x1); b[1] = Math.min(b[1], y0, y1); b[2] = Math.max(b[2], x0, x1); b[3] = Math.max(b[3], y0, y1); } return b; };
const show = o => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join('  ');
const list = fs.readFileSync(root + 'data/tmp/prior-coverable.charList.txt', 'utf8').split('');
const tally = {口: {}, 日: {}, 艹: {}, 木: {}}, perChar = {};
const n = {口: 0, 日: 0, 艹: 0, 木: 0};
for (const char of list) {
  const cand = read('data/auto/' + char.codePointAt(0).toString(16) + '.json');
  if (!cand?.glyph?.strokes?.length || cand.glyph.strokes.length !== catalog.characters[char].sequence.length) continue;
  const located = strokeNodes(catalog.characters[char].sequence, componentTree(char, catalog.models), catalog.models);
  if (!located.ok) continue;
  // 每个节点名下的笔画（按节点对象分组）
  const groups = new Map();
  located.strokeNode.forEach((node, i) => { if (!groups.has(node)) groups.set(node, []); groups.get(node).push(i); });
  for (const [node, idx] of groups) {
    const name = node.name;
    if (!(name in tally)) continue;
    const expect = {口: 3, 日: 4, 艹: 3, 木: 4}[name];
    if (idx.length !== expect) continue;
    const strokes = idx.map(i => cand.glyph.strokes[i]);
    const boxes = strokes.map(p => bboxOf([p])), b = bboxOf(strokes);
    const W = b[2] - b[0], H = b[3] - b[1], eps = 0.06;
    let verdict = 'ok';
    if (name === '口' || name === '日') {
      const v = boxes[0], f = boxes[1];
      if (b[3] - v[3] >= eps * H) verdict = '左上角竖不到顶';
      else if (v[1] - b[1] >= eps * H) verdict = '左下角竖不到底';
    } else {
      // 交叉块归谁：横(1) 与 竖(2) 的交叉中心落在哪一笔
      const L = new Int16Array(256 * 256).fill(-1);
      strokes.forEach((path, i) => { const m = rasterize([path], 256); for (let q = 0; q < m.length; q++) if (m[q] && L[q] < 0) L[q] = i + 1; });
      const bh = boxes[0], bv = boxes[1];
      const cx = (name === '艹') ? [boxes[1], boxes[2]].map(x => (x[0] + x[2]) / 2) : [(bv[0] + bv[2]) / 2];
      const cy = (bh[1] + bh[3]) / 2;
      const owners = cx.map(x => { const px = Math.floor(x * 256 / 1024), py = Math.floor((900 - cy) * 256 / 1024); return px >= 0 && py >= 0 && px < 256 && py < 256 ? L[py * 256 + px] : 0; });
      if (owners.some(o => o !== 2 && o !== (name === '艹' ? 3 : 2))) verdict = owners.some(o => o === 1) ? '交叉块归横' : owners.some(o => o === 0) ? '交叉中心空' : '交叉块归别笔';
    }
    n[name]++; tally[name][verdict] = (tally[name][verdict] || 0) + 1;
    if (verdict !== 'ok') (perChar[char] ||= []).push(name + verdict);
  }
}
for (const name of Object.keys(tally)) console.log(`== 积压候选里的 ${name}（${n[name]} 处）: ${show(tally[name])}`);
const bad = Object.keys(perChar).length;
console.log(`违反约定的字：${bad}／${list.length}`);
fs.writeFileSync(root + 'data/tmp/convention-violations.json', JSON.stringify(perChar, null, 1));
