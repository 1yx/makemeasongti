// 走势签名（OpenSpec stroke-name-trends，design D1、D2）：把一笔按轮廓量出的新中线归到一个可读的走势类。
// 放在 app/lib/ 根下而不进 bridges/：context.mjs 的 algorithmHash 把 bridges/ 下每个 .mjs 都算进去，签名不参与生成，不该让未验收的候选因它过期。
// 签名只用最终中线的点与剖面的腿（条数、直／曲、钩标记、测站中点），不读测站的边点、骨架：
//   - 起笔头不算一腿：撇、提、平撇的起笔头在剖面里是紧挨着的第一条短曲腿（长 40–70，比 TREND.headMax 短），最终中线从头顶中点直接进笔身、
//     并不沿着它走，这条腿去掉，不进签名；
//   - 其余各腿在中线上的分界取「前一腿末测站与后一腿首测站的中点」离中线最近的点，下标单调递增；切不合法时整条中线当一条腿；
//   - 钩从末端认：钩前笔身的方向取最后一条腿 25%–50% 那一窗；从末端往回走，局部方向回到与笔身差不多（差不到 TREND.align）并保持一段，
//     那里就是钩的起点；钩这一段的弦要与笔身方向差到 TREND.hookTurn 以上。剖面标了钩的腿不超过 TREND.hookWhole 的整个是钩；更长的（并进了竖、弯）
//     把钩切下来，前面多出来的仍当一条腿量；没标钩却在末端拐出这样一个钩的（竖与钩并在一条曲线腿里的横折钩），同样切出「钩」。
//     笔名里没有「钩」的不认钩（options.hook）：折角前短短的一段竖与钩在几何上分不开，靠笔名分；
//   - 直线腿记整条的方向（10° 档）；曲线腿记起笔 10%–30% 与收笔两段的方向（起 10° 档、收 20° 档、档心在 ±10、±30…），
//     两段方向差不到 TREND.flat 度时只记一个（微弯的腿与直线是同一种走势）；最后一条腿的收笔取 80%–100%，接在折角或钩前面的腿取 60%–80%
//     ——最后两成已经在折角块里、或者正拐进钩；
//   - 不足 TREND.shortLeg 单位的腿只记直／曲。
// 角度是 1024 栅格（y 向上）里中线前进方向的度数，取 (-180, 180]：横 0、竖 -90、撇 -120 前后、捺 -45 前后、提 30 前后。
import {polylineLength, pathToRings} from './bridges/outline-median.mjs';

export const TREND = Object.freeze({start: [0.1, 0.3], end: [0.8, 1], endBeforeJoint: [0.6, 0.8], startBin: 10, endBin: 20, endOffset: 10, flat: 15,
  shortLeg: 40, headMax: 100, hookMax: 320, hookWhole: 260, hookMin: 25, hookTurn: 60, align: 25, settle: 40, smooth: 10});

const RAD = Math.PI / 180;

// 归到档上，写成 (-180, 180] 里的整数：档心是 offset 加 size 的倍数；恰在两档正中时向正向靠（Math.round 的半数规则）。
// 起笔档心是 10 的倍数（横 0、竖 -90 在档心上）；收笔 20° 一档、档心在 ±10、±30…（竖向 -90、撇尾 -150 在档心上，不骑在档界上）
// 起笔档心是 10 的倍数（横 0、竖 -90 在档心上），收笔 20° 一档、档心在 ±10、±30…（竖向 -90、撇尾 -150 在档心上，不骑在档界上）
export function binAngle(deg, size, offset = 0) {
  let a = ((deg + 180) % 360 + 360) % 360 - 180;
  if (a === -180) a = 180;
  const k = Math.round((a - offset) / size) * size + offset;
  if (k <= -180) return k + 360;
  return k > 180 ? k - 360 : k;
}

// 两个方向的最小夹角（0–180）
export function angleGap(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

const cumulative = pts => {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return cum;
};

// 弧长 s 处的点（线性插值）
function pointAt(pts, cum, s) {
  if (s <= 0) return pts[0];
  if (s >= cum.at(-1)) return pts.at(-1);
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
  const t = (s - cum[lo]) / ((cum[hi] - cum[lo]) || 1);
  return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * t, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * t];
}

