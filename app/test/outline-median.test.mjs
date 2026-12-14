// 逐笔中线按轮廓量（outline-median.mjs）的回归：
//  ① 60 笔人工标准（app/test/fixtures/hand-medians.json；含 紧 第 6 笔撇折——拐点在脚中段）：新中线相对手画中线的偏差 ≤16（等弧长 16 采样点 ↔ 手画点集，双向最大距离），
//     所有点在本笔内——按生产路径查：门禁（outlineMedianForStroke，含按像素覆盖收端点）须通过，查的是门禁后的线
//  ② 细化不吃细尾巴：2 单位宽的斜线（两个方向）、竖带、尖楔形、实心块的骨架都完整
//  ③ 横、竖：贴正、端点在两端边界上、位置在上下（左右）边的正中，不向衬线鼓出
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {outlineMedian, outlineMedianForStroke, pathToRings, resampleN, boundsOf, rasterize, thin, strokeOutlineInfo} from '../lib/bridges/outline-median.mjs';
import {strokeCoverage, MEDIAN_PIXEL_COVERAGE} from '../lib/bridges/median-coverage.mjs';

const data = fileURLToPath(new URL('../../data/', import.meta.url));
const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/hand-medians.json', import.meta.url), 'utf8')).strokes;
// 已不在产物里的旧轮廓（撤回重建后切分变了，规则只剩这份轮廓可测）
const legacyStrokes = JSON.parse(fs.readFileSync(new URL('./fixtures/legacy-strokes.json', import.meta.url), 'utf8'));

// 该笔的轮廓：已验收产物优先，其次候选。
function strokePath(char, k) {
  const legacy = legacyStrokes[`${char}-${k}`];
  if (legacy) return legacy.stroke;
  const reviewed = path.join(data, 'reviewed', `${char}.json`);
  if (fs.existsSync(reviewed)) return JSON.parse(fs.readFileSync(reviewed, 'utf8')).strokes[k - 1];
  const cand = JSON.parse(fs.readFileSync(path.join(data, 'auto', `${char.codePointAt(0).toString(16)}.json`), 'utf8'));
  return cand.glyph.strokes[k - 1];
}

const inside = (rings, p) => {
  let c = 0;
  for (const ring of rings) for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    if ((a[1] <= p[1] && p[1] < b[1]) || (b[1] <= p[1] && p[1] < a[1])) { const x = a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]); if (x > p[0]) c++; }
  }
  return c % 2 === 1;
};
const toLine = (p, line) => Math.min(...line.slice(1).map((b, i) => { const a = line[i], ab = [b[0] - a[0], b[1] - a[1]], l2 = ab[0] ** 2 + ab[1] ** 2 || 1; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / l2)); return Math.hypot(p[0] - a[0] - ab[0] * t, p[1] - a[1] - ab[1] * t); }));
// 偏差口径（与画线页核对同口径）：中线等弧长 16 个采样点到手画折线的最大距离，手画各点到中线的最大距离，取大者。
export const deviation = (line, hand) => Math.max(...resampleN(line, 16).map(p => toLine(p, hand)), ...hand.map(p => toLine(p, line)));

test('60 笔人工标准：新中线相对手画中线偏差 ≤16、起收端一致，所有点在本笔墨迹内', () => {
  const rows = [];
  for (const {char, k, feature, points: hand} of fixtures) {
    const d = strokePath(char, k), res = outlineMedian(d, feature);
    assert.ok(res.points, `${char} 第 ${k} 笔 ${feature} 算不出中线：${res.notes.join('；')}`);
    assert.ok(res.points.length >= 2);
    const gated = outlineMedianForStroke(d, feature, res.points);
    assert.ok(gated.line, `${char} 第 ${k} 笔 ${feature} 没过门禁：${gated.reason}`);
    const points = gated.line;
    const rings = pathToRings(d), coverage = strokeCoverage(d);
    const outside = points.filter(p => !inside(rings, p) || coverage(p[0], p[1]) < MEDIAN_PIXEL_COVERAGE);
    assert.equal(outside.length, 0, `${char} 第 ${k} 笔有点不在本笔内：${JSON.stringify(outside)}`);
    const dev = deviation(points, hand), ends = Math.max(Math.hypot(points[0][0] - hand[0][0], points[0][1] - hand[0][1]), Math.hypot(points.at(-1)[0] - hand.at(-1)[0], points.at(-1)[1] - hand.at(-1)[1]));
    assert.ok(ends <= 16, `${char} 第 ${k} 笔 ${feature} 起收端与手画不一致（偏 ${ends.toFixed(1)}）：起 ${JSON.stringify(points[0])} 收 ${JSON.stringify(points.at(-1))}`);
    rows.push(`${char}${k}${feature} ${dev.toFixed(1)}`);
    assert.ok(dev <= 16, `${char} 第 ${k} 笔 ${feature} 相对手画中线偏 ${dev.toFixed(1)}（>16）`);
  }
  console.log('人工标准偏差：' + rows.join('、'));
});

