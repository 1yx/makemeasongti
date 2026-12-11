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
import {polylineLength} from './bridges/outline-median.mjs';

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
  return {sig: parts.map(p => p.text).join(' > '), legs: parts, fallback};
}

// 接 outlineMedianForStroke 的结果与笔名：算得出中线的给签名，算不出的给原因；笔名里没有「钩」就不认钩
export function trendFor(measured, name = null) {
  if (!measured?.line) return {sig: null, reason: measured?.reason ?? '算不出：没有中线'};
  const t = trendSignature(measured.line, measured.profile, {hook: name == null || /钩/.test(name)});
  return t ? {sig: t.sig, legs: t.legs, fallback: t.fallback, reason: null} : {sig: null, reason: '算不出：中线不足两点或没有腿'};
}
