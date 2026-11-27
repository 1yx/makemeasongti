// 把手描中线（data/manual/<字>.json 的 trace）变成平滑的中线覆盖：按弧长重采样，按最大转折分成两段，各自做滑动平均去手抖，
// 再按 2.5px 容差简化；折尖不照抄手描（会绕圈或带钩），统一取区域笔尖帽的中心：中线走到笔尖区域的正中，再折回去。
// 区域外的点沿前一点收进笔画轮廓；起止点对齐候选的端点。
//   node scripts/candidate-inspection/trace-median.mjs 字 笔号=手描序号[ 笔号=手描序号…] [--apply] [--window 20]
// 手描序号从 1 起；--apply 直接写入草稿的 median_overrides 并经服务重建候选；不带则只打印并写入 /tmp/mmasg/<字>-trace-medians.json。
import fs from 'node:fs';
import {read, polygons, within, parseArgs, API, api} from './lib.mjs';

const argv0 = process.argv.slice(2);
const {chars, options} = parseArgs(argv0.filter(a => !/^\d+=\d+$/.test(a)), {flagOptions: ['--apply'], valueOptions: ['--window']});
if (chars.length !== 1) throw Error('用法：node scripts/candidate-inspection/trace-median.mjs 字 笔号=手描序号 […] [--apply] [--window 20]');
const char = chars[0], window_ = Number(options.window || 20);
const manual = JSON.parse(fs.readFileSync(`data/manual/${char}.json`, 'utf8'));
const candidate = read(`data/auto/${char.codePointAt(0).toString(16)}.json`);
const manualMap = argv0.filter(a => /^\d+=\d+$/.test(a)).map(a => a.split('=').map(Number));
if (!manualMap.length) throw Error('缺少 笔号=手描序号');

const unit = v => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };
const resampleBy = (line, step) => {
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum.at(-1) + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const out = [];
  let j = 0;
  for (let s = 0; s <= cum.at(-1); s += step) {
    while (j < cum.length - 2 && cum[j + 1] < s) j++;
    const t = (s - cum[j]) / ((cum[j + 1] - cum[j]) || 1);
    out.push([line[j][0] + (line[j + 1][0] - line[j][0]) * t, line[j][1] + (line[j + 1][1] - line[j][1]) * t]);
  }
  out.push(line.at(-1));
  return out;
};
const turnAt = (line, i, w) => { const a = unit([line[i][0] - line[i - w][0], line[i][1] - line[i - w][1]]), b = unit([line[i + w][0] - line[i][0], line[i + w][1] - line[i][1]]); return Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1]))); };
const cornerOf = (line, w) => { let best = {i: w, a: -1}; for (let i = w; i < line.length - w; i++) { const a = turnAt(line, i, w); if (a > best.a) best = {i, a}; } return best; };
const smooth = (line, w) => line.map((_, i) => { const lo = Math.max(0, i - w), hi = Math.min(line.length - 1, i + w); let x = 0, y = 0; for (let j = lo; j <= hi; j++) { x += line[j][0]; y += line[j][1]; } return [x / (hi - lo + 1), y / (hi - lo + 1)]; });
const simplify = (line, tol) => {
  const keep = new Set([0, line.length - 1]);
  const recurse = (a, b) => {
    let maxD = 0, idx = -1;
    for (let i = a + 1; i < b; i++) { const p = line[i], s = line[a], e = line[b], dx = e[0] - s[0], dy = e[1] - s[1], L = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p[0] - s[0]) * dx + (p[1] - s[1]) * dy) / L)); const d = Math.hypot(p[0] - s[0] - t * dx, p[1] - s[1] - t * dy); if (d > maxD) { maxD = d; idx = i; } }
    if (maxD > tol && idx > 0) { keep.add(idx); recurse(a, idx); recurse(idx, b); }
  };
  recurse(0, line.length - 1);
  return [...keep].sort((a, b) => a - b).map(i => line[i]);
};