test('人工标准覆盖的笔名', () => {
  const names = [...new Set(fixtures.map(s => s.feature))].sort();
  assert.deepEqual(names, ['捺', '提', '撇', '撇折', '撇点', '斜钩', '横', '横折', '横折折折钩', '横折钩', '横撇', '横撇弯钩', '横钩', '点', '竖', '竖弯钩', '竖折', '竖钩'].sort());
  assert.equal(fixtures.length, 60, '2026-12-12 加 缶 2、忒 1 两笔横（用户抽审时保存的，与自动中线相同）、亸 6 横撇（撇腿挂在横的右段下面，自动中线丢了撇腿，用户在画板上补画）');
});

// 合成形状：多边形路径
const polygonPath = pts => 'M ' + pts.map(p => p.join(' ')).join(' L ') + ' Z';

test('退化环不算墨迹：轮廓里外接框不到 3×3 的环丢掉（切口在并笔处留下的 1×1 小环、点环），全是退化环时留最大的那个', () => {
  const band = polygonPath([[100, 100], [164, 100], [164, 800], [100, 800]]);
  const onEdge = 'M163,554 L164,554 L164,553 L163,553 Z', dot = 'M10,10 L10.4,10 L10,10.4 Z';
  assert.equal(pathToRings(band).length, 1);
  assert.equal(pathToRings(band + onEdge).length, 1, '贴在边上的 1×1 小环要丢掉');
  assert.equal(pathToRings(onEdge + band).length, 1);
  assert.equal(pathToRings(band + onEdge).straight.length, 4, '平直边只登记留下的环');
  assert.equal(pathToRings(dot + onEdge).length, 1, '全是退化环时留最大的那个');
  // 小环在栅格上凿出的缺口会让细化长出长刺、主路径绕进去：竖的中线在并笔处鼓出（纽 第 5 笔鼓 8）。合成竖带与 纽 第 5 笔都应是一条直线。
  for (const [d, where] of [[band + onEdge, '合成竖带'], [strokePath('纽', 5), '纽 第 5 笔']]) {
    const res = outlineMedian(d, '竖');
    assert.ok(res.points, where);
    assert.ok(!res.notes.some(n => n.startsWith('拐角 ') && !n.includes('拐角 ；')), `${where}：不该有拐角——${res.notes.find(n => n.startsWith('拐角'))}`);
    const [a, b] = [res.points[0], res.points.at(-1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const off = res.points.map(p => Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / L);
    assert.ok(Math.max(...off) <= 2, `${where}：中线离首尾连线最多偏 ${Math.max(...off).toFixed(1)}`);
  }
});
const skeletonPoints = (d) => {
  const rings = pathToRings(d), grid = rasterize(rings, boundsOf(rings, 4), 2), sk = thin(grid.data, grid.w, grid.h), out = [];
  for (let r = 0; r < grid.h; r++) for (let c = 0; c < grid.w; c++) if (sk[r * grid.w + c]) out.push([grid.x0 + (c + 0.5) / grid.scale, grid.y0 + (r + 0.5) / grid.scale]);
  return out;
};
const extent = (pts, axis) => Math.max(...pts.map(p => p[axis])) - Math.min(...pts.map(p => p[axis]));
const bar = (x0, y0, x1, y1, w) => { const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy), nx = -dy / l * w / 2, ny = dx / l * w / 2; return polygonPath([[x0 + nx, y0 + ny], [x1 + nx, y1 + ny], [x1 - nx, y1 - ny], [x0 - nx, y0 - ny]]); };

test('细化不吃细尾巴：2 单位宽的斜线骨架从一端通到另一端', () => {
  for (const [a, b] of [[[100, 100], [400, 400]], [[100, 400], [400, 100]], [[500, 50], [760, 130]]]) {
    const sk = skeletonPoints(bar(...a, ...b, 2));
    assert.ok(sk.length >= 100, `骨架像素太少：${sk.length}`);
    // 骨架在两端各 6 单位内都有像素，且沿轴向的跨度不短于长度的 94%
    const near = (p) => sk.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) <= 6);
    assert.ok(near(a) && near(b), `斜线 ${a}→${b} 的骨架没到两端`);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    assert.ok(extent(sk, 0) >= Math.abs(b[0] - a[0]) * 0.94 && extent(sk, 1) >= Math.abs(b[1] - a[1]) * 0.94, `斜线 ${a}→${b} 的骨架跨度不足`);
    assert.ok(len > 0);
  }
});

