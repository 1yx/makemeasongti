// 约定归一（交点小块的归属）：三条原生切刀围成三角时，三角面（交点小块）在已验收产物里归哪一笔。
// 按交点旁有没有「起笔落在三角附近的竖类笔」与「斜笔（撇、捺）」分类统计，给守卫①′（D5）定约定：一致率 ≥95% 才写进生成侧。
//   node scripts/convention-validation/survey-junction-blocks.mjs [字表|@文件] [--json 输出] [--workers N]
// 缺省跑全部已验收字。只读 data/。
import fs from 'node:fs';
import path from 'node:path';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {endpointsFor} from '../../app/lib/bridge-core.mjs';
import {rasterize} from '../technical-validation/raster-node.mjs';
import {ctx, candidates, charlist} from '../candidate-inspection/lib.mjs';

const SIZE = 512;
const MATCH = 1.5;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const samePoint = (a, b) => dist(a, b) < MATCH;
const isVertical = name => name.startsWith('竖');
const isSlanted = name => name.startsWith('撇') || name.startsWith('捺');

function labelMap(strokes) {
  const L = new Int16Array(SIZE * SIZE).fill(-1);
  strokes.forEach((p, i) => { const m = rasterize([p], SIZE); for (let q = 0; q < m.length; q++) if (m[q] && L[q] < 0) L[q] = i + 1; });
  return L;
}
// 字形坐标（1024，y 轴向上、基线 900）→ 栅格像素 → 笔号（一基，0 为空）。
const owner = (L, [x, y]) => { const px = Math.floor(x * SIZE / 1024), py = Math.floor((900 - y) * SIZE / 1024); return px >= 0 && py >= 0 && px < SIZE && py < SIZE ? L[py * SIZE + px] : 0; };

// 原生切刀两两共端点、三个端点互不相同即三角；只要面积不太小、边长不太长的交点小块。
export function nativeTriangles(native, {maxSide = 110, minArea = 20} = {}) {
  const out = [];
  for (let i = 0; i < native.length; i++) for (let j = i + 1; j < native.length; j++) for (let k = j + 1; k < native.length; k++) {
    const [a, b, c] = [native[i], native[j], native[k]];
    const shared = (u, v) => u.find(p => v.some(q => samePoint(p, q)));
    const sab = shared(a, b), sbc = shared(b, c), sca = shared(c, a);
    if (!sab || !sbc || !sca || samePoint(sab, sbc) || samePoint(sab, sca) || samePoint(sbc, sca)) continue;
    const P = sab, R = sbc, Q = sca;
    const sides = [dist(P, Q), dist(P, R), dist(Q, R)];
    if (Math.max(...sides) > maxSide) continue;
    const area = Math.abs((Q[0] - P[0]) * (R[1] - P[1]) - (R[0] - P[0]) * (Q[1] - P[1])) / 2;
    if (area < minArea) continue;
    out.push({P, Q, R, sides, area, centroid: [(P[0] + Q[0] + R[0]) / 3, (P[1] + Q[1] + R[1]) / 3]});
  }
  return out;
}

// 三角外 6–14 单位一圈的探测点归属 = 交点旁的笔。
function adjacentStrokes(L, t) {
  const {centroid: c, P, Q, R} = t, owners = new Set();
  const radius = Math.max(...t.sides) / 2 + 14;
  for (let i = 0; i < 72; i++) {
    const ang = i * Math.PI / 36;
    for (const r of [radius - 8, radius]) {
      const p = [c[0] + r * Math.cos(ang), c[1] + r * Math.sin(ang)];
      // 只取落在三角外的点
      const inside = [[P, Q], [Q, R], [R, P]].every(([a, b]) => ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) * ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) > 0);
      if (!inside) { const o = owner(L, p); if (o > 0) owners.add(o); }
    }
  }
  return [...owners];
}

const entryCount = char => ctx.catalog.characters[char].count;