const direction = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 2 ? null : Math.atan2(q[1] - p[1], q[0] - p[0]) / RAD;

// 中线一段里 [a, b]（占该段弧长的比例）这一窗的方向；窗内两点几乎重合时取不到
export function windowDirection(pts, cum, [a, b]) {
  const total = cum.at(-1);
  return direction(pointAt(pts, cum, a * total), pointAt(pts, cum, b * total));
}

// 各腿在中线上的分界下标：cuts[j] 到 cuts[j + 1]（含）是第 j 条腿；每条腿至少两点。切不合法返回 null
export function legCuts(line, legs) {
  const n = legs.length;
  if (n < 2) return [0, line.length - 1];
  const cuts = [0];
  for (let j = 1; j < n; j++) {
    const a = legs[j - 1].stations?.at(-1)?.p, b = legs[j]?.stations?.[0]?.p;
    if (!a || !b) return null;
    const lo = cuts.at(-1) + 1, hi = line.length - 1 - (n - 1 - j);
    if (lo > hi) return null;
    let best = -1, bestD = Infinity;
    for (let k = lo; k <= hi; k++) {
      const d = Math.hypot(line[k][0] - (a[0] + b[0]) / 2, line[k][1] - (a[1] + b[1]) / 2);
      if (d < bestD) { bestD = d; best = k; }
    }
    cuts.push(best);
  }
  cuts.push(line.length - 1);
  return cuts;
}

// 末端的钩从哪里起（该段弧长）：见文件头的说明。找不到返回 null
export function hookTailStart(pts) {
  const cum = cumulative(pts), total = cum.at(-1);
  if (total < 2 * TREND.hookMin) return null;
  const bodyDir = direction(pointAt(pts, cum, total * 0.25), pointAt(pts, cum, total * 0.5));
  if (bodyDir == null) return null;
  const tangent = s => direction(pointAt(pts, cum, Math.max(0, s - TREND.smooth)), pointAt(pts, cum, Math.min(total, s + TREND.smooth)));
  const aligned = s => { const t = tangent(s); return t != null && angleGap(t, bodyDir) <= TREND.align; };
  const limit = Math.min(TREND.hookMax, total * 0.6);
  let s = total - TREND.hookMin;
  while (s > total - limit && !aligned(s)) s -= 4;
  if (s <= total - limit) return null;
  let run = 0;
  for (let e = s; run < TREND.settle && aligned(e); e -= 4) run += 4;
  if (run < TREND.settle) return null;
  const tailDir = direction(pointAt(pts, cum, s), pts.at(-1));
  if (tailDir == null || angleGap(tailDir, bodyDir) < TREND.hookTurn) return null;
  return s;
}

// 离弧长 s 最近的中线点下标
function indexAt(pts, cum, s) {
  let best = 0, bestD = Infinity;
  for (let k = 0; k < pts.length; k++) { const d = Math.abs(cum[k] - s); if (d < bestD) { bestD = d; best = k; } }
  return best;
}

// 把最后一条腿里的钩切出来：返回 [{pts, leg}, …, {hook: true}]（body 各腿在前，钩在最后）。没有钩时原样返回这一条腿
function splitHook(pts, leg, hookAllowed) {
  if (!hookAllowed) return [{pts, leg: {...leg, hook: false}}];
  if (leg.hook && polylineLength(pts) <= TREND.hookWhole) return [{hook: true}];
  if (pts.length < 3) return leg.hook ? [{hook: true}] : [{pts, leg}];
  const s = hookTailStart(pts);
  if (s == null) return leg.hook ? [{hook: true}] : [{pts, leg}];
  const cum = cumulative(pts), k = indexAt(pts, cum, s);
  // 钩前面剩下的太短，这一腿整个就是钩
  if (k < 2 || polylineLength(pts.slice(0, k + 1)) < TREND.shortLeg) return [{hook: true}];
  return [{pts: pts.slice(0, k + 1), leg: {...leg, hook: false}}, {hook: true}];
}