test('细化：竖带的骨架在中轴上、尖楔形的骨架到顶点附近、实心块有骨架；竖的中线延长到两端出墨迹处', () => {
  // 平端竖带：骨架离两端约半个带宽（四方向细化在收成 1 像素前每轮削掉一行），中线靠直线腿延长到出墨迹处补足
  const bandPath = polygonPath([[100, 100], [130, 100], [130, 400], [100, 400]]), band = skeletonPoints(bandPath);
  assert.ok(extent(band, 1) >= 270 && extent(band, 0) <= 8, `竖带骨架跨度 x ${extent(band, 0)} y ${extent(band, 1)}`);
  const res = outlineMedian(bandPath, '竖');
  assert.ok(res.points && res.points.length >= 2, '竖带应能算出中线');
  assert.ok(res.points.every(p => inside(pathToRings(bandPath), p)), '竖带中线点须在墨迹内');
  assert.ok(Math.abs(res.points[0][1] - 400) <= 3 && Math.abs(res.points.at(-1)[1] - 100) <= 3 && res.points.every(p => Math.abs(p[0] - 115) <= 3), `竖带中线 ${JSON.stringify(res.points)}`);
  const wedge = skeletonPoints(polygonPath([[100, 100], [130, 100], [108, 300]]));
  const apex = [108, 300];
  assert.ok(Math.min(...wedge.map(p => Math.hypot(p[0] - apex[0], p[1] - apex[1]))) <= 10, '楔形骨架没伸到顶点附近');
  const block = skeletonPoints(polygonPath([[100, 100], [180, 100], [180, 180], [100, 180]]));
  assert.ok(block.length > 0, '实心块没有骨架');
});

test('横、竖：贴正、端点在两端边界上、位置在两边的正中、不向衬线鼓出', () => {
  const midOfInk = (rings, axis, at) => {
    // 沿垂直于 axis 的方向扫一条线，取墨迹段的中点
    const other = 1 - axis, hits = [];
    for (let t = -50; t <= 1100; t += 0.5) { const p = axis === 0 ? [at, t] : [t, at], q = axis === 0 ? [at, t + 0.5] : [t + 0.5, at]; if (inside(rings, p) !== inside(rings, q)) hits.push(t + 0.25); }
    assert.ok(hits.length >= 2, '扫描线没穿过墨迹');
    return (hits[0] + hits.at(-1)) / 2;
  };
  for (const [char, k, feature] of [['编', 6, '横'], ['编', 8, '竖'], ['编', 10, '横'], ['编', 11, '竖']]) {
    const d = strokePath(char, k), res = outlineMedian(d, feature), rings = pathToRings(d), all = rings.flat();
    assert.ok(res.points, `${char} 第 ${k} 笔算不出中线`);
    const fixed = feature === '横' ? 1 : 0, run = 1 - fixed;
    assert.ok(Math.max(...res.points.map(p => p[fixed])) - Math.min(...res.points.map(p => p[fixed])) <= 1.5, `${char} 第 ${k} 笔 ${feature} 没贴正`);
    // 端点 = 中心线延长到出墨迹处：端点在内，沿走向再往外 3 单位出墨迹（bbox 的两端可能是起笔衬线的角，不算）
    const s = res.points[0], e = res.points.at(-1), away = s[run] < e[run] ? -3 : 3;
    assert.ok(inside(rings, s) && inside(rings, e), `${char} 第 ${k} 笔端点不在墨迹内：${JSON.stringify([s, e])}`);
    assert.ok(!inside(rings, [s[0] + (run === 0 ? away : 0), s[1] + (run === 1 ? away : 0)]) && !inside(rings, [e[0] - (run === 0 ? away : 0), e[1] - (run === 1 ? away : 0)]), `${char} 第 ${k} 笔端点不是中心线出墨迹处：${JSON.stringify([s, e])}`);
    const b0 = Math.min(...all.map(p => p[run])), b1 = Math.max(...all.map(p => p[run]));
    const mid = (b0 + b1) / 2, centre = midOfInk(rings, run, mid);
    assert.ok(Math.abs(res.points[0][fixed] - centre) <= 3 && Math.abs(res.points.at(-1)[fixed] - centre) <= 3, `${char} 第 ${k} 笔中线离两边正中 ${centre} 超过 3：${res.points[0][fixed]} / ${res.points.at(-1)[fixed]}`);
  }
});

