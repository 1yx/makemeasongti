// 约定归一（口、日）：按各笔轮廓伸到部件外框哪条边来分类角部归属。只读 data/。
import fs from 'node:fs';
import {loadStrokePriors} from '../../app/lib/stroke-prior.mjs';
import {pathToSegments} from '../technical-validation/raster-node.mjs';
const root = new URL('../../', import.meta.url).pathname;
const read = f => fs.existsSync(root + f) ? JSON.parse(fs.readFileSync(root + f, 'utf8')) : null;
const priors = loadStrokePriors(root + 'data', {root, rebuild: false});
const bboxOf = paths => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of paths) for (const [x0, y0, x1, y1] of pathToSegments(p)) { b[0] = Math.min(b[0], x0, x1); b[1] = Math.min(b[1], y0, y1); b[2] = Math.max(b[2], x0, x1); b[3] = Math.max(b[3], y0, y1); } return b; };
const show = o => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join('  ');
for (const [name, expect] of [['口', ['竖', '横折', '横']], ['日', ['竖', '横折', '横', '横']]]) {
  const t = {TL: {}, BL: {}, BR: {}, combo: {}, byTier: {}};
  let n = 0;
  for (const inst of priors.index.components[name] || []) {
    if (inst.strokes.length !== expect.length) continue;
    const product = read('data/reviewed/' + inst.char + '.json'); if (!product) continue;
    const strokes = inst.strokes.map(i => product.strokes[i]);
    const boxes = strokes.map(p => bboxOf([p])), b = bboxOf(strokes);
    const W = b[2] - b[0], H = b[3] - b[1], eps = 0.06;
    const v = boxes[0], f = boxes[1], bottom = name === '口' ? boxes[2] : boxes[3];
    const vTop = b[3] - v[3] < eps * H, vBottom = v[1] - b[1] < eps * H, fBottom = f[1] - b[1] < eps * H, hRight = b[2] - bottom[2] < eps * W;
    const TL = vTop ? '竖到顶' : '竖不到顶（横折带角）';
    const BL = vBottom ? '竖到底' : '竖不到底（横带角）';
    const BR = fBottom ? '横折到底' : hRight ? '底横到右' : '都不到位';
    n++; t.TL[TL] = (t.TL[TL] || 0) + 1; t.BL[BL] = (t.BL[BL] || 0) + 1; t.BR[BR] = (t.BR[BR] || 0) + 1;
    const key = `${TL}／${BL}／${BR}`; t.combo[key] = (t.combo[key] || 0) + 1;
    const tier = read('data/catalog.json').characters[inst.char]?.tier; const k2 = `${tier} ${key}`; t.byTier[k2] = (t.byTier[k2] || 0) + 1;
    // 数值分布：竖顶离外框顶的距离／高度
    (t.gaps ||= []).push(+((b[3] - v[3]) / H).toFixed(3));
  }
  console.log(`== ${name}（${n}）\n  左上角: ${show(t.TL)}\n  左下角: ${show(t.BL)}\n  右下角: ${show(t.BR)}\n  组合: ${show(t.combo)}`);
  const g = t.gaps.sort((a, b) => a - b); console.log('  竖顶离框顶（按高度归一）分位：p50', g[g.length >> 1], 'p90', g[Math.floor(g.length * 0.9)], 'max', g.at(-1));
}
