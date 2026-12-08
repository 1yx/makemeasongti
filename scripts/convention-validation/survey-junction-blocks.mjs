// 约定归一（交点小块的归属）：三条原生切刀围成三角时，三角面（交点小块）在已验收产物里归哪一笔。
// 按位置分类（junction-cuts.mjs 的 trianglePosition）：亻肩（竖挂在撇上，含 府 俯 这类嵌套单人旁）单列，给守卫①′定约定——
// 亻肩一致率 ≥95% 才在生成侧改取让竖拿到肩块；其余位置（撇×竖起笔 等）只报不动（OpenSpec keep-native-cuts-and-stroke-direction、complete-stroke-junction-cuts）。
//   node scripts/convention-validation/survey-junction-blocks.mjs [字表|@文件] [--json 输出] [--workers N]
// 缺省跑全部已验收字。只读 data/。
import fs from 'node:fs';
import path from 'node:path';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {endpointsFor} from '../../app/lib/bridge-core.mjs';
import {rasterize} from '../technical-validation/raster-node.mjs';
import {ctx, candidates, charlist} from '../candidate-inspection/lib.mjs';
import {nativeTriangles, adjacentStrokes, trianglePosition} from '../../app/lib/bridges/junction-cuts.mjs';
import {componentTree, strokeNodes} from '../../app/lib/stroke-prior.mjs';

const SIZE = 512;
function labelMap(strokes) {
  const L = new Int16Array(SIZE * SIZE).fill(-1);
  strokes.forEach((p, i) => { const m = rasterize([p], SIZE); for (let q = 0; q < m.length; q++) if (m[q] && L[q] < 0) L[q] = i + 1; });
  return L;
}
// 字形坐标（1024，y 轴向上、基线 900）→ 栅格像素 → 笔号（一基，0 为空）。
const owner = (L, [x, y]) => { const px = Math.floor(x * SIZE / 1024), py = Math.floor((900 - y) * SIZE / 1024); return px >= 0 && py >= 0 && px < SIZE && py < SIZE ? L[py * SIZE + px] : 0; };

const entryCount = char => ctx.catalog.characters[char].count;

// 一个字：原生三角逐处给位置、归属笔与部件。glyph.medians 已是笔顺方向（reversed 已应用），起笔在前。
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
  // 部件叶节点名按 hanzi-chai 展开（亻 可能嵌在 府 里）。
  const tree = componentTree(char, ctx.catalog.models);
  const located = tree ? strokeNodes(stored.sequence, tree, ctx.catalog.models) : null;
  const strokeNode = located?.ok ? located.strokeNode.map(n => n?.name ?? null) : null;
  const rows = triangles.map(t => {
    const ownerK = owner(L, t.centroid), adj = adjacentStrokes(t, p => owner(L, p));
    const pos = trianglePosition({names, adjacent: adj, medians: stored.glyph.medians, strokeNode});
    const {kind, vertical, slanted} = pos;
    const ownerName = ownerK ? names[ownerK - 1] : '空';
    const ownerClass = !ownerK ? '空' : ownerK === vertical ? '竖类' : ownerK === slanted ? '斜笔' : adj.includes(ownerK) ? '旁笔' : '别笔';
    const component = vertical && slanted ? `${strokeNode?.[vertical - 1] ?? '?'}/${names[vertical - 1]}${names[slanted - 1]}` : '-';
    return {kind, component, owner: ownerK, ownerName, ownerClass, adjacent: adj, names: adj.map(k => names[k - 1]), vertical, slanted,
      dy: pos.dy === null ? null : +pos.dy.toFixed(0), area: +t.area.toFixed(0), sides: t.sides.map(v => +v.toFixed(1)), centroid: t.centroid.map(v => +v.toFixed(1))};
  });
  return {char, triangles: rows};
}

if (isMainThread) {
  const argv = process.argv.slice(2);
  const jsonAt = argv.indexOf('--json'), workersAt = argv.indexOf('--workers');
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
  const kinds = [...new Set(all.map(r => r.kind))].sort((a, b) => all.filter(r => r.kind === b).length - all.filter(r => r.kind === a).length);
  console.log(`\n有效 ${results.filter(r => !r.skipped).length}，带原生三角的 ${withTriangles.length} 字、${all.length} 处`);
  for (const kind of kinds) {
    const rows = all.filter(r => r.kind === kind), n = rows.length;
    const byOwner = rows.reduce((m, r) => (m[r.ownerClass] = (m[r.ownerClass] || 0) + 1, m), {});
    const top = rows.filter(r => r.ownerClass === '竖类').length;
    console.log(`  ${kind.padEnd(7, '　')} ${String(n).padStart(4)} 处：归竖 ${top}（${(100 * top / n).toFixed(1)}%）  ${Object.entries(byOwner).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + ' ' + v).join('  ')}`);
  }
  for (const kind of kinds.filter(k => /亻肩|竖挂斜/.test(k))) {
    const rows = all.filter(r => r.kind === kind);
    const top = rows.filter(r => r.ownerClass === '竖类').length;
    console.log(`\n${kind}：竖拿到小块 ${top}/${rows.length} = ${(100 * top / rows.length).toFixed(1)}%`);
    for (const cls of ['斜笔', '旁笔', '别笔', '空']) {
      const list = rows.filter(r => r.ownerClass === cls);
      if (list.length) console.log(`  归${cls} ${list.length} 例：${list.slice(0, 60).map(r => r.char + '(' + r.component + ')').join(' ')}`);
    }
    for (const sample of ['腋', '腐', '还', '遂', '不', '伙', '仂', '俯', '府']) {
      const r = rows.find(x => x.char === sample);
      if (r) console.log(`  样板 ${sample}：归${r.ownerName}（${r.ownerClass}），部件 ${r.component}，竖起笔相对斜笔 dy=${r.dy}`);
    }
  }
  if (jsonAt >= 0) { const out = path.resolve(argv[jsonAt + 1]); fs.mkdirSync(path.dirname(out), {recursive: true}); fs.writeFileSync(out, JSON.stringify({rows: all}, null, 1)); console.log(`\n→ ${out}`); }
} else {
  parentPort.on('message', async char => { try { parentPort.postMessage(await surveyChar(char)); } catch (error) { parentPort.postMessage({char, skipped: 'error', error: error.message}); } });
}