test('画板数据：环、平直段、外缘段与视框', () => {
  const d = strokePath('练', 1), res = outlineMedian(d, '撇折');
  const info = strokeOutlineInfo(d, res.points);
  assert.ok(info.rings.length >= 1 && info.rings.every(r => r.length > 2));
  assert.ok(info.straight.length >= 1 && info.straight.every(c => c.points.length >= 2), '撇折的轮廓应有平直端边（衬线边）');
  assert.ok(info.outer.length >= 1, '应标出外缘段');
  const [x, y, w, h] = info.viewBox;
  assert.equal(w, h);
  const all = info.rings.flat();
  assert.ok(x <= Math.min(...all.map(p => p[0])) && x + w >= Math.max(...all.map(p => p[0])) && y <= Math.min(...all.map(p => 900 - p[1])) && y + h >= Math.max(...all.map(p => 900 - p[1])));
});

test('捺脚不算墨迹：捺的收笔不进脚（不横着走到脚的右端、不拐进脚尖），中线沿走势延长到出墨迹处', () => {
  // 纵 7 现存中线拐进脚尖 (941,-56)，人 2 横着走到脚的右端 (985,-16)，之 3 平捺上翘到脚的右端；新中线都止于顺势出墨迹处（纵 7 与手画差 5.7）
  const expected = {'纵': [7, [970, -18]], '人': [2, [935, -38]], '从': [4, [954, -35]], '之': [3, [939, -10]], '近': [7, [951, -16]]};
  for (const [char, [k, end]] of Object.entries(expected)) {
    if (!fs.existsSync(path.join(data, 'reviewed', char + '.json'))) continue;
    const name = char === '之' || char === '近' ? '平捺' : '捺';
    const res = outlineMedian(strokePath(char, k), name);
    assert.ok(res.notes.some(n => n.startsWith('捺脚不算墨迹')), `${char} 第 ${k} 笔应判出捺脚：${res.notes.join('；')}`);
    assert.ok(Math.hypot(res.points.at(-1)[0] - end[0], res.points.at(-1)[1] - end[1]) <= 4, `${char} 第 ${k} 笔收笔应在 ${end} 附近，实际 ${res.points.at(-1)}`);
    // 收笔前的走向不能拐：末段与前三点的走向夹角小（横着出锋或拐进脚尖都会 ≥20°）
    const p = res.points, u = [p.at(-1)[0] - p.at(-4)[0], p.at(-1)[1] - p.at(-4)[1]], v = [p.at(-2)[0] - p.at(-4)[0], p.at(-2)[1] - p.at(-4)[1]];
    const cos = (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v) || 1);
    assert.ok(cos > Math.cos(Math.PI / 9), `${char} 第 ${k} 笔收笔处拐了 ${(Math.acos(Math.min(1, cos)) * 180 / Math.PI).toFixed(0)}°`);
  }
});