// 一条腿记成什么：{text, start, end}
function legPart(pts, leg, last) {
  const total = polylineLength(pts);
  if (total < TREND.shortLeg) return {text: leg.straight ? '直' : '曲'};
  const cum = cumulative(pts);
  let start, end = null;
  if (leg.straight) start = direction(pts[0], pts.at(-1));
  else { start = windowDirection(pts, cum, TREND.start); end = windowDirection(pts, cum, last ? TREND.end : TREND.endBeforeJoint); }
  if (start == null) return {text: leg.straight ? '直' : '曲'};
  const sb = binAngle(start, TREND.startBin), eb = end == null ? null : binAngle(end, TREND.endBin, TREND.endOffset);
  if (end == null || angleGap(start, end) < TREND.flat) return {text: String(sb), start: sb};
  return {text: `${sb}~${eb}`, start: sb, end: eb};
}

// 走势签名：line 是最终中线的点，profile 是剖面（legs 带 straight、hook、len、stations）。返回 null 表示点数不够或没有腿
export function trendSignature(line, profile, {hook = true} = {}) {
  if (line?.length < 2 || !profile?.legs?.length) return null;
  const legs = profile.legs;
  // 起笔头：紧挨着的第一条短曲腿，不是走势的一腿
  const body = legs.length > 1 && !legs[0].straight && !legs[0].hook && legs[0].len < TREND.headMax ? legs.slice(1) : legs;
  let cuts = legCuts(line, body), fallback = false;
  if (!cuts) { cuts = [0, line.length - 1]; fallback = true; }
  const pieces = fallback ? [{pts: line, leg: {straight: body.length === 1 && body[0].straight, hook: false}}]
    : body.map((leg, j) => ({pts: line.slice(cuts[j], cuts[j + 1] + 1), leg}));
  // 剖面全标成钩的（弯钩没有折角可切）仍记钩
  if (hook && fallback && body.every(l => l.hook)) pieces[0].leg.hook = true;
  const split = [...pieces.slice(0, -1), ...splitHook(pieces.at(-1).pts, pieces.at(-1).leg, hook)];
  const hasHook = split.at(-1)?.hook === true;
  const parts = split.filter(p => !p.hook).map((p, j, rest) => ({index: j + 1, ...legPart(p.pts, p.leg, !hasHook && j === rest.length - 1)}));
  if (hasHook) parts.push({text: '钩', hook: true});
  const structure = split.map(({pts, leg, hook: tail}, i) => {
    if (tail) return '钩';
    if (leg.straight) return '直';
    const cum = cumulative(pts);
    const start = windowDirection(pts, cum, TREND.start);
    const end = windowDirection(pts, cum, i === split.length - 1 ? TREND.end : TREND.endBeforeJoint);
    return start != null && end != null && angleGap(start, end) < 12 ? '直' : '曲';
  }).join(' > ');
  return {structure, sig: parts.map(p => p.text).join(' > '), legs: parts, fallback};
}

// 接 outlineMedianForStroke 的结果与笔名：算得出中线的给签名，算不出的给原因；笔名里没有「钩」就不认钩。
// variant（可选，taperKind 的结果）：直的横按轮廓截面宽拆成「常规横」与「类似提」两类（用户 2026-12-14：一 1 常规横、逊 3 类似提），
// 结构键直接用「常规横」／「类似提」，签名本身不变（看过的记录仍按签名比）
export function trendFor(measured, name = null, {variant = null} = {}) {
  if (!measured?.line) return {sig: null, reason: measured?.reason ?? '算不出：没有中线'};
  const t = trendSignature(measured.line, measured.profile, {hook: name == null || /钩/.test(name)});
  if (!t) return {sig: null, reason: '算不出：中线不足两点或没有腿'};
  const structure = variant && t.structure === '直' ? variant : t.structure;
  return {structure, sig: t.sig, legs: t.legs, fallback: t.fallback, variant, reason: null};
}

