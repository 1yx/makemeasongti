// 审图页：把同一张候选 SVG 以多个视图拼成一页——左侧全字，右侧若干个按桥端点聚簇自动取出的交叉／接点放大窗。
// 看图的人在整图上会漏掉撇根、连接桥这类细节（磨 的横竖交叉带、鳞 的米交叉），放大窗按接点取而不是按部件方框。
import {endpointsFor} from '../../app/lib/bridge-core.mjs';
import {candidateSvg, wideColors} from './lib.mjs';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const same = (a, b) => dist(a, b) < 0.05;

// 候选桥与原生桥的端点先按「同一条桥」连成簇，再把相距 link 以内的簇合并；每簇包围盒外扩 pad。
// 按簇内桥数、面积排序取前 limit 个；窗内出现中线采样点的笔号用于标题。
export function junctionWindows(candidate, input, {link = 60, pad = 40, limit = 6} = {}) {
  const native = endpointsFor({...input, cut_style: 'straight'}).bridges;
  const bridges = [...candidate.bridges];
  for (const b of native) if (!bridges.some(c => c.every(p => b.some(q => same(p, q))))) bridges.push(b);
  const parent = bridges.map((_, i) => i);
  const find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
  // 端点相同的桥并簇
  for (let i = 0; i < bridges.length; i++) for (let j = i + 1; j < bridges.length; j++) {
    if (bridges[i].some(p => bridges[j].some(q => same(p, q)))) parent[find(i)] = find(j);
  }
  // 距离 link 以内并簇（单链接）
  for (let i = 0; i < bridges.length; i++) for (let j = i + 1; j < bridges.length; j++) {
    if (find(i) !== find(j) && bridges[i].some(p => bridges[j].some(q => dist(p, q) <= link))) parent[find(i)] = find(j);
  }
  const groups = new Map();
  bridges.forEach((b, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(b); });
  const medians = candidate.glyph.medians;
  const windows = [...groups.values()].map(bs => {
    const pts = bs.flat();
    const x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0]));
    const y0 = Math.min(...pts.map(p => p[1])), y1 = Math.max(...pts.map(p => p[1]));
    const box = [Math.max(0, x0 - pad), Math.max(0, y0 - pad), Math.min(1024, x1 + pad), Math.min(900, y1 + pad)];
    const inside = p => p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3];
    // 中线采样点稀疏（相邻两点可相距 300px），沿线段每 8px 取样再数落在窗内的次数。
    const samples = m => m.flatMap((p, k) => {
      if (!k) return [p];
      const q = m[k - 1], n = Math.max(1, Math.ceil(dist(p, q) / 8));
      return Array.from({length: n}, (_, t) => [q[0] + (p[0] - q[0]) * (t + 1) / n, q[1] + (p[1] - q[1]) * (t + 1) / n]);
    });
    const strokes = medians.map((m, i) => m && samples(m).filter(inside).length).map((hits, i) => ({i, hits})).filter(s => s.hits > 0).sort((a, b) => b.hits - a.hits).map(s => s.i);
    return {box, bridges: bs.length, points: pts.length, strokes, title: strokes.length ? `${strokes.slice(0, 2).map(i => `${i + 1}${candidate.sequence[i][0]}`).join(' × ')} @(${Math.round((x0 + x1) / 2)},${Math.round((y0 + y1) / 2)})` : `桥 ${bs.length} 条`};
  });
  windows.sort((a, b) => b.bridges - a.bridges || (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]) - (a.box[2] - a.box[0]) * (a.box[3] - a.box[1]));
  return windows.slice(0, limit);
}

// 把字形坐标的窗（y 向上）换成渲染图像素坐标（y 向下，基线在 900）。
const imageView = box => ({left: box[0], top: 900 - box[3], width: box[2] - box[0], height: box[3] - box[1]});

// 一页 HTML：左全字，右 N 窗（每窗 window 像素宽），每窗标题。同一个 SVG 复用，不裁像素。
export function reviewPageHtml(candidate, input, windows, {window = 360, gap = 16, columns = 2} = {}) {
  const svg = candidateSvg(candidate, input, {palette: wideColors, regionNumbers: true});
  const cell = (w, k) => {
    const v = imageView(w.box), scale = window / v.width, height = Math.round(v.height * scale);
    return `<figure style="margin:0;width:${window}px"><figcaption style="font:14px sans-serif;height:20px">${k + 1}. ${w.title}（桥 ${w.bridges}）</figcaption><div style="position:relative;width:${window}px;height:${height}px;overflow:hidden;border:1px solid #333"><div style="position:absolute;left:0;top:0;width:1024px;height:1024px;transform:scale(${scale}) translate(${-v.left}px,${-v.top}px);transform-origin:0 0">${svg}</div></div></figure>`;
  };
  const figures = windows.map(cell).join('');
  const rows = Math.ceil(windows.length / columns), rightHeight = rows * (window + 40);
  return `<!doctype html><body style="margin:0;background:#fff;font-family:sans-serif"><div style="display:flex;gap:${gap}px;padding:${gap}px;align-items:flex-start"><div style="width:1024px;flex:none">${svg}<div style="font:15px sans-serif;padding:4px">${candidate.char ?? ''} rev ${candidate.revision ? candidate.revision.slice(0, 8) : '-'} ${candidate.method ?? ''} ${candidate.glyph.strokes.length} 笔</div></div><div style="display:grid;grid-template-columns:repeat(${columns},${window}px);gap:${gap}px">${figures}</div></div></body>`;
}

export async function reviewPagePng(page, html, file) {
  await page.setContent(html, {waitUntil: 'load'});
  await page.setViewportSize({width: 1024 + 2 * 360 + 64, height: 1100});
  await page.screenshot({path: file, fullPage: true});
}