test('笔名先定走势：横、竖起头的第一条腿是直线，直不直按笔身站的中点判、不按骨架——鳞、并笔块、别的笔伸进来的三角都不让中线鼓出来', () => {
  // 缎 7 现存中线随骨架绕鳞鼓出 22（30→81→42，鳞的斜面收到末端）；紫 2、绰 5 的鳞在末端前回到笔身宽；膏 3、8 的竖随骨架拐进下端的尾巴。
  // 名称说它是横／竖，中线就是穿过笔身的直线：各点离首尾连线不超过 3，走向离轴不到 2°
  const expected = [['缎', 6, '横'], ['缎', 7, '横'], ['繁', 9, '横'], ['绑', 5, '横'], ['紫', 2, '横'], ['绰', 5, '横'], ['膏', 3, '竖'], ['膏', 8, '竖']];
  for (const [char, k, name] of expected) {
    if (!fs.existsSync(path.join(data, 'reviewed', char + '.json'))) continue;
    const res = outlineMedian(strokePath(char, k), name);
    assert.ok(res.notes.some(n => /^腿 1：直线/.test(n)), `${char} 第 ${k} 笔应是直线腿：${res.notes.join('；')}`);
    const p = res.points, a = p[0], b = p.at(-1), u = [b[0] - a[0], b[1] - a[1]], len = Math.hypot(...u);
    for (const q of p) assert.ok(Math.abs((q[0] - a[0]) * u[1] - (q[1] - a[1]) * u[0]) / len <= 3, `${char} 第 ${k} 笔各点应在一条直线上：${JSON.stringify(p.map(q => q.map(Math.round)))}`);
    const tilt = Math.atan2(name === '横' ? Math.abs(u[1]) : Math.abs(u[0]), name === '横' ? Math.abs(u[0]) : Math.abs(u[1])) * 180 / Math.PI;
    assert.ok(tilt <= 2, `${char} 第 ${k} 笔${name}应贴着轴，离轴 ${tilt.toFixed(1)}°`);
    assert.ok(len >= 100, `${char} 第 ${k} 笔两端都到出墨迹处`);
  }
});

test('平点从左往右、竖提从竖的顶端起笔（任务 7.3 ①：平点原按「取高的一端」，雨字头的点有从右往左的；竖提 原按「提类起笔在左端」，左端是竖的底）', () => {
  // 雪 的第 5–8 笔是雨字头的四个平点；即 的第 4 笔、民 的第 3 笔是竖提
  const old = (ch, k) => JSON.parse(fs.readFileSync(path.join(data, 'reviewed', ch + '.json'), 'utf8')).medians[k - 1];   // 门禁要原中线的长度
  const snow = [5, 6, 7, 8].map(k => outlineMedianForStroke(strokePath('雪', k), '平点', old('雪', k)).line);
  for (const [i, line] of snow.entries()) assert.ok(line && line[0][0] < line.at(-1)[0], `雪 第 ${i + 5} 笔平点应从左往右：${JSON.stringify(line?.map(p => p.map(Math.round)))}`);
  for (const [ch, k] of [['即', 4], ['民', 3], ['底', 5]]) {
    const line = outlineMedianForStroke(strokePath(ch, k), '竖提', old(ch, k)).line;
    assert.ok(line && line[0][1] > line.at(-1)[1], `${ch} 第 ${k} 笔竖提应从竖的顶端起笔（起笔端高于收笔端，不再按提类取左端）：${JSON.stringify(line?.map(p => p.map(Math.round)))}`);
  }
});

test('斜切的起笔边截短的端站不进定线：腐 第 5 笔竖的起笔一头是撇的下缘斜切过来的，中线仍竖直、在笔身正中', () => {
  // 笔身的两条边竖直（x 335／396），起笔的端边从左上斜向右上：头五站的截面只有 34–55，中点朝右偏出 4–14。
  // 改前：这些站进了共线判定（90 分位残差 5.0 > 3），直线被否掉、退回从撇尾斜着下来的骨架走向，中线斜 5.6°（(375,571)→(352,343)）；用户画的是竖直的 366
  const d = strokePath('腐', 5), res = outlineMedian(d, '竖');
  assert.ok(res.points, res.notes.join('；'));
  assert.ok(res.notes.some(n => /^腿 1：直线/.test(n)), `应是直线腿：${res.notes.join('；')}`);
  const gated = outlineMedianForStroke(d, '竖', res.points);
  assert.ok(gated.line, gated.reason);
  const p = gated.line;
  for (const q of p) assert.ok(Math.abs(q[0] - 366) <= 1, `各点应在笔身正中（x≈366）：${JSON.stringify(p.map(q => q.map(Math.round)))}`);
  assert.ok(Math.abs(p[0][0] - p.at(-1)[0]) <= 1, `竖应竖直：${JSON.stringify(p.map(q => q.map(Math.round)))}`);
  // 两端落在中心线与两条斜切端边的交点上（手画的起收点），各差不到 4
  assert.ok(Math.abs(p[0][1] - 560) <= 4 && Math.abs(p.at(-1)[1] - 345) <= 4, `起收端应在出墨迹处：${JSON.stringify([p[0], p.at(-1)].map(q => q.map(Math.round)))}`);
});

