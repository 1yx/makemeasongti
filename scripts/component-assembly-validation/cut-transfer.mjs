// 切口迁移实验（部件优先组装可行性，2026-12-05）：用先验的配准（部件变换＋逐笔平移）把实例 S 候选里的桥端点映到目标 T，再吸附到 T 的轮廓端点、重切、逐笔比 IoU。只读 data/。
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {loadStrokePriors, verifyStrokePrior} from '../../app/lib/stroke-prior.mjs';
import {extract, endpointsFor} from '../../app/lib/bridge-core.mjs';
import {rasterize, pathToSegments} from '../technical-validation/raster-node.mjs';
const root = new URL('../../', import.meta.url).pathname;
const sha = v => createHash('sha256').update(v).digest('hex');
const read = f => fs.existsSync(root + f) ? JSON.parse(fs.readFileSync(root + f, 'utf8')) : null;
const code = c => c.codePointAt(0).toString(16);
const catalog = read('data/catalog.json');
const priors = loadStrokePriors(root + 'data', {root, rebuild: false});
const components = priors.index.components;
const SNAP = Number(process.env.SNAP || 10), SIZE = 256, LIMIT = Number(process.env.LIMIT || 300), PER = Number(process.env.PER || 6);
const bboxOf = paths => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of paths) for (const [x0, y0, x1, y1] of pathToSegments(p)) { b[0] = Math.min(b[0], x0, x1); b[1] = Math.min(b[1], y0, y1); b[2] = Math.max(b[2], x0, x1); b[3] = Math.max(b[3], y0, y1); } return b; };
const inside = (p, b, m = 2) => p[0] >= b[0] - m && p[0] <= b[2] + m && p[1] >= b[1] - m && p[1] <= b[3] + m;
const iou = (a, b) => { let i = 0, u = 0; for (let q = 0; q < a.length; q++) { if (a[q] && b[q]) i++; else if (a[q] || b[q]) u++; } return i / (i + u || 1); };
let seed = 20261205; const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
// 目标字：有干净、两笔以上部件实例的已验收字，每个部件名最多 PER 个字
const targets = new Map();
for (const [name, instances] of Object.entries(components)) for (const inst of instances) if (inst.strokes.length >= 2 && instances.some(i => i.char !== inst.char)) { if (!targets.has(inst.char)) targets.set(inst.char, []); targets.get(inst.char).push(name); }
const chars = [...targets.keys()].sort(() => random() - 0.5).slice(0, LIMIT);
const out = [];
for (const T of chars) {
  const product = read('data/reviewed/' + T + '.json'), fontInput = read('data/font-inputs/' + code(T) + '.json');
  if (!product || !fontInput?.path) continue;
  const prior = verifyStrokePrior({char: T, glyph: product, sequence: catalog.characters[T].sequence, catalog, outline: fontInput.path, priors});
  const input = {...fontInput, cap_precision: 'native', cut_style: 'straight'};
  const allEndpoints = endpointsFor(input).endpoints.map(e => e.point);
  const perName = {};
  for (const C of targets.get(T)) {
    if ((perName[C] || 0) >= PER) continue; perName[C]++;
    const mine = components[C].find(i => i.char === T);
    const g = prior.groups.find(x => x.component === C && x.trusted && x.strokes.length === mine.strokes.length);
    if (!g || g.instance.char === T) { out.push({T, C, verdict: 'no-group'}); continue; }
    const S = g.instance.char, candS = read('data/auto/' + code(S) + '.json'), productS = read('data/reviewed/' + S + '.json');
    if (!candS?.bridges || sha(JSON.stringify(candS.glyph)) !== priors.index.products[S]) { out.push({T, C, S, verdict: 'no-candidate'}); continue; }
    const sStrokes = g.instance.strokes.map(i => productS.strokes[i]), sBox = bboxOf(sStrokes);
    const bridges = candS.bridges.filter(b => b.every(p => inside(p, sBox)));
    const tStrokes = mine.strokes.map(i => product.strokes[i]), tBox = bboxOf(tStrokes);
    if (!bridges.length) { out.push({T, C, S, same: true, n: tStrokes.length, verdict: 'trivial'}); continue; }
    // 端点所在的实例笔（点在哪些笔的轮廓顶点上）
    const verticesOf = k => { const set = new Set(); for (const [x0, y0, x1, y1] of pathToSegments(sStrokes[k])) { set.add(x0 + ',' + y0); set.add(x1 + ',' + y1); } return set; };
    const vsets = sStrokes.map((_, k) => verticesOf(k));
    const shiftOf = k => prior.strokes.find(s => s.stroke === mine.strokes[k] + 1)?.shift ?? [0, 0];
    const t = g.transform, unit = 1024 / 512;
    const moved = bridges.map(b => b.map(p => {
      const base = [t.tx + t.sx * p[0], t.ty + t.sy * p[1]];
      const owners = vsets.map((set, k) => set.has(p[0] + ',' + p[1]) ? k : -1).filter(k => k >= 0);
      if (!owners.length) return base;
      const shifts = owners.map(k => shiftOf(k));
      return [base[0] + unit * shifts.reduce((a, s) => a + s[0], 0) / shifts.length, base[1] - unit * shifts.reduce((a, s) => a + s[1], 0) / shifts.length];
    }));
    const endpoints = allEndpoints.filter(p => inside(p, tBox, SNAP + 10));
    // 吸附不到现有端点就算失败：T 的轮廓在对应位置没有凹角端点（圆角接点），要自动构造端点才能继续，本实验不做。
    let unsnapped = 0, maxShift = 0;
    const snapped = moved.map(b => b.map(p => { let best = null, d = Infinity; for (const q of endpoints) { const dd = Math.hypot(q[0] - p[0], q[1] - p[1]); if (dd < d) { d = dd; best = q; } } if (d > SNAP) { unsnapped++; return null; } maxShift = Math.max(maxShift, d); return best; }));
    const usable = [...new Set(snapped.filter(b => b[0] && b[1]).map(b => b.map(p => p.join(',')).sort().join('|')))].map(k => k.split('|').map(s => s.split(',').map(Number)));
    if (unsnapped) { out.push({T, C, S, n: tStrokes.length, bridges: bridges.length, quality: g.quality, verdict: 'snap-fail', unsnapped, maxShift: Math.round(maxShift)}); continue; }
    let extracted;
    try { extracted = extract(input, usable); } catch (error) { out.push({T, C, S, n: tStrokes.length, verdict: 'extract-error', error: error.message.slice(0, 50)}); continue; }
    const regions = extracted.raw.filter(p => { const b = bboxOf([p]); return inside([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], tBox, 6); });
    const regionMasks = regions.map(p => rasterize([p], SIZE)), strokeMasks = tStrokes.map(p => rasterize([p], SIZE));
    const matched = strokeMasks.map(m => Math.max(...regionMasks.map(r => iou(m, r))));
    const minIou = Math.min(...matched);
    out.push({T, C, S, n: tStrokes.length, bridges: bridges.length, quality: g.quality, maxShift: Math.round(maxShift), regions: regions.length, minIou: +minIou.toFixed(2), verdict: regions.length === tStrokes.length && minIou >= 0.9 ? 'ok' : regions.length !== tStrokes.length ? 'count' : 'iou'});
  }
}
const tally = {}; for (const r of out) tally[r.verdict] = (tally[r.verdict] || 0) + 1;
console.log(JSON.stringify({pairs: out.length, chars: chars.length, ...tally}));
const byComp = {}; for (const r of out) { const c = byComp[r.C] ||= {ok: 0, trivial: 0, n: 0}; c.n++; if (r.verdict === 'ok') c.ok++; if (r.verdict === 'trivial') c.trivial++; }
console.log('部件 ok+trivial/总:', Object.entries(byComp).sort((a, b) => b[1].n - a[1].n).slice(0, 24).map(([k, v]) => `${k.replace(/[\uE000-\uF8FF]/g, c => '+' + c.codePointAt(0).toString(16))} ${v.ok}+${v.trivial}/${v.n}`).join('  '));
const nonTrivial = out.filter(r => r.verdict !== 'trivial' && r.verdict !== 'no-group' && r.verdict !== 'no-candidate');
console.log('非平凡对里 ok 占比:', Math.round(100 * nonTrivial.filter(r => r.verdict === 'ok').length / Math.max(1, nonTrivial.length)) + '%', '；吸附失败里平均最大偏移:', Math.round(nonTrivial.filter(r => r.verdict === 'snap-fail').reduce((a, r) => a + (r.maxShift || 0), 0) / Math.max(1, nonTrivial.filter(r => r.verdict === 'snap-fail').length)));
console.log('非 ok 样例:', nonTrivial.filter(r => r.verdict !== 'ok').slice(0, 10).map(r => `${r.T}←${r.S}(${r.C.replace(/[\uE000-\uF8FF]/g, c => '+' + c.codePointAt(0).toString(16))}) ${r.verdict}${r.minIou != null ? ' minIoU ' + r.minIou + ' 区 ' + r.regions + '/' + r.n : ''}${r.unsnapped ? ' 未吸附 ' + r.unsnapped + '/' + r.bridges : ''}`).join('；'));
fs.writeFileSync(root + 'data/tmp/component-assembly-cut-transfer.json', JSON.stringify(out, null, 1));