const overrides = {};
for (const [stroke, traceIndex] of manualMap) {
  const trace = manual.medians[traceIndex - 1];
  const k = stroke - 1, current = candidate.glyph.medians[k];
  if (!trace || !current) throw Error(`笔${stroke}或手描第${traceIndex}条不存在`);
  // 手描方向与候选相反时调转
  const line = Math.hypot(trace[0][0] - current[0][0], trace[0][1] - current[0][1]) > Math.hypot(trace.at(-1)[0] - current[0][0], trace.at(-1)[1] - current[0][1]) ? [...trace].reverse() : trace;
  const fine = resampleBy(line, 3);
  const corner = cornerOf(fine, window_);
  const poly = polygons(candidate.raw[candidate.order[k]]);
  // 折尖：区域在折尖方向上最远的顶点往里 10px 处那条弦的中点（撇折的折尖在最左，横撇在最右）。
  const {tool} = await import('../../scripts/upstream-vector-validation/tool.mjs');
  const vertices = tool.svg.getPolygonApproximation(tool.svg.convertSVGPathToPaths(candidate.raw[candidate.order[k]])[0], 2);
  const sign = candidate.sequence[k][0] === '横撇' ? 1 : -1;
  const extreme = vertices.reduce((best, p) => sign * p[0] > sign * best[0] ? p : best, vertices[0]);
  let fold = null;
  for (const inset of [10, 14, 18, 24, 30]) {
    const x = extreme[0] - sign * inset, runs = [];
    let run = null;
    for (let y = Math.min(...vertices.map(p => p[1])); y <= Math.max(...vertices.map(p => p[1])); y += 1) {
      if (within(poly, [x, y])) { if (!run) run = [y, y]; else run[1] = y; }
      else if (run) { runs.push(run); run = null; }
    }
    if (run) runs.push(run);
    const hit = runs.filter(([lo, hi]) => hi - lo >= 12).sort((a, b) => Math.abs((a[0] + a[1]) / 2 - extreme[1]) - Math.abs((b[0] + b[1]) / 2 - extreme[1]))[0];
    if (hit) { fold = [x, (hit[0] + hit[1]) / 2]; break; }
  }
  if (!fold) throw Error(`笔${stroke}：找不到笔尖帽中心`);
  // 两段各自平滑、简化，离折尖 25px 以内的点丢掉，由折尖顶点代替
  const leg1 = simplify(smooth(fine.slice(0, corner.i + 1), 6), 2.5).filter(p => sign * p[0] < sign * fold[0] - 25);
  const leg2 = simplify(smooth(fine.slice(corner.i), 6), 2.5).filter(p => sign * p[0] < sign * fold[0] - 25);
  const simple = [line[0], ...leg1.slice(1, -1), fold, ...leg2.slice(1, -1), line.at(-1)];
  for (let i = 1; i < simple.length - 1; i++) if (!within(poly, simple[i])) {
    const anchor = simple[i - 1];
    let lo = 0, hi = 1;
    for (let t = 0; t < 16; t++) { const mid = (lo + hi) / 2, q = [anchor[0] + (simple[i][0] - anchor[0]) * mid, anchor[1] + (simple[i][1] - anchor[1]) * mid]; if (within(poly, q)) lo = mid; else hi = mid; }
    simple[i] = [anchor[0] + (simple[i][0] - anchor[0]) * lo, anchor[1] + (simple[i][1] - anchor[1]) * lo];
  }
  simple[0] = current[0];
  simple[simple.length - 1] = current.at(-1);
  const outside = simple.filter(p => !within(poly, p)).length;
  console.log(`笔${stroke}${candidate.sequence[k][0]} ← 手描#${traceIndex}：${trace.length} 点 → ${simple.length} 点，折尖取笔尖帽中心 ${fold.map(Math.round)}（手描折尖 ${fine[corner.i].map(Math.round)}，候选折尖 ${current.reduce((b, p) => sign * p[0] > sign * b[0] ? p : b, current[0]).map(Math.round)}），区域外 ${outside}`);
  console.log('   ' + JSON.stringify(simple.map(p => p.map(v => +v.toFixed(1)))));
  overrides[k] = simple;
}
fs.writeFileSync(`/tmp/mmasg/${char}-trace-medians.json`, JSON.stringify(overrides));
if (options.apply) {
  const draftFile = `data/bridges/wenjin-${char.codePointAt(0).toString(16)}.json`;
  const draft = fs.existsSync(draftFile) ? JSON.parse(fs.readFileSync(draftFile, 'utf8')) : null;
  if (!draft) throw Error('没有草稿，先用 draft.mjs 建草稿');
  fs.writeFileSync(draftFile, JSON.stringify({...draft, median_overrides: {...(draft.median_overrides ?? {}), ...overrides}}, null, 2));
  const rebuilt = await api('/api/generate', {char, force: true});
  console.log(`已写入草稿并重建：rev ${rebuilt.revision.slice(0, 8)} ${rebuilt.status} 几何 ${rebuilt.geometry ? rebuilt.geometry.missing_px + '/' + rebuilt.geometry.overflow_px : '待页面检查'}`);
}