test('氵 的提都带起笔瓣：润、沉、潮、冷 的提与 汁 同一种画法（起点在入笔尾巴，沿瓣下去再上来），提尖、竖顶不当瓣', () => {
  // 瓣的圆头：端点半宽 ÷ 枝宽在 0.335 以上，提尖在 0.28 以下；门槛原是 0.35，卡在圆头那一簇的临界上——润、沉、潮、冷 等 32 笔的圆头是 0.335–0.349，
  // 差一点没判上，中线从瓣底起笔（y≈−70）。挂到 0.30 之后与 汁（0.35 以上，一直是对的）同一种画法（用户 2026-12-11：汁 是标准）。
  for (const [char, k] of [['汁', 3], ['润', 3], ['沉', 3], ['潮', 3], ['冷', 2], ['冼', 2]]) {
    const res = outlineMedian(strokePath(char, k), '提');
    assert.ok(res.points, res.notes.join('；'));
    assert.ok(res.notes.some(n => n.startsWith('提的起笔瓣：')), `${char} 第 ${k} 笔应带起笔瓣：${res.notes.join('；')}`);
    const ys = res.points.map(p => p[1]);
    assert.ok(ys[0] > 150, `${char} 第 ${k} 笔应从入笔尾巴起笔（y > 150）：${res.points[0].map(Math.round)}`);
    const low = ys.indexOf(Math.min(...ys)), back = ys.findIndex((y, i) => i > low && y > 100);
    assert.ok(Math.min(...ys) < 0 && back >= low + 2, `${char} 第 ${k} 笔应先下到瓣底再上来：${JSON.stringify(res.points.map(p => p.map(Math.round)))}`);
    assert.ok(ys.at(-1) > 600, `${char} 第 ${k} 笔沿提到尖端`);
  }
  const min = outlineMedian(strokePath('民', 3), '竖提');
  assert.ok(!min.notes.some(n => n.startsWith('提的起笔瓣')), `竖提 的竖顶（端点半宽也在 0.30 上下）有平直端边，不当瓣：${min.notes.filter(n => /瓣/.test(n)).join('；')}`);
  assert.ok(min.points[0][1] > 780, `民 第 3 笔从竖顶起笔：${min.points[0].map(Math.round)}`);
});

test('钩腿里带着笔身：竖与钩之间没切出拐角时，笔身不再被「钩腿只取到最低点」截掉（穆 11、尜 1、雀 1 竖钩；廖 4、瘳 6 横折钩）', () => {
  // 顶部并进了邻笔的块时主路径从块里出发、块腿当毛刺去掉，只剩一条「竖＋钩」的腿按钩腿处理，旧规则只出钩那一小截、过不了长度门禁
  for (const [char, k, top, foot] of [['穆', 11, 484, 307], ['尜', 1, 851, 560], ['雀', 1, 855, 577]]) {
    const d = strokePath(char, k), raw = outlineMedian(d, '竖钩'), gated = outlineMedianForStroke(d, '竖钩', raw.points);
    assert.ok(gated.line, `${char} 第 ${k} 笔没过门禁：${gated.reason}`);
    const ys = gated.line.map(p => p[1]);
    assert.ok(Math.max(...ys) >= top - 3 && Math.min(...ys) <= foot + 3, `${char} 第 ${k} 笔应从竖顶（y≈${top}）到脚（y≈${foot}）：${JSON.stringify(gated.line.map(p => p.map(Math.round)))}`);
    assert.ok(gated.line.every(p => Math.abs(p[0] - gated.line[0][0]) <= 2), `${char} 第 ${k} 笔的竖是直的`);
  }
  // 钩尖的平边离得近的，笔身之后照旧接上钩尖
  for (const [char, k, tip] of [['廖', 4, [479, 427]], ['瘳', 6, [557, 403]]]) {
    const d = strokePath(char, k), raw = outlineMedian(d, '横折钩'), gated = outlineMedianForStroke(d, '横折钩', raw.points);
    assert.ok(gated.line && gated.line.length >= 4, `${char} 第 ${k} 笔应有笔身和钩：${raw.notes.join('；')}`);
    assert.ok(Math.hypot(gated.line.at(-1)[0] - tip[0], gated.line.at(-1)[1] - tip[1]) <= 4, `${char} 第 ${k} 笔的钩尖在 ${tip}：${JSON.stringify(gated.line.at(-1).map(Math.round))}`);
  }
  // 名字里有折、笔身却是横（簿 12 的横折钩只剩一段横和折的开头）：折与钩不在轮廓里，不替它编一条只有横的中线
  const thin = outlineMedian(strokePath('簿', 12), '横折钩');
  assert.ok(!thin.notes.some(n => n.startsWith('钩腿里带着笔身')), thin.notes.join('；'));
});