// 横的「类似提」：中线是直的横里，起粗收细、宽度沿笔单调收窄的那种（马、子、孔 一族部件里写成提的横：首/中 ≈ 1.5、末/中 ≈ 0.55）。
// 沿轮廓最小二乘主轴量 11 个截面宽，按书写方向排（x 大的一端是收笔）；常规横收笔有鳞（末/中 ≥ 1.4）或等宽，不在此列。
// 返回 '类似提' 或 null。只用轮廓，不看笔名以外的东西。
export const TAPER = Object.freeze({head: 1.15, tail: 0.8, sections: 11});
export function taperKind(strokePath) {
  let ring;
  try { ring = pathToRings(strokePath).slice().sort((a, b) => b.length - a.length)[0]; } catch { return null; }
  if (!ring || ring.length < 4) return null;
  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of ring) { const dx = p[0] - cx, dy = p[1] - cy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(th), uy = Math.sin(th), vx = -uy, vy = ux;
  const proj = ring.map(p => [(p[0] - cx) * ux + (p[1] - cy) * uy, (p[0] - cx) * vx + (p[1] - cy) * vy]);
  let t0 = Infinity, t1 = -Infinity;
  for (const [t] of proj) { t0 = Math.min(t0, t); t1 = Math.max(t1, t); }
  const n = TAPER.sections, ws = [];
  for (let k = 1; k <= n; k++) {
    const t = t0 + (t1 - t0) * k / (n + 1);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < proj.length; i++) {
      const a = proj[i], b = proj[(i + 1) % proj.length];
      if ((a[0] - t) * (b[0] - t) > 0 || a[0] === b[0]) continue;
      const u = (t - a[0]) / (b[0] - a[0]), v = a[1] + (b[1] - a[1]) * u;
      lo = Math.min(lo, v); hi = Math.max(hi, v);
    }
    if (!Number.isFinite(lo)) return null;
    ws.push(hi - lo);
  }
  // 横从左往右写：主轴朝左时把截面顺序倒过来
  if (ux < 0) ws.reverse();
  const mid = (ws[4] + ws[5] + ws[6]) / 3;
  if (!(mid > 0)) return null;
  const head = (ws[0] + ws[1] + ws[2]) / 3 / mid, tail = (ws[n - 3] + ws[n - 2] + ws[n - 1]) / 3 / mid;
  return head >= TAPER.head && tail <= TAPER.tail ? '类似提' : null;
}

// 等弧长取 25 个点，起点对齐，坐标以笔长的万分之一为单位。
export function encodeShape(line) {
  const cum = cumulative(line), total = cum.at(-1);
  const shape = Buffer.alloc(100);
  for (let i = 0; i < 25; i++) {
    const p = pointAt(line, cum, i * total / 24);
    for (let axis = 0; axis < 2; axis++) shape.writeInt16LE(
      Math.round((p[axis] - line[0][axis]) / total * 10000), i * 4 + axis * 2);
  }
  return shape.toString('base64');
}

// 只有中线、没有剖面时（画板上手画保存的中线），把中线自己切成腿，给 trendSignature 当剖面用：
//   - 沿弧长取测站量方向（前后各 h 一点），方向偏离本腿起笔方向不到 CORNER 度的算同一条腿；到了 CORNER 度是拐角；
//   - 拐角之后等到方向稳定（往后约占全长 SETTLE_SPAN 的一段里变化不到 SETTLE 度）再起下一条腿，拐角上那一小段不归任何一腿；
//   - 每条腿按起笔窗与收笔窗的夹角不到 12 度记直，否则记曲；
//   - 钩只在笔名带「钩」时认：末腿与它前一条腿的方向差到 TREND.hookTurn 以上，末腿记钩。
// 返回剖面腿的格式（straight、hook、len、首末测站中点）。