export async function surveyChar(char) {
  const stored = candidates.stored(char);
  if (!stored?.glyph?.medians?.length || !stored.raw?.length || stored.raw.length !== entryCount(char)) return {char, skipped: 'no_candidate'};
  if (!candidates.accepted(stored)) return {char, skipped: 'not_accepted'};
  const input = await candidates.inputFor(char);
  const native = endpointsFor({...input, cap_precision: 'native', cut_style: 'straight'}).bridges;
  const triangles = nativeTriangles(native);
  if (!triangles.length) return {char, triangles: []};
  const names = stored.sequence.map(s => s[0]);
  const L = labelMap(stored.glyph.strokes);
  const medians = stored.glyph.medians;
  // glyph.medians 已是笔顺方向（reversed 已应用），起笔在前。
  const directed = k => medians[k];
  const rows = triangles.map(t => {
    const ownerK = owner(L, t.centroid), adj = adjacentStrokes(L, t);
    // 起笔落在三角附近：起笔点到最近三角顶点 <60（竖拿到小块时起笔在最远的角上，离质心可达 60 以上）。
    const verticals = adj.filter(k => isVertical(names[k - 1]) && [t.P, t.Q, t.R].some(v => dist(directed(k - 1)[0], v) < 60));
    const slanted = adj.filter(k => isSlanted(names[k - 1]));
    const kind = verticals.length && slanted.length ? '竖起笔×斜笔' : adj.some(k => isVertical(names[k - 1])) && slanted.length ? '竖×斜笔' : '其他';
    const ownerName = ownerK ? names[ownerK - 1] : '空';
    const ownerClass = !ownerK ? '空' : verticals.includes(ownerK) ? '竖类' : slanted.includes(ownerK) ? '斜笔' : adj.includes(ownerK) ? '旁笔' : '别笔';
    return {kind, owner: ownerK, ownerName, ownerClass, adjacent: adj, names: adj.map(k => names[k - 1]), verticals, slanted, area: +t.area.toFixed(0), sides: t.sides.map(v => +v.toFixed(1)), centroid: t.centroid.map(v => +v.toFixed(1))};
  });
  return {char, triangles: rows};
}
function tallyRows(all) {
  const t = {};
  const add = (key, cls) => { (t[key] ||= {})[cls] = (t[key][cls] || 0) + 1; };
  for (const r of all) for (const row of r.triangles) add(row.kind, row.ownerClass);
  return t;
}

if (isMainThread) {
  const argv = process.argv.slice(2);
  const jsonAt = argv.indexOf('--json'), workersAt = argv.indexOf('--workers');
  const out = jsonAt > 0 ? argv[jsonAt + 1] : null;
  const jobs = Math.max(1, Math.min(workersAt > 0 ? Number(argv[workersAt + 1]) : 6, 8));
  const skip = new Set([jsonAt, workersAt].filter(i => i >= 0).map(i => i + 1));
  const rest = argv.filter((a, i) => !a.startsWith('--') && !skip.has(i));
  const chars = rest.length ? charlist(rest).chars : fs.readdirSync(path.join(ctx.dir, 'reviewed')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).filter(c => ctx.catalog.characters[c]).sort();
  console.log(`已验收 ${chars.length} 字，${jobs} 线程`);
  let results;
  if (jobs === 1) { results = []; for (const c of chars) results.push(await surveyChar(c)); }
  else {
    const queue = [...chars], collected = new Map();
    await Promise.all(Array.from({length: jobs}, () => new Promise((resolve, reject) => {
      const w = new Worker(new URL(import.meta.url), {workerData: {}});
      w.on('message', r => { collected.set(r.char, r); const next = queue.shift(); if (next) w.postMessage(next); else { w.terminate(); resolve(); } });
      w.on('error', reject);
      w.postMessage(queue.shift());
    })));
    results = chars.map(c => collected.get(c)).filter(Boolean);
  }
  const withTriangles = results.filter(r => !r.skipped && r.triangles.length);
  const all = withTriangles.flatMap(r => r.triangles.map(row => ({char: r.char, ...row})));
  const t = tallyRows(withTriangles);
  console.log(`\n有效 ${results.filter(r => !r.skipped).length}，带原生三角的 ${withTriangles.length} 字、${all.length} 处`);
  for (const [kind, cls] of Object.entries(t).sort((a, b) => Object.values(b[1]).reduce((s, v) => s + v) - Object.values(a[1]).reduce((s, v) => s + v))) {
    const n = Object.values(cls).reduce((s, v) => s + v, 0);
    console.log(`  ${kind.padEnd(6, '　')} ${String(n).padStart(4)} 处：${Object.entries(cls).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}（${(100 * v / n).toFixed(1)}%）`).join('  ')}`);
  }
  for (const kind of ['竖起笔×斜笔', '竖×斜笔']) {
    const rows = all.filter(r => r.kind === kind);
    if (!rows.length) continue;
    const top = rows.filter(r => r.ownerClass === '竖类').length;
    console.log(`\n${kind}：竖类拿到小块 ${top}/${rows.length} = ${(100 * top / rows.length).toFixed(1)}%`);
    for (const cls of ['斜笔', '旁笔', '别笔', '空']) {
      const ex = rows.filter(r => r.ownerClass === cls).slice(0, 40).map(r => `${r.char}(归${r.ownerName})`);
      if (ex.length) console.log(`  归${cls} ${rows.filter(r => r.ownerClass === cls).length} 例：${ex.join(' ')}`);
    }
  }
  if (out) { fs.mkdirSync(path.dirname(path.resolve(out)), {recursive: true}); fs.writeFileSync(path.resolve(out), JSON.stringify({summary: t, rows: all}, null, 1)); console.log(`\n→ ${out}`); }
} else {
  parentPort.on('message', async char => { try { parentPort.postMessage(await surveyChar(char)); } catch (error) { parentPort.postMessage({char, skipped: 'error', error: error.message}); } });
}