test('横、竖只有两条腿时短的那条是毛刺：不管多粗都去掉，笔身沿直线走到头（滥 第 13 笔横右端的收笔鳞）', () => {
  // 鳞有六十高，爬进鳞的骨架枝比笔身只细一点，按宽度不算毛刺，中线就拐进鳞里；用户画的是沿横走到收笔的尖
  const d = strokePath('滥', 13), res = outlineMedian(d, '横'), gated = outlineMedianForStroke(d, '横', res.points);
  assert.ok(gated.line, gated.reason);
  assert.ok(gated.line.every(p => p[1] === gated.line[0][1]) && Math.abs(gated.line[0][1] + 21) <= 1, `应是一条 y≈−21 的直线：${JSON.stringify(gated.line)}`);
  assert.ok(gated.line.at(-1)[0] >= 1000, `走到收笔的尖：${JSON.stringify(gated.line.at(-1))}`);
  // 两条腿都短的骨架断口（芬 第 2 笔竖）不碰
  const fen = outlineMedian(strokePath('芬', 2), '竖');
  assert.equal(fen.points.length, 4, '竖提规则之后是一条完整的竖，这里不另动');
  assert.deepEqual(fen.points.map(p => p.map(Math.round)), [[355, 854], [355, 777], [355, 700], [355, 623]]);
});

test('提的收端鼓成圆头（廖 第 9 笔，撤回重建前的旧轮廓：末梢鼓成一个 50 宽的圆头）：沿笔身走向走到出墨迹处，不跟着尾巴中心线在鼓包里绕', () => {
  const d = strokePath('廖', 9), res = outlineMedian(d, '提');
  assert.ok(res.notes.some(n => n.startsWith('收端：提的末端鼓成圆头')), res.notes.join('；'));
  const p = res.points, a = p.at(-2), b = p.at(-1), u0 = [a[0] - p.at(-3)[0], a[1] - p.at(-3)[1]], u1 = [b[0] - a[0], b[1] - a[1]];
  assert.ok((u0[0] * u1[0] + u0[1] * u1[1]) / Math.hypot(...u0) / Math.hypot(...u1) > 0.95, `末段沿笔身走向：${JSON.stringify(p.map(q => q.map(Math.round)))}`);
  assert.ok(b[1] < 520 && b[0] > 735, `终点在鼓包的边界上：${JSON.stringify(b.map(Math.round))}`);
});

test('转折和圆头：21 笔手调样本，门禁后的中线双向偏差不超过 5', () => {
  const samples = JSON.parse(fs.readFileSync(new URL('./fixtures/median-transitions.json', import.meta.url), 'utf8'));
  assert.equal(samples.length, 21);
  // 折线顶点也要检查，避免等距采样跳过短促的回折。
  const peak = (a, b) => Math.max(...[...a, ...resampleN(a, 1024)].map(p => toLine(p, b)));
  for (const [char, k, feature, hand] of samples) {
    const d = strokePath(char, k);
    const raw = outlineMedian(d, feature);
    assert.ok(raw.points, char + k);
    const {line, reason} = outlineMedianForStroke(d, feature, raw.points);
    assert.ok(line, char + k + ' ' + reason);
    const error = Math.max(peak(line, hand), peak(hand, line));
    assert.ok(error <= 5, char + k + ' 双向偏差 ' + error.toFixed(2));
  }
});