// 轮廓剖面的腿能不能用在另一条中线（画板上手画的）上：分界都落在这条中线上，而且每个分界处这条中线确实拐了弯——分界点前后各 LOOK 单位的方向差到
// minTurn 度以上。手画的线没拐（画的是一条直线，或者拐在别处）就不算，免得把剖面的腿硬套上去
export function legsFitLine(line, legs, minTurn = 30) {
  if (!Array.isArray(line) || line.length < 2 || !Array.isArray(legs)) return false;
  const body = legs.length > 1 && !legs[0].straight && !legs[0].hook && legs[0].len < TREND.headMax ? legs.slice(1) : legs;
  if (body.length < 2) return false;
  const cuts = legCuts(line, body);
  if (!cuts) return false;
  const cum = cumulative(line), total = cum.at(-1), LOOK = Math.min(20, total / 10);
  return cuts.slice(1, -1).every(k => {
    const before = direction(pointAt(line, cum, Math.max(0, cum[k] - LOOK)), line[k]);
    const after = direction(line[k], pointAt(line, cum, Math.min(total, cum[k] + LOOK)));
    return before != null && after != null && angleGap(before, after) >= minTurn;
  });
}

export function legsOfLine(line, name = null) {
  const CORNER = 45, SETTLE = 20, SETTLE_SPAN = 0.06, FLAT = 12;
  if (!Array.isArray(line) || line.length < 2) return [];
  const cum = cumulative(line), total = cum.at(-1);
  if (!(total > 0)) return [];
  const count = Math.max(24, Math.min(500, Math.round(total / 4))), last = count - 1;
  const h = Math.min(10, total / 20);
  let previous = null;
  // 弧长 s 处的方向；前后两点几乎重合取不到时沿用上一个方向
  const tangent = s => { const d = direction(pointAt(line, cum, Math.max(0, s - h)), pointAt(line, cum, Math.min(total, s + h))); if (d != null) previous = d; return previous; };
  const stations = Array.from({length: count}, (_, k) => tangent(total * k / last));
  if (stations[0] == null) return [];
  const span = Math.max(2, Math.round(count * SETTLE_SPAN));
  const bounds = [0];
  let startDir = stations[0];
  for (let k = 1; k <= last;) {
    if (angleGap(stations[k], startDir) < CORNER) { k++; continue; }
    let j = k;
    while (j < last && angleGap(stations[j], stations[Math.min(last, j + span)]) >= SETTLE) j++;
    if (last - j < 2) break;   // 拐角后面剩下的太短，不成一条腿
    // 下一条腿的起笔方向取再往后一小段（span 个测站）的：拐角上平滑窗还没完全离开拐角，方向偏低，后面的曲线会被误当成又拐了一次
    bounds.push(j); startDir = stations[Math.min(last, j + span)]; k = j + 1;
  }
  bounds.push(last);
  // 弧长 s0 到 s1 的一段：两端按弧长插值，中间留原点
  const segment = (s0, s1) => { const pts = [pointAt(line, cum, s0)]; for (let i = 0; i < line.length; i++) if (cum[i] > s0 && cum[i] < s1) pts.push(line[i]); pts.push(pointAt(line, cum, s1)); return pts; };
  const legs = [];
  for (let n = 0; n < bounds.length - 1; n++) {
    const s0 = total * bounds[n] / last, s1 = total * bounds[n + 1] / last;
    const pts = segment(s0, s1), c = cumulative(pts);
    const start = windowDirection(pts, c, TREND.start), end = windowDirection(pts, c, n === bounds.length - 2 ? TREND.end : TREND.endBeforeJoint);
    legs.push({straight: start == null || end == null || angleGap(start, end) < FLAT, hook: false, len: s1 - s0,
      stations: [{p: pts[0]}, {p: pts.at(-1)}]});
  }
  if (name != null && /钩/.test(name) && legs.length >= 2) {
    const chord = leg => direction(leg.stations[0].p, leg.stations.at(-1).p);
    const turn = chord(legs.at(-2)), tail = chord(legs.at(-1));
    if (turn != null && tail != null && angleGap(turn, tail) >= TREND.hookTurn) legs.at(-1).hook = true;
  }
  return legs;
}
