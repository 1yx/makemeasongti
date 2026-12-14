// 逐笔中线只由笔画的轮廓与笔名决定（OpenSpec outline-stroke-medians）。零依赖，输入是该笔的轮廓路径与笔名，不读旧中线。
// 规则（用户逐笔手画的 31 笔标准，见 app/test/fixtures/hand-medians.json）：
//  1. 轮廓里外接框不到 3×3 的退化环（切口留下的点环、1×1 小环）不算墨迹 → 栅格化（scale=2）→ 欧氏距离变换 → 四方向并行细化得骨架
//     → 收缩成「端点／交叉簇／像素链」图 → 剪短支、去平行链、打断小环、骨架端点延伸、断口桥接
//     → 度为 1 的节点为路径端，两端间最长路径 = 主路径 → 按笔名定向（纯横、横钩、平点、提、捺、卧钩起笔在左端；竖提 在竖的顶端；带折的横类在高的一端；竖类在上端；
//       其余取高的一端，差不多高时撇／点类在右上）
//  2. 切腿：前后各 40px 的弦夹角 ≥ 45° 处是拐角；短于 100px 的腿并入邻腿，衬线一类的毛刺丢掉
//  3. 每条腿只用它自己的两条边量中线：沿腿每 ~6px 一个测站，垂直于该处走向向两侧打射线，外缘侧按规则
//     （横→下、竖／撇→左、点→右、提→下），中心点 = 外缘命中点 + 截面宽的一半；测站从腿中段向两端走，
//     宽度突变（> 25% + 4px）或射线擦边就停——并笔区里本腿的边消失了；被并笔块隔开的续段接着量；腿中段里两头都回到笔身宽的
//     加宽不算笔身——横收笔的鳞（衬线：上缘升到峰、再沿斜的右侧面在末端前回到笔身宽，缎 第 6 笔）、竖落在横上的接合块同理——
//     横、竖与折笔的直段按块外的站定直线、穿过块，曲线腿块里不取中点（衬线不算墨迹）；鳞的斜面收到末端、没回到笔身宽的（右端与邻笔的下端并在一起，缎 第 7 笔）同理。直线腿（横、竖、提，及折笔里直的段）
//     的方向取各测站中点（外缘命中点向内半个截面宽）的走向，离横／竖轴不到 1.5° 才贴正、位置过两端中点连线的中点，两端延长到中心线出墨迹处
//     （末端两侧边同向弯出去的按曲线腿量）；重定方向与共线判定只用笔身站——宽度在笔身宽（有效站宽度的众数）0.9 倍到 1.1 倍 + 2 之间的站，
//     被斜切的起收边截短的端站中点朝长边一侧偏，不进（腐 第 5 笔竖的起笔一头是撇的下缘斜切过来的）；钩腿按钩自己的上下边取中、只到最低点为止
//  4. 相邻腿：两条直线腿相接沿折角衬线边切角（切角线平行于拐角外侧的平直边、离交点 0.2 × 中位笔宽；编 5、编 9、乃 1）；没有衬线边、拐角外侧又是尖角
//     （两条平直的外侧边直接相交：邢 5、帮 5 的撇接弯）的不切角，中线经过拐角——两条都是直线腿时交点就是拐角，接弯腿时走并笔区里的骨架点；
//     外侧是圆角的（竖弯钩的竖接横段：匜 4、腕 12）才按角平分线切角；
//     纯横量完离开笔身中线（横身上搭着别笔的尾巴）时按笔身中线走到下缘平的那一段的两头（蜒 9）；撇折的折腿宽度一站站只涨一成多地鼓上去再回落时
//     按块外笔身站再判一次直线（辍 2）；接弯腿处用并笔区里的
//     骨架点连接；撇折的接头在脚的中段（紧 6）：E = 撇收笔端边的中点、N = 凹口、M = E、N 的中点，撇止于 M 在撇中线延长线上的垂足 A，
//     接头 A→S，折段从 M 在折中线上的垂足 S 起
//  5. 非直线腿的末端：沿运笔方向打射线，取射线穿过的、顶点离命中点 ≤15px 的平直边链为端帽，端点 = 端帽中点内移 2px；
//     起笔一侧（撇、撇折的头顶边）取「笔身中线沿走势反向延长与头顶边的交点」内移 2（练 1／2、乡 2、纵 2）；主路径从起笔斜面里的细刺出发时
//     （首腿短、曲线、有效测站不到六成，或横在笔身头上、与笔身走向差 30° 以上——撇的头被切给上一笔时骨架沿切口边横走，缩 2）
//     去掉首腿，从第二条腿的起点沿走向找头顶边（纵 2）；以横、竖、提起笔的折笔不在此列，短的首腿就是笔名说的那一笔（赢 3）；
//     骨架止在圆头中心的尾巴（点、捺尖）沿末端走向往墨迹里行进，每步取垂直截面中点并跟随中点转向，截面开始变宽处为止；
//     捺脚不算墨迹——捺的收笔不跟骨架进脚（拐进脚尖或横着到脚的右端），中线沿走势（过末三点的圆）延长到出墨迹处、回缩 1.5；
//     提的起笔瓣（资 第 2 笔：顿成的圆头长瓣挂在提的根部）不当笔端，量完腿后在根部沿瓣的骨架下去（两臂各离中线 4–8）再上来；
//     提的收端鼓成圆头时（廖 9）不跟着尾巴中心线绕，沿笔身走向走到出墨迹处
//     钩腿里带着笔身（穆 11：竖与钩没切出拐角、前面又没有笔身腿）先把笔身切出来；钩的路径不足 15 记为没有钩，找不到钩尖就笔身走到脚
//     横、竖只有两条腿时短的那条不论粗细都是毛刺（滥 13：收笔鳞里的骨架枝），笔身沿直线走到头；提不在此列（入笔尾巴是笔的一部分）
//  6. 轻度平滑（两端不动）；出区的点收进墨迹；输出按 Douglas–Peucker 去近共线点（保留拐点，过长的一段按 ≤90px 插点），坐标取整，
//     取整后按偶奇规则仍须在本笔轮廓内，不在就沿中线往邻点收（最多 4）
// 坐标一律用字形坐标（x 向右、y 向上，1024 栅格，基线 900）。
import {medianTransition} from './median-transitions.mjs';
import {strokeCoverage, pullMedianByCoverage, MEDIAN_PIXEL_COVERAGE} from './median-coverage.mjs';

// ---------- 可调常量 ----------
export const OUTLINE_MEDIAN_VERSION = 'outline-legs-v1';
const RASTER_SCALE = 2;          // 栅格化倍率：1 单位 = 2 像素
const SPUR_MAX = 25;             // 短于此（字形单位）的骨架支是衬线毛刺，剪掉
const TINY_RING = 3;             // 外接框两边都不到这个长度的环是切口留下的退化环（点环、1×1 小环），不算墨迹
const FOOT_COLLAPSE = 0.6;       // 捺脚：最宽处之后的截面宽塌到最宽的这个比例以下才算脚（笔尖是缓收，不会塌）
const FOOT_INSET = 1.5;          // 捺的中线顺势延长到出墨迹处后往回收这么多（端点所在像素的覆盖率才够）

const TURN_WINDOW = 40;          // 拐角检测的前后弦长
const TURN_MIN = 45;             // 拐角的最小转角（度）
const LEG_MIN = 100;             // 短于此的腿并入邻腿
const HOOK_TURN = 60;           // 钩笔主路径末端的最大转角至少这么大才算拐出了钩（与走势签名的钩同一个数）
const HOOK_LEG_MAX = 250;       // 钩腿（最大转角之后）至多这么长，更长的转角是折角、不是钩
const STRAIGHT_RESIDUAL = 3;     // 直线腿：中段 60% 拟合的 90 分位残差上限
const STRAIGHT_FORCED = 40;      // 横／竖／提的起笔腿放宽到的残差
const STRAIGHT_TURN_MAX = 15;    // 直线腿内部（去掉两端各 40px）转角的 80 分位上限（度）
const BLOCK_MAX = 300;          // 续段搜索时允许跳过的并笔块长度上限，更长就不是同一笔
const LINE_END_DEV = 6;         // 直线腿两端各 20% 测站上外缘、内缘同向移动量（取较小一侧）的上限，超过即末端弯了、按曲线腿量
const AXIS_SNAP = 8;             // 骨架拟合的方向离横／竖轴不到此角度（度）就贴正（量测站用）
const AXIS_SNAP_TIGHT = 1.5;     // 测站中点拟合的方向离横／竖轴不到此角度（度）才贴正（最终方向用）
const STATION_STEP = 6;          // 测站间距（字形单位）
const WIDTH_JUMP = 1.25;         // 相邻有效测站宽度超过这个比例 + 4px 就是并笔区，停
const BODY_WIDTH_MIN = 0.9;      // 笔身站：截面宽不到笔身宽的这个比例的站，是被斜切的起收边截短的，不进直线的定线与共线判定
const GRAZE_MIN = 60;            // 射线与被击边的夹角小于此（度）算擦边，测站无效
const MAX_WIDTH = 220;           // 截面宽超过此视为射线打到了别的腿，测站无效
// 区域鼓包见证：中线能不能解释自己那笔的区域——错桥把别笔的墨切给这一笔时，笔身内部某一侧的半宽升起又回落（绿 第 6 笔横的下侧 15→37→15）。
const BULGE_RATIO = 1.6;         // 单侧半宽超过应有宽度的这个倍数算升起
const BULGE_SETTLE = 1.3;        // 升起的站在内部范围结束前要回落到这个倍数以内（衬线升到末端不回落，不算）
const BULGE_WINDOW = 0.10;       // 曲线腿的应有宽度取前后各这个腿长比例（按测站数）的运行中位；直线腿取全腿内部的中位
const BULGE_MARGIN = 1.0;        // 腿交界两侧、端帽范围之外各留这个笔宽不计
const BULGE_MIN_STATIONS = 8;    // 有效测站少于此的腿不量（钩、点的短腿），记明
const BULGE_MIN_AREA = 40;       // 超出面积（单位²）小于此不报
const BULGE_SERIF_NEAR = 1.5;    // 横腿端点的单侧（上侧）加宽离端点不到这个笔宽处起、总长不到 BULGE_SERIF_LEN 个笔宽的，是收笔的鳞／折角的肩，进端点留边
const BULGE_SERIF_LEN = 4.5;
const CAP_MAX = 150;             // 端帽（平直边链）的长度上限
const CAP_REACH = 80;            // 端帽搜索：射线最长、顶点离命中点 ≤15、中点离末端 ≤40
const SIMPLIFY_EPS = 1.2;        // 输出简化：近共线点去掉，保留拐点
const SIMPLIFY_MAX_SEG = 90;     // 输出简化后一段的最长

// ---------- 向量 ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const unit = a => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };
const median = arr => arr.slice().sort((x, y) => x - y)[Math.floor(arr.length / 2)];
const signedArea = ring => ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const deg = r => r * 180 / Math.PI;
const rad = d => d * Math.PI / 180;
const N8 = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]];

// ---------- 路径 → 环 ----------
// SVG 路径（M L H V Q T C S Z）→ 顶点环数组；曲线按 ≤5 单位的弦长细分成折线。rings.straight 记录直线命令（L H V Z）落到的
// [环号, 起点下标, 终点下标]，端帽与撇折接头靠它找笔画的平直端边（衬线边）。
export function pathToRings(d) {
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) ?? [];
  let i = 0, cmd = null, cur = [0, 0], start = [0, 0], ring = null, prevCtrl = null;
  const rings = [], straight = [], pending = [], tiny = [];
  const num = () => parseFloat(tokens[i++]);
  const flush = () => {
    if (ring && ring.length > 2) {
      // 外接框不到 TINY_RING 的环是切口留下的退化环（点环、1×1 的小环——已验收字里一万多个，真实墨迹里没有孔）：不算墨迹，
      // 留着会在栅格上苗出一个缺口，细化从缺口长出长刺（纽 第 5 笔竖的中线在并笔处鼓出 8）。全是退化环时留最大的那个，免得笔画成空。
      const w = Math.max(...ring.map(p => p[0])) - Math.min(...ring.map(p => p[0])), h = Math.max(...ring.map(p => p[1])) - Math.min(...ring.map(p => p[1]));
      if (w < TINY_RING && h < TINY_RING) { tiny.push(ring); ring = null; pending.length = 0; return; }
      const id = rings.length;
      for (const [a, b] of pending) if (a < ring.length && b < ring.length) straight.push([id, a, b]);
      rings.push(ring);
    }
    ring = null; pending.length = 0;
  };
  const line = p => { if (ring) pending.push([ring.length - 1, ring.length]); ring.push(p); cur = p; prevCtrl = null; };
  const cubic = (c1, c2, p) => {
    const n = Math.max(6, Math.ceil((Math.hypot(...sub(c1, cur)) + Math.hypot(...sub(c2, c1)) + Math.hypot(...sub(p, c2))) / 5));
    for (let k = 1; k <= n; k++) {
      const t = k / n, a = (1 - t) ** 3, b = 3 * (1 - t) ** 2 * t, c = 3 * (1 - t) * t * t, e = t ** 3;
      ring.push([a * cur[0] + b * c1[0] + c * c2[0] + e * p[0], a * cur[1] + b * c1[1] + c * c2[1] + e * p[1]]);
    }
    prevCtrl = c2; cur = p;
  };
  const quad = (c, p) => cubic([cur[0] + 2 * (c[0] - cur[0]) / 3, cur[1] + 2 * (c[1] - cur[1]) / 3], [p[0] + 2 * (c[0] - p[0]) / 3, p[1] + 2 * (c[1] - p[1]) / 3], p);
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
    if (!cmd) break;
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    const ox = rel ? cur[0] : 0, oy = rel ? cur[1] : 0;
    const at = () => [ox + num(), oy + num()];
    if (C === 'M') { const p = at(); flush(); ring = [p]; cur = p; start = p; cmd = rel ? 'l' : 'L'; }
    else if (C === 'L') line(at());
    else if (C === 'H') line([ox + num(), cur[1]]);
    else if (C === 'V') line([cur[0], oy + num()]);
    else if (C === 'Q') quad(at(), at());
    else if (C === 'T') quad(prevCtrl ? [2 * cur[0] - prevCtrl[0], 2 * cur[1] - prevCtrl[1]] : [...cur], at());
    else if (C === 'C') cubic(at(), at(), at());
    else if (C === 'S') { const c1 = prevCtrl ? [2 * cur[0] - prevCtrl[0], 2 * cur[1] - prevCtrl[1]] : [...cur]; cubic(c1, at(), at()); }
    else if (C === 'Z') { if (ring && Math.hypot(...sub(cur, start)) > 0.5) pending.push([ring.length - 1, 0]); flush(); cur = [...start]; }
    else break;
  }
  flush();
  if (!rings.length && tiny.length) rings.push(tiny.reduce((a, r) => Math.max(...r.map(p => p[0])) - Math.min(...r.map(p => p[0])) + Math.max(...r.map(p => p[1])) - Math.min(...r.map(p => p[1])) > Math.max(...a.map(p => p[0])) - Math.min(...a.map(p => p[0])) + Math.max(...a.map(p => p[1])) - Math.min(...a.map(p => p[1])) ? r : a));
  rings.straight = straight;
  return rings;
}

// ---------- 栅格 ----------
export function boundsOf(rings, pad = 4) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const ring of rings) for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [Math.floor(x0) - pad, Math.floor(y0) - pad, Math.ceil(x1) + pad, Math.ceil(y1) + pad];
}

// 扫描线栅格化（奇偶填充）：像素中心 (x0 + (c+0.5)/scale, y0 + (r+0.5)/scale)，行 r 对应 y 向上坐标。
export function rasterize(rings, box, scale = 1) {
  const [x0, y0, x1, y1] = box, w = Math.ceil((x1 - x0) * scale), h = Math.ceil((y1 - y0) * scale);
  const data = new Uint8Array(w * h), xs = [], edges = [];
  for (const ring of rings) for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    if (a[1] !== b[1]) edges.push(a[1] < b[1] ? [a, b] : [b, a]);
  }
  for (let r = 0; r < h; r++) {
    const y = y0 + (r + 0.5) / scale;
    xs.length = 0;
    for (const [a, b] of edges) if (a[1] <= y && y < b[1]) xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil((xs[k] - x0) * scale - 0.5)), c1 = Math.min(w, Math.ceil((xs[k + 1] - x0) * scale - 0.5));
      for (let c = c0; c < c1; c++) data[r * w + c] = 1;
    }
  }
  return {w, h, data, x0, y0, scale};
}

// 一维平方距离变换（Felzenszwalb–Huttenlocher）。
function edt1d(f, d, n, v, z) {
  let k = 0;
  v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) { k--; s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; }
}

// 二维欧氏距离变换：墨迹内每个像素到最近的墨迹外像素的距离（像素单位）；墨迹外为 0。
export function edt(grid, w, h) {
  const INF = 1e12, n = Math.max(w, h), f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const g = new Float64Array(w * h), out = new Float64Array(w * h);
  for (let c = 0; c < w; c++) {
    for (let r = 0; r < h; r++) f[r] = grid[r * w + c] ? INF : 0;
    edt1d(f, d, h, v, z);
    for (let r = 0; r < h; r++) g[r * w + c] = d[r];
  }
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) f[c] = g[r * w + c];
    edt1d(f, d, w, v, z);
    for (let c = 0; c < w; c++) out[r * w + c] = Math.sqrt(d[c]);
  }
  return out;
}

// ---------- 细化 ----------
// 四方向并行细化（S、E、N、W 轮流）：每一轮只把「该方向邻居是背景」的边界像素当候选，条件是
//   ① 前景邻居 ≥ 2（端头受保护）② 删掉后 3×3 内前景仍 8 连通（按真实 8 邻接：环上相邻，或相隔一位的两个轴向位置 N–E、E–S、S–W、W–N）。
// 不用 Zhang–Suen：它会把 2 像素宽的斜线从两端蚕食掉（点的尾巴、撇尖、钩尖）。
// 8 邻域位掩码（N NE E SE S SW W NW 对应 bit 0..7）的查找表：前景邻居数、按真实 8 邻接（环上相邻或相隔一位的两个轴向位置）是否连通、可删（≥2 个前景邻居且删后仍连通）。
const RING8 = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]];
const ADJ8 = RING8.map((_, i) => RING8.map((__, j) => { const d = Math.abs(i - j), m = Math.min(d, 8 - d); return m === 1 || (m === 2 && i % 2 === 0 && j % 2 === 0); }));
const NEIGHBOR_COUNT = new Uint8Array(256), RING_CONNECTED = new Uint8Array(256), DELETABLE = new Uint8Array(256);
for (let mask = 0; mask < 256; mask++) {
  const idx = []; for (let i = 0; i < 8; i++) if (mask & (1 << i)) idx.push(i);
  NEIGHBOR_COUNT[mask] = idx.length;
  if (idx.length) { const seen = new Set([idx[0]]), st = [idx[0]]; while (st.length) { const q = st.pop(); for (const j of idx) if (!seen.has(j) && ADJ8[q][j]) { seen.add(j); st.push(j); } } RING_CONNECTED[mask] = seen.size === idx.length ? 1 : 0; }
  DELETABLE[mask] = idx.length >= 2 && RING_CONNECTED[mask] ? 1 : 0;
}

export function thin(grid, w, h) {
  const pad = 2, W = w + 2 * pad, H = h + 2 * pad, img = new Uint8Array(W * H);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) img[(r + pad) * W + c + pad] = grid[r * w + c];
  // 方向 S E N W 的邻居偏移（行、列）；行号向下为正，故 N 是 r-1
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  // 位序与 RING8 一致：bit0=N(0,1) bit1=NE(1,1) bit2=E(1,0) bit3=SE(1,-1) bit4=S(0,-1) bit5=SW(-1,-1) bit6=W(-1,0) bit7=NW(-1,1)
  const maskAt = (c, r) => (img[(r - 1) * W + c] ? 1 : 0) | (img[(r - 1) * W + c + 1] ? 2 : 0) | (img[r * W + c + 1] ? 4 : 0) | (img[(r + 1) * W + c + 1] ? 8 : 0) | (img[(r + 1) * W + c] ? 16 : 0) | (img[(r + 1) * W + c - 1] ? 32 : 0) | (img[r * W + c - 1] ? 64 : 0) | (img[(r - 1) * W + c - 1] ? 128 : 0);
  // 候选只可能是挨着背景的前景像素：维护一个边界像素表，每轮只查表里的像素；删掉的像素周围的前景像素下一轮进入边界表。与逐像素全扫的删除规则相同。
  // 边界表用动态数组：像素删掉后又可能重新成为边界，累计推入次数会超过像素总数（定长 typed array 越界写入会被静默丢弃，膏 第 9 笔的竖段就因此整个消失）
  const inFrontier = new Uint8Array(W * H), frontier = [];
  let tail = 0;
  const push = i => { if (!inFrontier[i]) { inFrontier[i] = 1; frontier[tail++] = i; } };
  for (let r = pad; r < pad + h; r++) for (let c = pad; c < pad + w; c++) {
    const i = r * W + c;
    if (img[i] && !(img[(r - 1) * W + c] && img[(r + 1) * W + c] && img[r * W + c - 1] && img[r * W + c + 1])) push(i);
  }
  for (let cycle = 0; cycle < 100000; cycle++) {
    let changed = 0;
    for (const [dc, dr] of DIRS) {
      // 候选按删除前的图一次标出、一起删（真正的并行：同一轮里互相支撑的两个像素同时删，圆头里 2 像素宽的碎块才会被蚕食掉；
      // 逐个复核再删会把碎块留下，脯 第 11 笔的点的主路径就在碎块里乱走）。代价是锥形末段会被蚕食，由 extendSkeletonEnds 补回。
      const mark = [];
      const count = tail;
      for (let k = 0; k < count; k++) {
        const i = frontier[k], r = (i - (i % W)) / W, c = i % W;
        if (!img[i] || img[(r + dr) * W + c + dc]) continue;
        if (DELETABLE[maskAt(c, r)]) mark.push(i);
      }
      for (const i of mark) {
        img[i] = 0;
        const r = (i - (i % W)) / W, c = i % W;
        for (let dr2 = -1; dr2 <= 1; dr2++) for (let dc2 = -1; dc2 <= 1; dc2++) { const j = (r + dr2) * W + c + dc2; if (img[j]) push(j); }
      }
      changed += mark.length;
      // 压缩边界表：去掉已删的像素
      let write = 0;
      for (let k = 0; k < tail; k++) { const i = frontier[k]; if (img[i]) frontier[write++] = i; else inFrontier[i] = 0; }
      tail = write;
    }
    if (!changed) break;
  }
  const out = new Uint8Array(w * h);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) out[r * w + c] = img[(r + pad) * W + c + pad];
  return out;
}

// ---------- 骨架端点延伸 ----------
// 四方向并行细化会从四个方向同时蚕食：端头每轮退 1 像素、两侧每轮共退 2 像素，两侧相遇时端头已退掉约半个笔宽（膏 第 9 笔横折的竖腿
// 只剩 62 单位，比右上角起笔头的毛刺还短，最长路径就选了毛刺）。把粗端的骨架终点沿末端走向在墨迹里续到快出墨迹处：
// 射线上各点的半宽须不低于端点半宽的 0.6（留在笔身里，不钻细缝，到端面前约 0.4 个半宽处停）、续出的长度 ≥ END_EXTEND_MIN；
// 细端（毛刺、衬尖）不延伸。返回补上的像素数。
const END_EXTEND_MIN = 20;        // 像素（scale 2 时 10 单位）
const END_EXTEND_THICK = 14;      // 端点半宽（像素）低于此视为细端，不延伸
export function extendSkeletonEnds(sk, grid, inside, D) {
  const {w, h, x0, y0, scale} = grid;
  const idx = (c, r) => r * w + c, inb = (c, r) => c >= 0 && r >= 0 && c < w && r < h;
  const P = (c, r) => [x0 + (c + 0.5) / scale, y0 + (r + 0.5) / scale];
  const nbrs = (c, r) => N8.map(([dc, dr]) => [c + dc, r + dr]).filter(([a, b]) => inb(a, b) && sk[idx(a, b)]);
  const ends = [];
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) if (sk[idx(c, r)] && nbrs(c, r).length === 1) ends.push([c, r]);
  let added = 0;
  for (const e of ends) {
    const dEnd = D(P(e[0], e[1]));
    if (dEnd < END_EXTEND_THICK) continue;
    // 沿链往回走 ≤ 8 步取末端方向
    let cur = e, back = e;
    const seen = new Set([e.join(',')]);
    for (let k = 0; k < 8; k++) {
      const nn = nbrs(cur[0], cur[1]).filter(p => !seen.has(p.join(',')));
      if (nn.length !== 1) break;
      back = cur; seen.add(cur.join(',')); cur = nn[0];
    }
    const dir = unit(sub(e, back));
    if (dir[0] === 0 && dir[1] === 1 && back === e) continue;
    let last = null, k = 1;
    for (; k <= 400; k++) {
      const q = [e[0] + dir[0] * k, e[1] + dir[1] * k];
      if (!inb(Math.round(q[0]), Math.round(q[1]))) break;
      const p = P(q[0], q[1]);
      if (!inside(p) || D(p) < 0.6 * dEnd) break;
      last = q;
    }
    if (!last || k - 1 < END_EXTEND_MIN) continue;
    const steps = Math.ceil(Math.hypot(last[0] - e[0], last[1] - e[1]));
    for (let t = 1; t <= steps; t++) {
      const q = [Math.round(e[0] + (last[0] - e[0]) * t / steps), Math.round(e[1] + (last[1] - e[1]) * t / steps)];
      if (!sk[idx(q[0], q[1])]) { sk[idx(q[0], q[1])] = 1; added++; }
    }
  }
  return added;
}

// ---------- 骨架断口桥接 ----------
// 细尾巴接圆头（脯 第 11 笔的点）这类颈口，细化后两侧的骨架之间会留下几个像素的断口：尾巴成了一个单独的连通分量，
// 最长路径只在圆头的环里打转。把相距 ≤ GAP_MAX 像素、连线全程在墨迹里且半宽不低于两端较小者的一半（不穿过颈口外的细缝）的
// 两个分量的最近一对像素连起来（每对分量只连一处）。
const GAP_MAX = 40;                 // 像素（scale 2 时 20 单位；脯 第 11 笔点尾巴与圆头之间的断口 30 像素）
export function bridgeSkeletonGaps(sk, grid, inside, D) {
  const {w, h, x0, y0, scale} = grid, n = w * h;
  const label = new Int32Array(n).fill(-1), comps = [];
  for (let i = 0; i < n; i++) {
    if (!sk[i] || label[i] >= 0) continue;
    const id = comps.length, stack = [i], px = [];
    label[i] = id;
    while (stack.length) {
      const p = stack.pop(); px.push(p);
      const c = p % w, r = (p - c) / w;
      for (const [dc, dr] of N8) { const c2 = c + dc, r2 = r + dr; if (c2 < 0 || r2 < 0 || c2 >= w || r2 >= h) continue; const q = r2 * w + c2; if (sk[q] && label[q] < 0) { label[q] = id; stack.push(q); } }
    }
    comps.push(px);
  }
  const P = (c, r) => [x0 + (c + 0.5) / scale, y0 + (r + 0.5) / scale];
  const inb = (c, r) => c >= 0 && r >= 0 && c < w && r < h;
  const segmentInside = (a, b) => { const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])), dMin = Math.min(D(P(a[0], a[1])), D(P(b[0], b[1]))) * 0.5; for (let t = 0; t <= steps; t++) { const c = Math.round(a[0] + (b[0] - a[0]) * t / steps), r = Math.round(a[1] + (b[1] - a[1]) * t / steps); if (!inside(P(c, r)) || D(P(c, r)) < dMin) return false; } return true; };
  // 分格找近邻
  const cell = GAP_MAX + 1, buckets = new Map();
  comps.forEach((px, id) => px.forEach(p => { const c = p % w, r = (p - c) / w, key = Math.floor(c / cell) + ',' + Math.floor(r / cell); (buckets.get(key) ?? buckets.set(key, []).get(key)).push([c, r, id]); }));
  const best = new Map();   // 分量对 → {d, a, b}
  comps.forEach((px, id) => px.forEach(p => {
    const c = p % w, r = (p - c) / w;
    for (let dc = -1; dc <= 1; dc++) for (let dr = -1; dr <= 1; dr++) {
      for (const [c2, r2, id2] of buckets.get((Math.floor(c / cell) + dc) + ',' + (Math.floor(r / cell) + dr)) ?? []) {
        if (id2 <= id) continue;
        const d = Math.hypot(c2 - c, r2 - r);
        if (d > GAP_MAX || d === 0) continue;
        const key = id + ':' + id2, cur = best.get(key);
        if (!cur || d < cur.d) best.set(key, {d, a: [c, r], b: [c2, r2]});
      }
    }
  }));
  let bridges = 0;
  for (const {a, b} of best.values()) {
    if (!segmentInside(a, b)) continue;
    const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]));
    for (let t = 1; t < steps; t++) { const c = Math.round(a[0] + (b[0] - a[0]) * t / steps), r = Math.round(a[1] + (b[1] - a[1]) * t / steps); if (inb(c, r) && !sk[r * w + c]) sk[r * w + c] = 1; }
    bridges++;
  }
  return bridges;
}

// ---------- 骨架图 ----------
// 骨架 → 图：端点（度 ≤ 1）、交叉簇（相连的度 ≥ 3 像素）、两者之间的像素链（同一条链从两端各发现一次，去重）。
export function skeletonGraph(sk, w, h) {
  const idx = (c, r) => r * w + c, inb = (c, r) => c >= 0 && r >= 0 && c < w && r < h;
  const deg = new Uint8Array(w * h);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) if (sk[idx(c, r)]) for (const [dc, dr] of N8) if (inb(c + dc, r + dr) && sk[idx(c + dc, r + dr)]) deg[idx(c, r)]++;
  const nodeOf = new Int32Array(w * h).fill(-1), nodes = [], endpoints = [], clusters = [], seen = new Uint8Array(w * h);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const i = idx(c, r);
    if (!sk[i] || deg[i] < 3 || seen[i]) continue;
    const stack = [i], pixels = [];
    seen[i] = 1;
    while (stack.length) {
      const p = stack.pop();
      pixels.push(p);
      const pc = p % w, pr = (p - pc) / w;
      for (const [dc, dr] of N8) { const q = idx(pc + dc, pr + dr); if (!inb(pc + dc, pr + dr) || !sk[q] || seen[q] || deg[q] < 3) continue; seen[q] = 1; stack.push(q); }
    }
    const id = nodes.length;
    nodes.push({kind: 'junction', pixels});
    clusters.push(id);
    for (const p of pixels) nodeOf[p] = id;
  }
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const i = idx(c, r);
    if (!sk[i] || deg[i] > 1) continue;
    const id = nodes.length;
    nodes.push({kind: 'end', pixels: [i]});
    nodeOf[i] = id;
    endpoints.push(id);
  }
  const edges = [], used = new Set();
  const walkFrom = (startPixel, fromNode) => {
    const sc = startPixel % w, sr = (startPixel - sc) / w;
    for (const [dc, dr] of N8) {
      const c = sc + dc, r = sr + dr;
      if (!inb(c, r)) continue;
      const q = idx(c, r);
      if (!sk[q]) continue;
      if (nodeOf[q] >= 0) { if (nodeOf[q] !== fromNode) edges.push({from: fromNode, to: nodeOf[q], chain: [startPixel, q]}); continue; }
      const pair = Math.min(startPixel, q) + ',' + Math.max(startPixel, q);
      if (used.has(pair)) continue;
      used.add(pair);
      const chain = [startPixel, q];
      let prev = startPixel, cur = q;
      while (nodeOf[cur] < 0) {
        const cc = cur % w, cr = (cur - cc) / w;
        let next = -1;
        for (const [dc2, dr2] of N8) {
          const c2 = cc + dc2, r2 = cr + dr2;
          if (!inb(c2, r2)) continue;
          const q2 = idx(c2, r2);
          if (!sk[q2] || q2 === prev || (nodeOf[q2] >= 0 && nodeOf[q2] === fromNode && chain.length <= 2)) continue;
          next = q2;
          break;
        }
        if (next < 0) break;
        chain.push(next);
        prev = cur;
        cur = next;
      }
      edges.push({from: fromNode, to: nodeOf[cur] >= 0 ? nodeOf[cur] : fromNode, chain});
    }
  };
  for (const e of endpoints) walkFrom(nodes[e].pixels[0], e);
  for (const j of clusters) for (const p of nodes[j].pixels) walkFrom(p, j);
  const uniq = new Map();
  for (const e of edges) {
    if (e.to === e.from) continue;
    const key = e.chain.slice().sort((a, b) => a - b).join(',');
    if (!uniq.has(key)) uniq.set(key, e);
  }
  return {nodes, edges: [...uniq.values()], endpoints, clusters, w, h};
}

// 图上最短路径（边权 = 链长），返回经过的边序列（带方向）。
export function shortestPath(graph, from, to) {
  const adj = new Map();
  for (const e of graph.edges) {
    (adj.get(e.from) ?? adj.set(e.from, []).get(e.from)).push({node: e.to, edge: e});
    (adj.get(e.to) ?? adj.set(e.to, []).get(e.to)).push({node: e.from, edge: e});
  }
  const dist = new Map([[from, 0]]), prev = new Map(), queue = [from];
  while (queue.length) {
    queue.sort((a, b) => dist.get(a) - dist.get(b));
    const u = queue.shift();
    if (u === to) break;
    for (const {node, edge} of adj.get(u) ?? []) {
      const nd = dist.get(u) + edge.chain.length;
      if (nd < (dist.get(node) ?? Infinity)) { dist.set(node, nd); prev.set(node, {u, edge}); if (!queue.includes(node)) queue.push(node); }
    }
  }
  if (!dist.has(to)) return null;
  const path = [];
  for (let v = to; v !== from;) { const {u, edge} = prev.get(v); path.unshift({edge, forward: edge.from === u}); v = u; }
  return path;
}

// ---------- 折线工具 ----------
const toPoints = (chain, grid) => chain.map(i => { const c = i % grid.w, r = (i - c) / grid.w; return [grid.x0 + (c + 0.5) / grid.scale, grid.y0 + (r + 0.5) / grid.scale]; });
export const polylineLength = pts => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);

// 等弧长重采样成 n 个点（含两端）。
export function resampleN(pts, n) {
  const s = [0];
  for (let i = 1; i < pts.length; i++) s.push(s.at(-1) + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const L = s.at(-1), out = [];
  if (!L) return Array.from({length: n}, () => [...pts[0]]);
  for (let k = 0; k < n; k++) {
    const d = L * k / (n - 1);
    let j = 1;
    while (j < s.length - 1 && s[j] < d) j++;
    const t = (d - s[j - 1]) / (s[j] - s[j - 1] || 1);
    out.push([pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * t, pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * t]);
  }
  return out;
}

export const segDist = (p, a, b) => { const ab = sub(b, a), l2 = dot(ab, ab) || 1; const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)); return Math.hypot(p[0] - a[0] - ab[0] * t, p[1] - a[1] - ab[1] * t); };

// Douglas–Peucker 简化（去近共线点、保留拐点），过长的一段再按 ≤ maxSeg 插点。
export function simplify(pts, eps, maxSeg = SIMPLIFY_MAX_SEG) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    let far = -1, dmax = 0;
    for (let k = i + 1; k < j; k++) { const d = segDist(pts[k], pts[i], pts[j]); if (d > dmax) { dmax = d; far = k; } }
    if (dmax > eps && far > 0) { keep[far] = 1; stack.push([i, far], [far, j]); }
  }
  const out = [];
  for (let i = 0; i < pts.length; i++) if (keep[i]) {
    if (out.length) { const a = out.at(-1), b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(L / maxSeg); for (let q = 1; q < n; q++) out.push([a[0] + (b[0] - a[0]) * q / n, a[1] + (b[1] - a[1]) * q / n]); }
    out.push(pts[i]);
  }
  return out;
}

// 墨迹内判定（多边形偶奇）与距离变换的双线性插值。
function sampler(rings, grid, dist) {
  const inside = point => {
    let c = 0;
    for (const ring of rings) for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      if ((a[1] <= point[1] && point[1] < b[1]) || (b[1] <= point[1] && point[1] < a[1])) { const x = a[0] + (point[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]); if (x > point[0]) c++; }
    }
    return c % 2 === 1;
  };
  const D = point => {
    const fx = (point[0] - grid.x0) * grid.scale - 0.5, fy = (point[1] - grid.y0) * grid.scale - 0.5;
    const c0 = Math.floor(fx), r0 = Math.floor(fy);
    if (c0 < 0 || r0 < 0 || c0 + 1 >= grid.w || r0 + 1 >= grid.h) return 0;
    const tx = fx - c0, ty = fy - r0, at = (c, r) => dist[r * grid.w + c];
    return (at(c0, r0) * (1 - tx) + at(c0 + 1, r0) * tx) * (1 - ty) + (at(c0, r0 + 1) * (1 - tx) + at(c0 + 1, r0 + 1) * tx) * ty;
  };
  return {inside, D};
}

// 外缘（无衬线侧）的方向表：横 → 下；竖、撇 → 左；往右下的点、捺 → 右；往右上的提 → 下。量测站的法向朝向与画板的外缘叠加共用这一份
// （用户 2026-12-14：每个笔画都该按轨迹方向、去掉起收笔的切面后判哪一边是外缘——方向表先对齐，按几何判另议）
const outerSide = d => Math.abs(d[1]) <= Math.abs(d[0]) * 0.6 ? [0, -1] : Math.abs(d[0]) <= Math.abs(d[1]) * 0.6 ? [-1, 0] : d[1] > 0 ? [0, -1] : d[0] > 0 ? [1, 0] : [-1, 0];

// ---------- 主流程 ----------
// 重算一笔的中线。strokePath 是该笔的轮廓路径，feature 是笔名（定向与腿的类型），options.direction.start 可代替笔名定向。
// 返回 {points, notes, caps, legs, skeleton, grid, dist}；算不出时 points 为 null，notes 说明原因。
// skeleton = {w, h, x0, y0, scale, data}：细化后的骨架位图（像素中心 = (x0 + (c+0.5)/scale, y0 + (r+0.5)/scale)），供调试与画板参考层。
// 笔身中线：横（竖）的笔身是墨迹最下（左）一侧起连续的那一段，最薄处的厚度当笔身厚，厚度不超过它的 1.6 倍 + 4 的列（行）是笔身，
// 下缘（左缘）离笔身下缘（左缘）的中位不超过 6 的才留在同一条笔身上（并进来的别笔墨、起笔头、收笔鳞都厚、都不平）；中线取各列（行）截面中点的中位
function axisBodyLine(inside, box, axis) {
  const [bx0, by0, bx1, by1] = box;
  const cols = [];
  if (axis === 'x') {
    for (let x = Math.ceil(bx0); x <= bx1; x += 2) {
      let bottom = null;
      for (let y = Math.floor(by0); y <= by1; y += 0.5) if (inside([x, y])) { bottom = y; break; }
      if (bottom == null) continue;
      let top = bottom;
      while (top + 0.5 <= by1 && inside([x, top + 0.5])) top += 0.5;
      cols.push({at: x, low: bottom, h: top - bottom});
    }
  } else {
    for (let y = Math.ceil(by0); y <= by1; y += 2) {
      let left = null;
      for (let x = Math.floor(bx0); x <= bx1; x += 0.5) if (inside([x, y])) { left = x; break; }
      if (left == null) continue;
      let right = left;
      while (right + 0.5 <= bx1 && inside([right + 0.5, y])) right += 0.5;
      cols.push({at: y, low: left, h: right - left});
    }
  }
  if (cols.length < 6) return null;
  const hs = cols.map(c => c.h).sort((a, b) => a - b), h0 = hs[Math.floor(hs.length * 0.2)];
  const body = cols.filter(c => c.h <= 1.6 * h0 + 4);
  if (body.length < 6 || body.length < 0.25 * cols.length) return null;
  const lows = body.map(c => c.low).sort((a, b) => a - b), low = lows[lows.length >> 1];
  const flat = body.filter(c => Math.abs(c.low - low) <= 6);
  if (flat.length < 6) return null;
  const mids = flat.map(c => c.low + c.h / 2).sort((a, b) => a - b), mid = mids[mids.length >> 1];
  const from = Math.min(...flat.map(c => c.at)), to = Math.max(...flat.map(c => c.at));
  // 下缘（左缘）同样平的列不论厚薄都算这条笔身够得着的范围（块、鳞压在上面的那一段笔身还在）
  const reachCols = cols.filter(c => Math.abs(c.low - low) <= 6), reachFrom = Math.min(...reachCols.map(c => c.at)), reachTo = Math.max(...reachCols.map(c => c.at));
  return axis === 'x' ? {from, to, span: to - from, thick: h0, reach: reachTo - reachFrom, line: [[from, mid], [to, mid]], reachLine: [[reachFrom, mid], [reachTo, mid]]}
    : {from, to, span: to - from, thick: h0, reach: reachTo - reachFrom, line: [[mid, from], [mid, to]], reachLine: [[mid, reachFrom], [mid, reachTo]]};
}

// 折笔后一个成分的走向判据（方向向量是字形坐标，y 向上）：撇→左下；横起头的折→向下；竖起头的折、竖弯→向右；提→右上；点→右下。
// 不是这种折笔（横、竖、钩笔等）返回 null
function foldTailOf(name) {
  if (typeof name !== 'string') return null;
  const m = /^(横|竖|撇|点)(撇|折|提|点|弯)/.exec(name);
  if (!m) return null;
  const [, head, tail] = m;
  if (tail === '撇') return d => d[0] < 0 && d[1] < 0;
  if (tail === '折') return head === '横' ? d => d[1] < 0 && Math.abs(d[1]) >= 0.5 * Math.abs(d[0]) : d => d[0] > 0 && Math.abs(d[1]) <= 0.7 * Math.abs(d[0]);
  if (tail === '提') return d => d[0] > 0 && d[1] >= -0.3 * Math.abs(d[0]);
  if (tail === '点') return d => d[0] > 0 && d[1] < 0 && Math.abs(d[1]) >= 0.3 * Math.abs(d[0]);
  return d => d[0] > 0;   // 竖弯
}

// 路径上最大的转角（前后各 TURN_WINDOW 的弦夹角）与它在中线上的位置
function pathTurn(pts2) {
  const dense = resampleN(pts2, Math.max(8, Math.round(polylineLength(pts2) / 2)));
  const step = polylineLength(dense) / (dense.length - 1), h = Math.max(2, Math.round(TURN_WINDOW / step));
  let turn = 0, at = -1;
  for (let i = h; i + h < dense.length; i++) {
    const a = unit(sub(dense[i], dense[i - h])), b = unit(sub(dense[i + h], dense[i]));
    const t = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
    if (t > turn) { turn = t; at = i; }
  }
  return {turn, at, dense};
}

export function outlineMedian(strokePath, feature = null, {scale = RASTER_SCALE, direction = null, eps = SIMPLIFY_EPS} = {}) {
  const notes = [];
  const rings = typeof strokePath === 'string' ? pathToRings(strokePath) : strokePath;
  const name = typeof feature === 'string' ? feature : null;
  const box = boundsOf(rings, 4);
  const grid = rasterize(rings, box, scale);
  const dist = edt(grid.data, grid.w, grid.h);
  const skeletonData = thin(grid.data, grid.w, grid.h);
  const skeleton = {w: grid.w, h: grid.h, x0: grid.x0, y0: grid.y0, scale, data: skeletonData};
  const {inside, D} = sampler(rings, grid, dist);
  const skelD = [];
  for (let i = 0; i < skeletonData.length; i++) if (skeletonData[i]) skelD.push(D(toPoints([i], grid)[0]));
  // 粗端的骨架终点续到快出墨迹处（细化会从端头蚕食掉约半个笔宽）
  const extended = extendSkeletonEnds(skeletonData, grid, inside, D);
  // 颈口的断口连上（细尾巴接圆头）
  const bridged = bridgeSkeletonGaps(skeletonData, grid, inside, D);
  const graph = skeletonGraph(skeletonData, grid.w, grid.h);
  pruneGraph(graph, scale, notes);
  const ring0 = rings.slice().sort((x, y) => Math.abs(signedArea(y)) - Math.abs(signedArea(x)))[0], ringArea = signedArea(ring0);

  // 路径端 = 度为 1 的节点；取最长的一条为主路径。打断环之后网的边缘也会出现度为 1 的节点（它们本是交叉），细尾巴接圆头的笔
  // （脯 第 11 笔的点）圆头里的网边缘互连成的主路径会把真正的尾巴丢掉：所以有真正骨架端点（kind 为 end）参与的路径里最长的一条
  // 达到全局最长路径的 85% 以上时就取它。钩尖、横的左端常带小环或小簇，打断后是交叉簇而不是端点（膀 第 13 笔横折钩），
  // 只有它们参与的那条要长得多时仍取全局最长的那条。
  const degree = new Map();
  for (const e of graph.edges) { degree.set(e.from, (degree.get(e.from) ?? 0) + 1); degree.set(e.to, (degree.get(e.to) ?? 0) + 1); }
  const allTermini = [...degree.entries()].filter(([, d]) => d === 1).map(([n]) => n);
  if (allTermini.length < 2) return {points: null, notes: [...notes, '骨架没有连通的两个路径端'], skeleton, grid, dist};
  // 折角外尖里的角刺：折笔拐角的外尖角（没有肩部衬线切掉的）里骨架会伸出一根短枝——赢 第 3 笔竖折的折角外尖里那根 69 长，比上面的竖（40）还长，
  // 按最长路径它就被当成起笔端、真正的竖反而丢了。角刺的末端落在轮廓的钝角顶点上（内角 ≥ 55°），且离最近的交叉点很近（不超过 1.5 倍笔宽 + 40）；
  // 真正的笔端不会这样：粗端在端面正中（离顶点半个笔宽），尖端的楔角又很锐（撇尖、钩尖 < 50°）。这种端不当笔的一端，除非剩下的不够两个。
  const nodePos = n => { const ps = graph.nodes[n].pixels; return toPoints([Math.round(ps.reduce((t, p) => t + p, 0) / ps.length)], grid)[0]; };
  const W = 2 * median([...skelD]) / scale;   // 字形单位（D 给的是栅格像素）
  const spurEnds = new Set();
  for (const n of allTermini) {
    const p = nodePos(n);
    const vi = ring0.reduce((best, v, i) => Math.hypot(v[0] - p[0], v[1] - p[1]) < Math.hypot(ring0[best][0] - p[0], ring0[best][1] - p[1]) ? i : best, 0), v = ring0[vi];
    if (Math.hypot(v[0] - p[0], v[1] - p[1]) > 0.3 * W + 4) continue;
    const a = sub(ring0[(vi + ring0.length - 1) % ring0.length], v), b = sub(ring0[(vi + 1) % ring0.length], v);
    const ang = Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (Math.hypot(...a) * Math.hypot(...b) || 1))));
    // 凹点的内角是 360° − 边夹角，只有凸点（边夹角即内角）才算
    const convex = cross(a, b) * ringArea < 0;   // a＝prev−v、b＝next−v：凸点（顺时针多边形右转、逆时针左转）时这个叉积与面积符号相反
    if (!convex || ang < rad(55)) continue;
    // 到最近交叉点的枝长
    let L = 0, cur = n, prev = null, ok = false;
    for (let steps = 0; steps < 50; steps++) {
      const e = graph.edges.find(e => (e.from === cur || e.to === cur) && e !== prev); if (!e) break;
      const next = e.from === cur ? e.to : e.from; L += e.chain.length / scale; prev = e; cur = next;
      if ((degree.get(cur) ?? 0) >= 3) { ok = true; break; }
    }
    if (ok && L <= 1.5 * W + 40) spurEnds.add(n);
  }
  // 只是候选：去掉它之后的主路径，起笔段的走向得更符合笔名才采用（钩尖也是钝角顶点、也离拐角很近，化 第 4 笔竖弯钩的钩尖就是这样，不能去掉）
  // 提的起笔瓣：宋体的提（次、冷 的提）起笔顿成一个圆头的长瓣挂在提的根部，上头还有一道细的入笔尾巴（资 第 2 笔：瓣 90 长、宽 24），
  // 骨架在瓣里只有正中一根。用户画的：从尾巴左端进、沿瓣的左侧下去、到底转回来、沿右侧上来再提——所以瓣不当笔的一端（否则最长路径
  // 把瓣当成起笔段、尾巴丢掉），量完腿后再把这一圈插回根部。判法：笔名带「提」，骨架真端点、圆头（端点的半宽 ≥ 枝宽的 0.3，且端点 1 倍枝宽内没有平直端边），
  // 到交叉点的枝长 ≥ 2 倍枝宽且 ≥ 40，交叉点度 ≥ 3 且瓣朝后挂着（与另外两枝的夹角都 ≥ 80°；带宽里打断梯子网留下的假端点与提同向，不算）。
  // 端点半宽的门槛原是 0.35：瓣的圆头在 0.335 以上、提尖在 0.28 以下，0.35 卡在圆头那一簇的临界上——润、沉、潮、冷 等 32 笔的圆头是 0.335–0.349，差一点没判上，
  // 中线从瓣底起笔（用户 2026-12-11：汁 是标准，氵 的提画法要一致）；挂到 0.30，两簇的正中。竖提 的竖顶也在 0.30 上下，被「近旁有平直端边」挡在外面。
  const lobes = [];
  if (/提/.test(name ?? '')) for (const n of allTermini) {
    let cur = n, prev = null; const pixels = []; let reached = false;
    for (let steps = 0; steps < 200; steps++) {
      const e = graph.edges.find(e => (e.from === cur || e.to === cur) && e !== prev); if (!e) break;
      const chain = e.from === cur ? e.chain : [...e.chain].reverse();
      for (const i of chain) if (pixels.at(-1) !== i) pixels.push(i);
      prev = e; cur = e.to === cur ? e.from : e.to;
      if ((degree.get(cur) ?? 0) >= 3) { reached = true; break; }
    }
    if (!reached) continue;
    const pts2 = pixels.map(i => toPoints([i], grid)[0]);
    let L = 0; for (let i = 1; i < pts2.length; i++) L += Math.hypot(pts2[i][0] - pts2[i - 1][0], pts2[i][1] - pts2[i - 1][1]);
    const half = pts2.map(p => D(p) / scale), wB = 2 * median(half);
    if (!(L >= 2 * wB && L >= 40 && half[0] >= 0.30 * wB)) continue;
    const endP = pts2[0];
    if ((rings.straight ?? []).some(([ri, a0, a1]) => ri === 0 && polylineLength(rings[0].slice(a0, a1 + 1)) >= 8 && Math.hypot((rings[0][a0][0] + rings[0][a1][0]) / 2 - endP[0], (rings[0][a0][1] + rings[0][a1][1]) / 2 - endP[1]) <= wB)) continue;
    // 瓣须「朝后」挂着：在交叉点处它与另外两条枝的夹角都 ≥ 80°（带宽里的假端点——打断梯子网留下的——与提同向，不算）
    const lobeDir = unit(sub(pts2[pts2.length - 2] ?? pts2[0], pts2.at(-1)));
    const others = graph.edges.filter(e => e !== prev && (e.from === cur || e.to === cur));
    const away = others.map(e => { const ch = e.from === cur ? e.chain : [...e.chain].reverse(); const q = toPoints([ch[Math.min(ch.length - 1, 8)]], grid)[0]; return unit(sub(q, pts2.at(-1))); });
    if (away.length < 2 || away.some(d => dot(lobeDir, d) > Math.cos(rad(80)))) continue;
    lobes.push({end: n, junction: cur, pts: pts2, half});
  }
  const lobeEnds = new Set(lobes.map(lobe => lobe.end));
  // 瓣不当笔端是定的（不像角刺还要看起笔段走向）；去掉后不够两个端时才留
  const termini = allTermini.length - lobeEnds.size >= 2 ? allTermini.filter(n => !lobeEnds.has(n)) : [...allTermini];
  const realEnds = new Set(termini.filter(n => graph.nodes[n].kind === 'end'));
  let best = null, bestReal = null;
  for (let i = 0; i < termini.length; i++) for (let j = i + 1; j < termini.length; j++) {
    const path = shortestPath(graph, termini[i], termini[j]);
    if (!path) continue;
    const length = path.reduce((s, e) => s + e.edge.chain.length, 0), real = realEnds.has(termini[i]) || realEnds.has(termini[j]);
    if (!best || length > best.length) best = {path, length};
    if (real && (!bestReal || length > bestReal.length)) bestReal = {path, length};
  }
  if (bestReal && bestReal.length >= 0.85 * best.length) best = bestReal;
  if (!best) return {points: null, notes: [...notes, '骨架不连通'], skeleton, grid, dist};
  const pathPoints = path => { const out = []; for (const e of path) { const chain = toPoints(e.forward ? e.edge.chain : [...e.edge.chain].reverse(), grid); for (const p of chain) if (!out.length || Math.hypot(p[0] - out.at(-1)[0], p[1] - out.at(-1)[1]) > 0.5) out.push(p); } return out; };
  // 起笔段走向是否符合笔名的头一个成分（竖→竖直、横→水平、撇→左下、捺／点→右下、提→右上）；别的成分不置可否
  const headOk = pts2 => {
    const cum = [0]; for (let i = 1; i < pts2.length; i++) cum.push(cum.at(-1) + Math.hypot(pts2[i][0] - pts2[i - 1][0], pts2[i][1] - pts2[i - 1][1]));
    let i = 1; while (i < cum.length - 1 && cum[i] < 60) i++;
    const d = unit(sub(pts2[i], pts2[0])), c = (name ?? '')[0];
    if (c === '竖') return Math.abs(d[0]) <= 0.35 * Math.abs(d[1]);
    if (c === '横') return Math.abs(d[1]) <= 0.35 * Math.abs(d[0]);
    if (c === '撇') return d[0] < 0 && d[1] < 0;
    if (c === '捺' || c === '点') return d[0] > 0 && d[1] < 0;
    if (c === '提') return d[0] > 0 && d[1] > 0;
    return true;
  };
  // 路径的方向此时还没定（后面按笔名定向），两种走向都算
  const headEither = path => { const p = pathPoints(path); return headOk(p) || headOk([...p].reverse()); };
  if (spurEnds.size && headEither(best.path) === false) {
    const keep = allTermini.filter(n => !spurEnds.has(n));
    let alt = null;
    if (keep.length >= 2) for (let i = 0; i < keep.length; i++) for (let j = i + 1; j < keep.length; j++) { const path = shortestPath(graph, keep[i], keep[j]); if (!path) continue; const length = path.reduce((t, e) => t + e.edge.chain.length, 0); if (!alt || length > alt.length) alt = {path, length}; }
    if (alt && headEither(alt.path)) { best = alt; notes.push(`折角外尖的角刺不当笔端：${[...spurEnds].map(n => nodePos(n).map(Math.round)).join(' ')}（去掉后起笔段才是${name}）`); }
  }
  // 折笔的主路径要经过拐角（用户 2026-12-12 保存 亸 第 6 笔横撇：横从左端走到右段、拐角、撇到尖；勃 第 5 笔、蟹 第 2 笔同一种）：
  // 撇腿挂在横的右段下面时，横的左右两端之间的路径最长、整条没有拐角，撇腿就不在中线上——量出来沿横走到头（亸 6、勃 5），
  // 或者只有横、过不了长度门禁（蟹 2）。笔名是「横／竖／撇／点 + 撇／折／提／点／弯」起头的折笔，而最长路径上没有转角 ≥ TURN_MIN 的，
  // 改取经过拐角、起笔段与拐过去之后的走向都合笔名的最长路径；没有这样的路径就照旧
  // 钩笔同理（用户 2026-12-12 保存 寝 第 11 笔横钩）：钩是横的右端下挂着的一块实心楔子，横的左右两端之间仍是最长路径，钩就不在中线上——
  // 横钩「直」一类的 14 笔都是这样（勃 4、懿 5、挥 5、膀 10……）。钩笔的主路径末端要拐出钩：最大转角处之后（钩腿）不超过 250、转角 ≥ 60° 才认
  const fold = foldTailOf(name), hookName = /钩$/.test(name ?? '');
  const tailOk = (p, t) => {
    const d = unit(sub(p.at(-1), t.dense[t.at]));
    if (fold) return fold(d);
    return t.turn >= rad(HOOK_TURN) && polylineLength(t.dense.slice(t.at)) <= HOOK_LEG_MAX;
  };
  if ((fold || hookName) && pathTurn(pathPoints(best.path)).turn < rad(TURN_MIN)) {
    let alt = null;
    for (let i = 0; i < termini.length; i++) for (let j = i + 1; j < termini.length; j++) {
      const path = shortestPath(graph, termini[i], termini[j]); if (!path) continue;
      const pts2 = pathPoints(path), turned = pathTurn(pts2);
      if (turned.turn < rad(TURN_MIN)) continue;
      const length = path.reduce((s, e) => s + e.edge.chain.length, 0);
      if ([pts2, [...pts2].reverse()].some(p => { const t = pathTurn(p); return headOk(p) && tailOk(p, t); })) {
        if (!alt || length > alt.length) alt = {path, length};
      }
    }
    if (alt) { notes.push(`${hookName && !fold ? '钩笔' : '折笔'}的主路径改取经过拐角的一条：${Math.round(alt.length / scale)}px（最长的那条 ${Math.round(best.length / scale)}px 没有拐角）`); best = alt; }
  }
  notes.push(`主路径 ${Math.round(best.length / scale)}px，${termini.length} 个路径端${extended ? `，骨架端点延伸 ${extended} 像素` : ''}${bridged ? `，桥接断口 ${bridged} 处` : ''}`);
  // 提的起笔瓣：只留主路径真经过其交叉点的（尾巴→提 那条），其余忽略
  const keptLobes = lobes.filter(lobe => best.path.some(e => e.edge.from === lobe.junction || e.edge.to === lobe.junction));
  if (keptLobes.length) notes.push(`提的起笔瓣不当笔端：${keptLobes.map(lobe => lobe.pts[0].map(Math.round) + '（长 ' + Math.round(polylineLength(lobe.pts)) + '）').join(' ')}`);
  // 路径端多于两个时记下各端的位置与种类（真端点／打断环后留下的簇）和两条候选长度，排查主路径选错时看（腕 第 9 笔横撇）
  if (termini.length > 2) {
    const nodePos = n => { const ps = graph.nodes[n].pixels; return toPoints([Math.round(ps.reduce((t, p) => t + p, 0) / ps.length)], grid)[0].map(Math.round); };
    notes.push(`路径端 ${termini.map(n => `(${nodePos(n)})${graph.nodes[n].kind === 'end' ? '' : '簇'}`).join(' ')}；全局最长 ${Math.round(best.length / scale)}，真端点最长 ${bestReal ? Math.round(bestReal.length / scale) : '-'}，取${best === bestReal ? '真端点' : '全局'}最长`);
  }
  let pts = [];
  for (const e of best.path) {
    const chain = toPoints(e.forward ? e.edge.chain : [...e.edge.chain].reverse(), grid);
    for (const p of chain) if (!pts.length || Math.hypot(p[0] - pts.at(-1)[0], p[1] - pts.at(-1)[1]) > 0.5) pts.push(p);
  }

  // 纯横、纯竖的主路径盖不住笔身时按笔身的中线走（用户 2026-12-12 保存 飕 第 7 笔横）：短横右端的收笔鳞又高又宽，细化把鳞下方那一段横身的骨架吃掉了，
  // 只剩左段和斜着伸进鳞里的斜枝——最长路径从横的左端斜着爬进鳞（跨 61、域 110）；跳 5、蹦 5、璞 2 等十几笔同样。
  // 并进来的别笔墨也会把主路径带走：薜 16、票 5、凋 6 的竖带着半截横，氯 7 的横带着上一笔的竖尾，聋 8 的竖带着捺脚——最长路径拐进那块墨里。
  // 横（平撇）、竖（竖撇）的区域沿轴线不短于横跨（竖着的区域叫横是对应错了，不替它编一条短线），笔身中线（axisBodyLine）盖得住区域的一半以上时：
  // 主路径两种走向都不合笔名（起笔段不是横平竖直），或沿轴线的跨度不到笔身的 75% 且不是落在同一条笔身上的一小段，就用笔身中线当主路径
  const axis = name === '横' || name === '平撇' ? 'x' : name === '竖' || name === '竖撇' ? 'y' : null;
  const body = axis ? axisBodyLine(inside, box, axis) : null;
  if (body) {
    const ext = axis === 'x' ? box[2] - box[0] : box[3] - box[1], perp = axis === 'x' ? box[3] - box[1] : box[2] - box[0];
    const off = body.line[0][axis === 'x' ? 1 : 0];
    const along = pts.filter(p => Math.abs(p[axis === 'x' ? 1 : 0] - off) <= 8).length / pts.length;
    const span = axis === 'x' ? Math.max(...pts.map(p => p[0])) - Math.min(...pts.map(p => p[0])) : Math.max(...pts.map(p => p[1])) - Math.min(...pts.map(p => p[1]));
    const shaped = ext >= perp && body.span >= 0.5 * ext;
    // 跨度不够的哪怕落在同一条笔身上也换：短横的鳞又高又宽时主路径只有左段、末几站的截面中点翘进鳞里（斌 8：跨 92、笔身 130，中线末点翘高 38）
    if (shaped && (!headEither(best.path) || span < 0.75 * body.span)) {
      notes.push(`主路径盖不住笔身（${axis === 'x' ? '横' : '竖'}跨 ${Math.round(span)}、笔身 ${Math.round(body.span)}${headEither(best.path) ? '' : '、走向不合笔名'}）：按笔身中线走 ${body.line.map(p => p.map(Math.round).join(',')).join('→')}`);
      pts = body.line.map(p => [...p]);
    }
  }
  // 方向：按笔名。纯横、横钩、平点、提、捺类（捺、平捺）、卧钩起笔在左端（横会上扬、提往右上、平捺右端略高，不能按高低定；
  // 平点是写平的点，从左往右——原先归在「其余取高的一端、差不多高时在右上」，雨字头的四个点里有从右往左的，儒 第 7–10 笔全是；用户 2026-12-11 定，任务 7.3 ①）；
  // 带折的横类（横折、横折钩、横撇……）横在顶上，起笔在高的一端（横折钩的横可能被切进邻笔，左端就成了钩尖），两端差不多高再取左；
  // 竖类起笔在上端；其余（撇、点、撇折、竖撇以外的弯钩、斜钩……）起笔在高的一端，差不多高时撇／点类在右上。
  // 不给笔名时按 direction.start（旧中线的起笔点）定向。
  if (name) {
    const a = pts[0], b = pts.at(-1);
    // 竖提 起笔在竖的顶端（竖类），不在左端：左端是竖的底、提的根。原先归在「提类起笔在左端」，即 底 氏 的 竖提 中线从底往顶画（任务 7.3）
    const leftStart = name === '横' || name === '平点' || name === '提' || /捺$/.test(name) || name === '卧钩' || name === '横钩';
    const higher = a[1] > b[1], left = a[0] < b[0], dy = Math.abs(a[1] - b[1]);
    const startIsA = leftStart ? left : /^横/.test(name) ? (dy > 40 ? higher : left) : /^竖/.test(name) ? higher : dy > 20 ? higher : a[0] > b[0];
    if (!startIsA) pts.reverse();
  } else if (direction?.start) {
    const d0 = Math.hypot(pts[0][0] - direction.start[0], pts[0][1] - direction.start[1]), d1 = Math.hypot(pts.at(-1)[0] - direction.start[0], pts.at(-1)[1] - direction.start[1]);
    if (d1 < d0) pts.reverse();
  }

  const ctx = {rings, grid, scale, inside, D, dist, name, notes, lobes: keptLobes, ring0: rings.slice().sort((x, y) => Math.abs(signedArea(y)) - Math.abs(signedArea(x)))[0]};
  const straightEnds = measureLegs(ctx, pts);
  if (!straightEnds) return {points: null, notes: [...notes, '切腿失败'], skeleton, grid, dist};
  let {points, caps} = applyCaps(ctx, straightEnds);

  // 轻度平滑（两端不动）+ 出区的点收进墨迹。先把「出去又绕回原处」的小游程去掉（宽笔身的骨架网里主路径会在网眼间绕一圈：
  // 脯 第 11 笔点的圆头里 (872,752)→(859,762)→(875,752)）：两点相距 < EXCURSION_CLOSE 而中间走过的弧长 > 20 的，中间那段删掉。
  const EXCURSION_CLOSE = 12;
  for (let found = true; found && points.length > 2;) {
    found = false;
    for (let i = 0; i < points.length - 2 && !found; i++) for (let j = i + 2; j < points.length; j++) {
      if (Math.hypot(points[i][0] - points[j][0], points[i][1] - points[j][1]) >= EXCURSION_CLOSE) continue;
      if (polylineLength(points.slice(i, j + 1)) <= 20) break;
      notes.push(`去掉 ${i + 1}→${j + 1} 点间绕回原处的游程`);
      points = [...points.slice(0, i + 1), ...points.slice(j)];
      found = true; break;
    }
  }
  // 提的起笔瓣：在主路径上离瓣的交叉点最近处插一圈——沿瓣的骨架下去（靠进笔那一侧偏 0.4 倍半宽）、到底转回（半圆）、沿另一侧上来
  let detourTotal = 0;
  for (const lobe of ctx.lobes) {
    const J = lobe.pts.at(-1), S = [...lobe.pts].reverse();   // 从交叉点向瓣底
    let at = 0; for (let i = 1; i < points.length; i++) if (Math.hypot(points[i][0] - J[0], points[i][1] - J[1]) < Math.hypot(points[at][0] - J[0], points[at][1] - J[1])) at = i;
    if (Math.hypot(points[at][0] - J[0], points[at][1] - J[1]) > 25) continue;
    // 走向取前后各 10 个点的弦：逐像素的弦在细小的左右抖动处会翻到对面，偏出去的两臂就来回跳、长度翻倍
    const normals = S.map((p, i) => { const a = S[Math.max(0, i - 10)], b = S[Math.min(S.length - 1, i + 10)], t = unit(sub(b, a)); return [-t[1], t[0]]; });
    const incoming = at > 0 ? unit(sub(points[at], points[at - 1])) : [1, 0];
    // 下去的一臂在进笔来的那一侧（从尾巴过来，就顺着靠近尾巴的那侧下去），上来走另一侧
    const sign = dot(normals[0], [-incoming[0], -incoming[1]]) >= 0 ? 1 : -1;
    // 两臂只错开一点：资 第 2 笔的瓣宽 70，用户画的两臂相距 12（各离骨架中线 5–6），不是贴着瓣的两侧——顿笔的墨是压出来的，笔路只是下去又上来
    const offset = lobe.pts.map((_, i) => Math.min(8, Math.max(4, 0.17 * lobe.half[i])));
    const out = S.map((p, i) => add(p, normals[i], sign * offset[i]));
    const dirEnd = unit(sub(S.at(-1), S.at(-2))), turn = add(S.at(-1), dirEnd, offset.at(-1));
    const back = S.map((p, i) => add(p, normals[i], -sign * offset[i])).reverse();
    points = [...points.slice(0, at + 1), ...out, turn, ...back, ...points.slice(at + 1)];
    detourTotal += polylineLength([...out, turn, ...back]);
    notes.push(`提的起笔瓣：在 ${J.map(Math.round)} 处下去再上来（两臂各离瓣的中线 ${offset[Math.floor(offset.length / 2)].toFixed(1)}，下去靠${sign > 0 ? '后' : '前'}一侧）`);
  }
  let line = resampleN(points, Math.max(6, Math.round(polylineLength(points) / 3)));
  line = line.map((p, i) => {
    if (i === 0 || i === line.length - 1) return p;
    let x = 0, y = 0, c = 0;
    for (let j = Math.max(0, i - 1); j <= Math.min(line.length - 1, i + 1); j++) { x += line[j][0]; y += line[j][1]; c++; }
    return [x / c, y / c];
  });
  const centered0 = line.map(p => {
    if (inside(p)) return p;
    let bestP = null;
    for (let dx = -6; dx <= 6; dx++) for (let dy = -6; dy <= 6; dy++) { const q = [p[0] + dx, p[1] + dy]; if (inside(q) && (!bestP || D(q) > D(bestP))) bestP = q; }
    if (bestP) notes.push(`点 ${p.map(Math.round)} 出区，收点`);
    return bestP ?? p;
  });
  // 起收端的折返点：端点（端帽中点，或上面收进来的点）之后的第一个路径点若往回走（与后续走向夹角 > 90°），去掉——
  // 端帽边落在轮廓的细刺上时端帽中点会出区，收点后跑到第一个路径点的后面
  let centered = centered0;
  const doublesBack = (a, b, c) => dot(sub(b, a), sub(c, b)) < 0;
  while (centered.length > 2 && doublesBack(centered[0], centered[1], centered[2])) { notes.push(`起端折返点 ${centered[1].map(Math.round)} 去掉`); centered = [centered[0], ...centered.slice(2)]; }
  while (centered.length > 2 && doublesBack(centered.at(-1), centered.at(-2), centered.at(-3))) { notes.push(`收端折返点 ${centered.at(-2).map(Math.round)} 去掉`); centered = [...centered.slice(0, -2), centered.at(-1)]; }
  // 坐标取整（与产物里现有的中线一致）；取整后落到墨迹外的点保留原值
  // 取整后须仍在墨迹内：栅格的 inside 按像素中心判，出墨迹处的端点、悬针尖取整后可能落在轮廓外不到 1 单位（编 第 8 笔）——
  // 按与栅格化同一套偶奇规则再判一次，不在就沿中线往邻点收一点（最多 4 单位）。
  const exact = p => { let c = false; for (const ring of rings) for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; if ((a[1] <= p[1] && p[1] < b[1]) || (b[1] <= p[1] && p[1] < a[1])) { if (a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]) > p[0]) c = !c; } } return c; };
  const inInk = p => inside(p) && exact(p);
  const pullIn = (p, q) => { const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; for (let s = 0.5; s <= 4; s += 0.25) { const v = add(p, sub(q, p), s / len); if (inInk(v)) return v; } return p; };
  const out = simplify(centered, eps).map((p, i, arr) => {
    const r = [Math.round(p[0]), Math.round(p[1])];
    if (inInk(r)) return r;
    const v = pullIn(inInk(p) ? r : p, arr[i === 0 ? 1 : i - 1]);
    return inInk(v) ? v : p;
  });
  // 量出来的横离开了笔身中线（用户 2026-12-13 保存 蜒 第 9 笔横）：并进来的斜笔尾巴搭在横身上方鼓成一块，最长路径沿横身走，可块下那一段的截面中点被抬进块里，
  // 量出来的中线翘上去 37。纯横的笔身中线量得出、下缘平的那一段铺满区域（上扬的横、提一样翘起来的不算），中线上的点离笔身中线超过 0.8 倍笔身厚的，
  // 按笔身中线走、走到下缘平的那一段的两头。
  let final = out;
  const ext0 = box[2] - box[0];
  if (name === '横' && body && out.length >= 2 && ext0 >= box[3] - box[1] && body.reach >= 0.85 * ext0) {
    const stray = Math.max(...out.map(p => Math.abs(p[1] - body.reachLine[0][1])));
    if (stray > 0.8 * body.thick) {
      notes.push(`量出的中线离开笔身中线（横离中线最远 ${Math.round(stray)}、笔身厚 ${Math.round(body.thick)}）：按笔身中线走 ${body.reachLine.map(p => p.map(Math.round).join(',')).join('→')}`);
      final = body.reachLine.map(p => [Math.round(p[0]), Math.round(p[1])]).map((p, i) => inInk(p) ? p : pullIn(p, final[Math.min(i, final.length - 1)]));
    }
  }
  // 转折修整放在最终剖面和像素门禁之前。只改局部，不能越出轮廓或改变整笔走向。
  const adjusted = rings.length === 1 && medianTransition(final, ring0, name);
  if (adjusted) {
    const next = simplify(adjusted, 0.45).map((p, i, line) => {
      const near = line[i ? i - 1 : 1];
      return inInk(p) ? p : pullIn(p, near);
    });
    const valid = next.every((p, i) => {
      if (!inInk(p)) return false;
      if (!i) return true;
      const a = next[i - 1], n = Math.ceil(Math.hypot(...sub(p, a)) / 3);
      for (let k = 1; k < n; k++) if (!exact(add(a, sub(p, a), k / n))) return false;
      return true;
    });
    if (valid && Math.abs(polylineLength(next) - polylineLength(final)) < 40) final = next;
  }
  return {points: final.length >= 2 ? final : null, notes, caps, legs: ctx.legs ?? [], profile: buildProfile(ctx.legProfiles ?? [], caps, final), skeleton, grid, dist, detour: detourTotal};
}

// 剪短支（衬线毛刺）、去平行链、打断所有的环（钩尖的平端围成小环；宽笔身里细化剩下一张梯子网——脯 第 11 笔点的圆头——
// 节点全是交叉、没有端点，不打成树最长路径就在网里打转）：每个环去掉最短的那条边，直到没有环为止。
export function pruneGraph(graph, scale, notes) {
  for (;;) {
    const deg = new Map();
    for (const e of graph.edges) { deg.set(e.from, (deg.get(e.from) ?? 0) + 1); deg.set(e.to, (deg.get(e.to) ?? 0) + 1); }
    const at = graph.edges.findIndex(e => e.chain.length / scale <= SPUR_MAX && ((graph.nodes[e.from].kind === 'end' && deg.get(e.from) === 1) || (graph.nodes[e.to].kind === 'end' && deg.get(e.to) === 1)));
    if (at < 0) break;
    notes.push(`去掉 ${Math.round(graph.edges[at].chain.length / scale)}px 的短支`);
    graph.edges.splice(at, 1);
  }
  for (;;) {
    const seen = new Map();
    const dup = graph.edges.find(e => { const key = Math.min(e.from, e.to) + '-' + Math.max(e.from, e.to); if (seen.has(key)) { e.twin = seen.get(key); return true; } seen.set(key, e); return false; });
    if (dup) { const drop = dup.chain.length < dup.twin.chain.length ? dup : dup.twin; graph.edges.splice(graph.edges.indexOf(drop), 1); notes.push(`去掉平行链 ${Math.round(drop.chain.length / scale)}px`); continue; }
    const adj = new Map();
    for (const e of graph.edges) { (adj.get(e.from) ?? adj.set(e.from, []).get(e.from)).push({to: e.to, e}); (adj.get(e.to) ?? adj.set(e.to, []).get(e.to)).push({to: e.from, e}); }
    const state = new Map(), stack = [];
    let broken = false;
    const dfs = (u, via) => {
      state.set(u, 1); stack.push(u);
      for (const {to, e} of adj.get(u) ?? []) {
        if (e === via) continue;
        if (state.get(to) === 1) {
          const ring = [];
          for (let i = stack.indexOf(to); i < stack.length; i++) { const a = stack[i], b = stack[i + 1] ?? to; const ed = graph.edges.find(x => (x.from === a && x.to === b) || (x.from === b && x.to === a)); if (ed) ring.push(ed); }
          const total = ring.reduce((s, x) => s + x.chain.length, 0) / scale;
          { const drop = ring.reduce((m, x) => x.chain.length < m.chain.length ? x : m); graph.edges.splice(graph.edges.indexOf(drop), 1); notes.push(`打断 ${Math.round(total)}px 的环`); broken = true; }
          return;
        }
        if (!state.has(to)) dfs(to, e);
        if (broken) return;
      }
      stack.pop(); state.set(u, 2);
    };
    for (let n = 0; n < graph.nodes.length; n++) { if (!state.has(n)) { dfs(n, null); if (broken) break; } }
    if (!broken) break;
  }
}

// 直线腿的方向按测站中点定（中点 = 外缘命中点向内半个截面宽）：对有效测站的中点做主成分分析，离横／竖轴不到 1.5° 才贴正——
// 横折钩的竖段常斜 2°（手画「与外沿平行」，编 9、练 4），不能像原先 8° 以内都贴正；楔形的提、撇两边不平行，中点线的走向才是中线。
// 中点的残差 ≤ 3 才用；中线过中点的质心。
const snapTight = (d, ref) => {
  if (Math.abs(d[1]) <= Math.sin(rad(AXIS_SNAP_TIGHT))) d = [Math.sign(d[0]) || 1, 0];
  else if (Math.abs(d[0]) <= Math.sin(rad(AXIS_SNAP_TIGHT))) d = [0, Math.sign(d[1]) || 1];
  return dot(d, ref) < 0 ? [-d[0], -d[1]] : d;
};
function refineLineByMidpoints(leg, valid, notes) {
  const L = leg.line;
  const midOf = s => add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2);
  const M = valid.map(midOf);
  const mid = M.slice(Math.floor(M.length * 0.1), Math.ceil(M.length * 0.9));
  const mu = mid.reduce((acc, p) => add(acc, p, 1 / mid.length), [0, 0]);
  let xx = 0, xy = 0, yy = 0;
  for (const p of mid) { const d = sub(p, mu); xx += d[0] * d[0]; xy += d[0] * d[1]; yy += d[1] * d[1]; }
  const phi = 0.5 * Math.atan2(2 * xy, xx - yy);
  let d = [Math.cos(phi), Math.sin(phi)];
  const n = [-d[1], d[0]];
  const res = M.map(p => Math.abs(dot(sub(p, mu), n))).sort((x, y) => x - y);
  if (res[Math.floor(res.length * 0.9)] > STRAIGHT_RESIDUAL) {
    // 中点不共线（续段与主体差一个角度、并笔块边的干扰）：位置沿用按外缘定的，方向也不能留贴正的，回到骨架走向（只做 1.5° 的贴正）
    if (L.d0) leg.line.d = snapTight(L.d0, L.d);
    return;
  }
  d = snapTight(d, L.d);
  // 位置不取最小二乘线的质心，而是过「两端中点连线」的中点（直笔两点一线：纽 第 5 笔竖带微弓，用户画的是两端相连的弦；
  // 弓形带的最小二乘线与弦平行、偏向弓顶 2a/3，两端会差出 5）：两端各 12% 的测站中点取均值当端点。
  const q = Math.max(2, Math.floor(M.length * 0.12)), mean = pts => pts.reduce((acc, p) => add(acc, p, 1 / pts.length), [0, 0]);
  const A = mean(M.slice(0, q)), B = mean(M.slice(-q)), chordMid = add(A, sub(B, A), 0.5), shift = dot(sub(chordMid, mu), [-d[1], d[0]]);
  leg.line = {...L, mu: add(mu, [-d[1], d[0]], shift), d, n: [-d[1], d[0]]};
  notes.push(`腿方向按测站中点 ${deg(Math.atan2(d[1], d[0])).toFixed(1)}°，位置过两端中点连线${Math.abs(shift) >= 1 ? `（较质心侧移 ${shift.toFixed(1)}）` : ''}`);
}

// 捺脚不算墨迹（纵 第 7 笔，用户 2026-12-09 在画板保存）：捺的收笔处宽度鼓成脚，骨架在脚里拐弯——或拐进脚尖那条窄瓣（纵、从：宽度 97→62→49→…→11
// 一路变窄，被当成笔尖跟到脚尖），或横着走到脚的右端（人、八）——两种都不是中线该去的地方。脚之前的中线沿自身的走势延长到出墨迹处为止：
// 过末三个测站中点（间隔 6 站）的圆，沿圆走（圆不可用就沿末段切线），出墨迹处往回 FOOT_INSET。
// 判脚：末腿是曲线腿、笔名带「捺」、单段测站，最宽的有效测站在腿的后 45% 里，且之后宽度塌到最宽的 FOOT_COLLAPSE 以下。
function trimFootAlongCurve(leg, inside, notes) {
  // 只看末尾连着的一段测站（被并笔块隔开的，前面的段不算）
  const cw = leg.centerW ?? leg.validW ?? [];
  let e = cw.length; while (e > 0 && cw[e - 1] == null) e--;
  let b0 = e; while (b0 > 0 && cw[b0 - 1] != null) b0--;
  const c = leg.center.slice(b0, e), w = cw.slice(b0, e);
  if (c.length < 16) return false;
  let kmax = Math.floor(c.length * 0.55);
  for (let k = kmax + 1; k < c.length; k++) if (w[k] > w[kmax]) kmax = k;
  if (!(w.at(-1) < FOOT_COLLAPSE * w[kmax]) || kmax < 16) return false;
  // 取点停在峰前两站：峰前那一站的中点已被骨架在脚口的拐弯带偏；三点各隔 7 站（约 42 单位）——隔得再近圆半径小、出点偏右上（纵 7 偏 6），
  // 隔得远则把更早的弯也带进来
  const A = c[kmax - 16], B = c[kmax - 9], P = c[kmax - 2];
  const u = unit(sub(P, B));
  let stepAt = null;
  const d = 2 * (A[0] * (B[1] - P[1]) + B[0] * (P[1] - A[1]) + P[0] * (A[1] - B[1]));
  if (Math.abs(d) > 1e-6) {
    const cx = ((A[0] ** 2 + A[1] ** 2) * (B[1] - P[1]) + (B[0] ** 2 + B[1] ** 2) * (P[1] - A[1]) + (P[0] ** 2 + P[1] ** 2) * (A[1] - B[1])) / d;
    const cy = ((A[0] ** 2 + A[1] ** 2) * (P[0] - B[0]) + (B[0] ** 2 + B[1] ** 2) * (A[0] - P[0]) + (P[0] ** 2 + P[1] ** 2) * (B[0] - A[0])) / d;
    const r = Math.hypot(A[0] - cx, A[1] - cy);
    if (r < 5000) {
      const ang0 = Math.atan2(P[1] - cy, P[0] - cx), radial = [P[0] - cx, P[1] - cy];
      const sgn = (u[0] * radial[1] - u[1] * radial[0]) > 0 ? -1 : 1;
      stepAt = n => [cx + r * Math.cos(ang0 + sgn * n * 0.5 / r), cy + r * Math.sin(ang0 + sgn * n * 0.5 / r)];
    }
  }
  if (!stepAt) stepAt = n => add(P, u, n * 0.5);
  const trail = [];
  for (let n = 1; n <= 600; n++) { const q = stepAt(n); if (!inside(q)) break; trail.push(q); }
  if (trail.length < 4) return false;
  const kept = trail.slice(0, trail.length - Math.round(FOOT_INSET / 0.5));
  const arc = kept.filter((_, i) => (i + 1) % Math.round(STATION_STEP / 0.5) === 0);
  arc.push(kept.at(-1));
  leg.center = [...leg.center.slice(0, b0), ...c.slice(0, kmax - 1), ...arc];
  leg.footTrimmed = {from: P.map(Math.round), to: kept.at(-1).map(v => Math.round(v * 10) / 10), drop: c.length - kmax + 1};
  notes.push(`捺脚不算墨迹：最宽测站 ${Math.round(w[kmax])} 之后宽度塌到 ${Math.round(w.at(-1))}，中线自 ${P.map(Math.round)} 沿走势延长到出墨迹处 ${kept.at(-1).map(v => Math.round(v * 10) / 10)}，去掉脚里 ${c.length - kmax + 1} 个中心点`);
  return true;
}

// 切腿、逐腿量中线、腿间连接。返回 {start, end}（两端是否延长线出墨迹处，端帽阶段用）与量好的中线。
function measureLegs(ctx, mainPath) {
  const {rings, grid, scale, inside, D, name, notes, ring0} = ctx;
  const rayHit = (p, d) => {
    let best = null;
    for (let i = 0; i < ring0.length; i++) {
      const A = ring0[i], B = ring0[(i + 1) % ring0.length], e = sub(B, A), den = cross(d, e);
      if (Math.abs(den) < 1e-9) continue;
      const ac = sub(A, p), t = cross(ac, d) / den, s = cross(ac, e) / den;
      if (t < 0 || t > 1 || s < 0.75) continue;
      if (!best || s < best.s) { const en = unit([-e[1], e[0]]); best = {s, p: add(p, d, s), grazing: Math.abs(dot(d, en)), normal: dot(en, d) > 0 ? [-en[0], -en[1]] : en}; }
    }
    return best;
  };
  const lineExit = (mu, d, sign) => {
    let hi = 0;
    while (hi < 2000 && inside(add(mu, d, sign * (hi + 2)))) hi += 2;
    if (hi >= 2000) return add(mu, d, 0);
    let lo = hi;
    for (let k = 0; k < 4; k++) { const mid = (lo + hi) / 2; if (inside(add(mu, d, sign * mid))) lo = mid; else hi = mid; }
    return add(mu, d, sign * Math.max(0, lo - 0.5));
  };
  ctx.rayHit = rayHit;
  ctx.lineExit = lineExit;

  // 主路径按 2px 步长重采样；拐角 = 转角（前后各 40px 的弦夹角）的局部极大，按转角从大到小贪心选取，彼此至少隔 40px
  const dense = resampleN(mainPath, Math.max(8, Math.round(polylineLength(mainPath) / 2)));
  const dir = (a, b) => unit(sub(b, a)), step = polylineLength(dense) / (dense.length - 1), h = Math.max(2, Math.round(TURN_WINDOW / step));
  const turn = new Array(dense.length).fill(0);
  for (let i = h; i + h < dense.length; i++) turn[i] = Math.acos(Math.max(-1, Math.min(1, dot(dir(dense[i - h], dense[i]), dir(dense[i], dense[i + h])))));
  const corners = [];
  for (const i of turn.map((t, i) => [t, i]).filter(([t], i) => t >= rad(TURN_MIN) && i >= h && i + h < dense.length).sort((a, b) => b[0] - a[0]).map(([, i]) => i)) {
    if (corners.every(c => Math.abs(c - i) >= h)) corners.push(i);
  }
  corners.sort((a, b) => a - b);
  const bounds = [0, ...corners, dense.length - 1], legs = [];
  for (let j = 0; j + 1 < bounds.length; j++) legs.push({from: bounds[j], to: bounds[j + 1], points: dense.slice(bounds[j], bounds[j + 1] + 1), len: polylineLength(dense.slice(bounds[j], bounds[j + 1] + 1))});
  notes.push(`拐角 ${corners.map(i => dense[i].map(Math.round).join(',')).join(' ')}；腿长 ${legs.map(l => Math.round(l.len)).join('/')}`);

  // 短腿并入邻腿：中间的短腿直接并；首尾的短腿与邻腿末端的走向比，拐出去 ≥ 35° 且比邻腿细得多（半宽不到 60%）才是衬线一类的毛刺
  const chordDir = pts2 => unit(sub(pts2.at(-1), pts2[0]));
  for (let j = 0; j < legs.length;) {
    if (legs[j].len < LEG_MIN && legs.length > 1) {
      const nb = legs[j - 1]?.len >= 60 ? [legs[j - 1], 'end'] : legs[j + 1]?.len >= 60 ? [legs[j + 1], 'start'] : null;
      if (nb) {
        const terminal = j === 0 || j === legs.length - 1;
        const own = chordDir(legs[j].points), nbPts = nb[1] === 'end' ? nb[0].points.slice(-20) : nb[0].points.slice(0, 20), nbDir = nb[1] === 'end' ? chordDir(nbPts) : [-chordDir(nbPts)[0], -chordDir(nbPts)[1]];
        const wShort = median(legs[j].points.map(p => D(p))), wNb = median(nb[0].points.map(p => D(p)));
        // 横（竖）起头的折笔，首腿就是横（竖）：它比折角块细得多，不能按毛刺去掉（腕 第 9 笔横撇的横只有 99 长、半宽 15，邻腿折角块 40）
        const namedHead = j === 0 && legs[j].len >= 50 && (/横/.test(name ?? '') && Math.abs(own[1]) <= 0.35 * Math.abs(own[0]) || /^竖/.test(name ?? '') && Math.abs(own[0]) <= 0.35 * Math.abs(own[1]));
        // 整笔一条直线的笔名（横、竖）只有两条腿时，短的那条不管多粗都是毛刺（提不行：入笔尾巴与主体只差 40°，是笔的一部分）：横右端的收笔鳞有六十高，爬进鳞的骨架枝比笔身只细一点（滥 第 13 笔横：13 对 15，
        // 按宽度不算毛刺），中线就拐进鳞里；用户画的是沿横走到收笔的尖。去掉它，笔身沿直线延长到出墨迹处
        const wholeStraight = /^(横|竖)$/.test(name ?? '') && legs.length === 2 && nb[0].len >= LEG_MIN;
        // 折笔末腿短，但走向正是笔名后一个成分说的（横撇的撇朝左下）：不是毛刺，再短也是一腿（亸 第 6 笔的撇 89 长，细处不到横的六成）
        const namedTail = terminal && j === legs.length - 1 && legs.length >= 2 && !!foldTailOf(name)?.(own);
        const spur = !namedHead && !namedTail && !(/钩$/.test(name ?? '') && j === legs.length - 1) && dot(own, nbDir) < Math.cos(rad(35)) && (wholeStraight || wShort < 0.6 * wNb);
        if (!terminal || spur) { if (terminal && spur) { nb[0].extend = nb[0].extend ?? {}; nb[0].extend[nb[1]] = true; } legs.splice(j, 1); continue; }
      }
    }
    j++;
  }
  if (!legs.length) return null;

  // 钩腿里带着笔身（穆 第 11 笔竖钩、尜 1、雀 1，横折钩 廖 4、瘳 6）：竖与钩之间转角缓，没切出拐角，整条腿不到 250 就都按钩腿处理，
  // 下面「钩腿只取到最低点」把前面的笔身截掉，中线只剩钩、过不了长度门禁（用户 2026-12-12 保存 穆 第 11 笔：从竖顶到脚的一条竖）。
  // 只管前面没有笔身腿的情形（只有这一条腿，或前一条是并进来的短腿）——横钩、竖钩、竖弯钩的钩腿前面本来就是笔身，不碰。
  // 找钩的起点：笔身方向取「起端到弧长一半」（不取首尾弦：钩尖偏在一边，弦会被钩带歪），从末端往回走，局部走向（前后各 12 单位的弦）
  // 最后一次与笔身方向相差不到 35° 的地方之后都是钩（穆 11 的钩是平的、几乎不下翘，按投影的最远点找不到它）；这之前是笔身——
  // 够长（≥ 60）就切成两条腿：竖（横）起头的笔名让笔身按直线量、起端延长到出墨迹处，钩腿只剩钩。
  // 名字里有折、笔身却是横（簿 12、赙 7、踽 13 的横折钩只剩一段横和折的开头）：折与钩不在这个笔的轮廓里，是切分的问题，
  // 不替它编一条只有横的中线，照旧过不了门禁。钩的路径不足 15 时记下「没有钩」（穆 11、尜 1、雀 1：钩只是左下角一个尖，骨架里没有钩）：
  // 端帽阶段找不到钩尖的话，钩腿的点去掉，笔身沿直线走到收端的出墨迹处（用户画的 穆 11 就是一条竖到脚）；找得到（廖 4 的钩尖平边离得近）照旧接上钩尖。
  const k0 = leg => Math.max(1, Math.round(12 * (leg.points.length - 1) / Math.max(1, leg.len)));
  const lastLeg = legs.at(-1);
  if (/钩$/.test(name ?? '') && lastLeg.len <= 250 && (legs.length === 1 || legs.at(-2).len < LEG_MIN) && lastLeg.points.length >= 12) {
    const P = lastLeg.points, u = unit(sub(resampleN(P, 9)[4], P[0])), k = k0(lastLeg);
    const dirAt = i => unit(sub(P[Math.min(P.length - 1, i + k)], P[Math.max(0, i - k)]));
    let stemEnd = -1;
    for (let i = P.length - 1 - k; i >= k; i--) if (Math.acos(Math.max(-1, Math.min(1, dot(dirAt(i), u)))) < rad(35)) { stemEnd = i; break; }
    const stemLen = stemEnd > 0 ? polylineLength(P.slice(0, stemEnd + 1)) : 0, hookLen = stemEnd > 0 ? polylineLength(P.slice(stemEnd)) : 0;
    const foldedHorizontally = /折/.test(name ?? '') && Math.abs(u[1]) <= 0.35 * Math.abs(u[0]);
    if (stemEnd > 0 && stemLen >= 60 && hookLen >= 6 && !foldedHorizontally) {
      const tiny = hookLen < 15;
      legs[legs.length - 1] = {...lastLeg, from: lastLeg.from + stemEnd, points: P.slice(stemEnd), len: hookLen, extend: lastLeg.extend ?? {}, tinyHook: tiny};
      legs.splice(legs.length - 1, 0, {...lastLeg, to: lastLeg.from + stemEnd, points: P.slice(0, stemEnd + 1), len: stemLen, extend: {}});
      notes.push(`钩腿里带着笔身：在 ${P[stemEnd].map(Math.round)} 切开，笔身 ${Math.round(stemLen)}、钩 ${Math.round(hookLen)}`);
    }
  }

  // 腿的类型：横／竖／提／平撇／竖撇整笔一条直线腿；以横／竖／提起笔的，起笔腿按直线量；名字以钩结尾的最后一条短腿（≤250px）是钩腿
  const pureStraight = /^(横|竖|提|平撇|竖撇)$/.test(name ?? '') && !/撇/.test(name ?? '');
  const forced = new Set(legs.length === 1 ? (pureStraight ? [0] : []) : /^(横|竖|提)/.test(name ?? '') ? [0] : []);
  const hookLeg = /钩$/.test(name ?? '') && legs.at(-1).len <= 250 ? legs.length - 1 : -1;
  // 直线拟合：中段 60% 做主轴，残差看整条腿的 90 分位（两端衬线的鼓包不影响，钩子那种大弯会）
  const fitLine = points => {
    const mid = points.slice(Math.floor(points.length * 0.2), Math.ceil(points.length * 0.8));
    const mu = mid.reduce((a, p) => add(a, p, 1 / mid.length), [0, 0]);
    let xx = 0, xy = 0, yy = 0;
    for (const p of mid) { const d = sub(p, mu); xx += d[0] * d[0]; xy += d[0] * d[1]; yy += d[1] * d[1]; }
    const phi = 0.5 * Math.atan2(2 * xy, xx - yy), d = [Math.cos(phi), Math.sin(phi)], n = [-d[1], d[0]];
    const res = points.map(p => Math.abs(dot(sub(p, mu), n))).sort((a, b) => a - b);
    return {mu, d, n, residual: res[Math.floor(res.length * 0.9)]};
  };
  // 外缘侧：横类→下，竖类→左，斜向下（撇、捺）的按较接近的轴——撇→左，捺→下；提→下
  const stride = Math.max(2, Math.round(STATION_STEP / step));
  let straightEndsLeg = false;   // 末腿的中线已顺势延长到出墨迹处（捺脚），端帽阶段不再处理收端
  // 每条腿沿路径的弦方向（直线腿的走向要与它同向）
  legs.forEach((leg, li) => { leg.chord = unit(sub(leg.points.at(-1), leg.points[0])); });
  legs.forEach((leg, li) => {
    leg.hook = li === hookLeg;
    // 横（竖、提）起头的折笔首腿短（横撇、横钩的横可不到 100）也按直线量
    const chord0 = unit(sub(leg.points.at(-1), leg.points[0]));
    const headDirOk = li === 0 && legs.length > 1 && leg.len >= 60 && (/横/.test(name ?? '') && Math.abs(chord0[1]) <= 0.35 * Math.abs(chord0[0]) || /^竖/.test(name ?? '') && Math.abs(chord0[0]) <= 0.35 * Math.abs(chord0[1]) || /^提/.test(name ?? '') && chord0[0] > 0 && chord0[1] > -0.2 * chord0[0]);
    const f = leg.len >= 120 || headDirOk ? fitLine(leg.points) : null;
    const inner = turn.slice(leg.from + h, Math.max(leg.from + h + 1, leg.to - h));
    const sorted = inner.slice().sort((a, b) => a - b);
    leg.turnMax = sorted.length ? deg(sorted[Math.floor(sorted.length * 0.8)]) : 0;
    const skelLine = li === hookLeg ? null : f && f.residual <= (forced.has(li) ? STRAIGHT_FORCED : STRAIGHT_RESIDUAL) && leg.turnMax <= STRAIGHT_TURN_MAX ? f : null;
    leg.line = skelLine;
    // 笔名先定走势：横、竖起头的第一条腿是直线，直不直不由骨架的转角说了算——骨架会爬进收笔的鳞、别的笔伸进来的三角，转角一超就判成曲线，
    // 中线随骨架鼓（缎 第 6、7 笔横）。先按弦的方向（离轴不到 8° 贴正）给一条暂定直线好量测站，量完按笔身站的中点重定（见下）。
    // 竖折的末腿就是折下来的那一横：也按直线量（匜 5、匣 7：右端的脚把末段的截面中点抬高 27，腿被当成曲线、中线翘进脚里；用户画的是一路平走到右尖）
    const tailDirOk = li === legs.length - 1 && legs.length === 2 && name === '竖折' && leg.len >= LEG_MIN && Math.abs(chord0[1]) <= 0.35 * Math.abs(chord0[0]);
    const byName = li !== hookLeg && /^(横|竖)/.test(name ?? '') && leg.len >= (forced.has(li) ? LEG_MIN : 60) && (forced.has(li) || headDirOk || tailDirOk);
    if (byName && !leg.line) {
      const c = leg.chord, d = Math.abs(c[1]) <= Math.sin(rad(AXIS_SNAP)) ? [Math.sign(c[0]) || 1, 0] : Math.abs(c[0]) <= Math.sin(rad(AXIS_SNAP)) ? [0, Math.sign(c[1]) || 1] : c;
      const mid = leg.points.slice(Math.floor(leg.points.length * 0.2), Math.ceil(leg.points.length * 0.8));
      leg.line = {mu: mid.reduce((a, p) => add(a, p, 1 / mid.length), [0, 0]), d, n: [-d[1], d[0]], residual: 0, byName: true};
    }
    const orientLine = () => {
      if (!leg.line) return;
      leg.line.d0 = [...leg.line.d];   // 贴正前的走向：末端弯不弯、最终方向都按它量，不能按贴正后的
      if (Math.abs(leg.line.d[1]) <= Math.sin(rad(AXIS_SNAP))) leg.line.d = [Math.sign(leg.line.d[0]) || 1, 0];
      else if (Math.abs(leg.line.d[0]) <= Math.sin(rad(AXIS_SNAP))) leg.line.d = [0, Math.sign(leg.line.d[1]) || 1];
    };
    orientLine();
    // 钩腿的截面方向：整条腿的走向，离横／竖轴不到 20° 就贴正（截面就是竖直／水平的）
    const hookDir0 = unit(sub(leg.points.at(-1), leg.points[0]));
    const hookDir = Math.abs(hookDir0[1]) <= Math.sin(rad(20)) ? [Math.sign(hookDir0[0]) || 1, 0] : Math.abs(hookDir0[0]) <= Math.sin(rad(20)) ? [0, Math.sign(hookDir0[1]) || 1] : hookDir0;
    const idx = [];
    for (let i = leg.from + Math.floor(stride / 2); i < leg.to; i += stride) idx.push(i);
    if (!idx.length) idx.push(Math.round((leg.from + leg.to) / 2));
    const travel = dot(sub(dense[leg.to], dense[leg.from]), leg.line?.d ?? [1, 0]);
    const stations = idx.map(i => {
      // 钩腿：截面方向取整条腿的走向（常量）——钩是横向的，截面就是竖直的，厚角块也按竖直截面取中
      const d = leg.line ? (travel >= 0 ? leg.line.d : [-leg.line.d[0], -leg.line.d[1]]) : li === hookLeg ? hookDir : dir(dense[Math.max(leg.from, i - h)], dense[Math.min(leg.to, i + h)]);
      let n = [-d[1], d[0]];
      if (dot(n, outerSide(d)) < 0) n = [-n[0], -n[1]];
      const fo = rayHit(dense[i], n), fi = rayHit(dense[i], [-n[0], -n[1]]);
      const w = fo && fi ? fo.s + fi.s : null;
      // 被击的边要平行于腿（夹角 ≤ 60°），圆角开始处就停
      return {i, p: dense[i], d, n, fo, fi, w, ok: !!(fo && fi) && w <= MAX_WIDTH && fo.grazing >= Math.cos(rad(GRAZE_MIN)) && fi.grazing >= Math.cos(rad(GRAZE_MIN))};
    });
    // 加宽（块）：腿的中段里宽度超过本腿笔身宽的 1.25 倍 + 4、且沿路径两头都回到笔身宽（宽度的 0.6–1.25 倍 + 4 之间）的一段站。笔身宽取
    // 有效测站宽度的 20 分位。实例是横收笔的鳞（衬线）：上缘从末端前约四个笔宽处升起、峰在末端前约两个半笔宽（缎 第 6 笔横：30→80）、
    // 再沿斜的右侧面在末端前不到一个笔宽处回到笔身宽——腿的中点落在鳞里，从那里往两头走只会越走越窄、停不下来，鳞里的中点
    // （外缘 + 局部半宽）跟着鳞的上缘鼓出 20，整条横被当成曲线。衬线不算墨迹，中线应当是穿过它的直线。竖落在横上的接合块同理。
    // 块里的站不当笔身：直线腿按非块的站定线、穿过块；曲线腿的块里不取中点。朝着一端一路变宽的（捺脚、提的起笔头、撇折的折脚）不是块：
    // 那是笔画自己的加粗，由端帽、捺脚、起笔、撇折接头的规则处理——它们后面跟着的是收尖的尖（宽度不到笔身的 0.6 倍），不是笔身；
    // 与邻腿相接的一头一个笔宽之内也不算块。
    const widthsOk = stations.filter(s => s.ok).map(s => s.w).sort((a, b) => a - b);
    const wBand = widthsOk.length >= 4 ? widthsOk[Math.floor(widthsOk.length * 0.2)] : null;
    const wide = stations.map(s => !!(wBand && s.ok && s.w > wBand * WIDTH_JUMP + 4));
    const inBand = stations.map(s => !!(wBand && s.ok && s.w >= 0.6 * wBand && s.w <= wBand * WIDTH_JUMP + 4));
    const nearJunction = k => (li > 0 ? (k - leg.from) * step : Infinity) <= (wBand ?? 0) || (li < legs.length - 1 ? (leg.to - k) * step : Infinity) <= (wBand ?? 0);
    // 块两头的笔身：前侧是笔身宽的站、其中贴着笔身宽（≤ 1.1 倍 + 2）的至少两站（块与笔身之间的肩部 33／40 不算），后侧是笔身宽的站（至少两站）。
    // 升起与回落都要快：从块的开头到最宽处、从最宽处到块的末尾都不超过 1.2 个笔宽的路程（缎 6：30 涨到 80 再回到 47，各 10 单位）；
    // 撇折的撇（紧 6）从起笔头的 49 涨到 76 再用 80 单位慢慢收窄到折脚，捺从中段一路慢慢加粗到脚，都不是块。
    const count = (from, dir, pred) => { let n = 0; for (let k = from; k >= 0 && k < stations.length && pred(k); k += dir) n++; return n; };
    const runOk = wide.map(() => false);
    for (let k = 0; k < stations.length;) {
      if (!wide[k]) { k++; continue; }
      let j = k, peak = k; while (j < stations.length && wide[j]) { if (stations[j].w > stations[peak].w) peak = j; j++; }
      // 前侧：往回走过块与笔身之间的肩部（宽度在笔身宽与块门槛之间），只数贴着笔身宽的站
      let before = 0; for (let t = k - 1; t >= 0 && inBand[t]; t--) if (stations[t].w <= wBand * 1.1 + 2) before++;
      const after = count(j, 1, t => inBand[t]);
      const rise = (peak - k) * step <= 1.2 * (wBand ?? 0), endW = stations[j - 1].w, peakW = stations[peak].w;
      // 鳞收到末端：横的右端与邻笔的下端（撇的短桩）并在一起，鳞的斜面到末端也没回到笔身宽（缎 第 7 笔横：30→81→42）——升得快、峰后回落、
      // 末端仍是笔身宽。朝末端一路变粗的捺脚涨得慢、峰在末端，提到尖的收笔末梢塌到笔身宽以下，垂露竖的鼓在末站才最宽，都不是这个形状。
      const terminalSerif = j === stations.length && before >= 2 && rise && endW >= 0.9 * wBand && peakW - endW >= 0.2 * (peakW - wBand);
      if (rise && (j - 1 - peak) * step <= 1.2 * (wBand ?? 0) && before >= 2 && after >= 2 || terminalSerif) for (let t = k; t < j; t++) runOk[t] = true;
      k = j;
    }
    // 只在横、竖和折笔的直段上找块：点、捺、提、撇本身就是一头粗一头细的水滴，宽度沿程单调变，块的两头找不到平的笔身（纳 第 7 笔点的头被当成过块）
    const blockEligible = li !== hookLeg && !/点|捺|提|撇/.test(name ?? '');
    for (const [k, s] of stations.entries()) s.block = blockEligible && wide[k] && runOk[k] && !nearJunction(k);
    const midIdx = Math.floor(stations.length / 2);
    // 从腿中段向两端走；中点那站无效（射线擦边）或在并笔块里时改从离中点最近的笔身站出发，否则整条腿一个测站都量不到（编 第 9 笔的钩腿曾因此有效测站 0/17）
    let seed = midIdx;
    if (!stations[seed].ok || stations[seed].block) { for (let d = 1; d < stations.length && seed === midIdx; d++) { if (stations[midIdx - d]?.ok && !stations[midIdx - d].block) seed = midIdx - d; else if (stations[midIdx + d]?.ok && !stations[midIdx + d].block) seed = midIdx + d; } }
    let lo = seed, hi = seed;
    if (stations[seed].ok) {
      // 从腿中段向两端走：宽度突变就是并笔区，停；个别无效站（圆弧处射线擦边）跳过，最多连跳 3 个
      const step0 = k => { const c = stations[k]; for (let n = 1; n <= 3; n++) { const q = stations[k - n]; if (!q) return null; if (!q.ok) continue; if (q.block) return null; const grows = li !== hookLeg && q.w > c.w * WIDTH_JUMP + 4; return grows ? null : k - n; } return null; };
      while (lo > 0) { const n = step0(lo); if (n === null) break; lo = n; }
      const step1 = k => { const c = stations[k]; for (let n = 1; n <= 3; n++) { const q = stations[k + n]; if (!q) return null; if (!q.ok) continue; if (q.block) return null; return q.w > c.w * WIDTH_JUMP + 4 ? null : k + n; } return null; };
      while (hi < stations.length - 1) { const n = step1(hi); if (n === null) break; hi = n; }
    }
    // 中段之外：被并笔块隔开的续段。测站从腿中段往外走，一碰宽度突变（并笔块、衬线）就停；块另一边若还是同一笔（宽度相当的测站），
    // 原先再也量不到——汁 第 3 笔提的尾巴与主体只差 40°（不到拐角门槛）没被切成两条腿，尾巴就丢了。这里接着往外找：
    // 跳过块里的站并记下块的最大宽度，块之后宽度明显回落（≤ 块最大宽 ×0.8 − 4）且有效的站就是续段（衬线、并笔块是末端鼓出，之后不会再回落）；
    // 跳过太长（> BLOCK_MAX）视为不是同一笔。
    const middle = [];
    for (let k = lo; k <= hi; k++) if (stations[k].ok && !stations[k].block) middle.push(k);
    const runs = middle.length ? [middle] : [];
    if (middle.length) {
      // 只朝腿的自由端找（第一腿朝起笔、末腿朝收笔）：中间腿的两端都是与邻腿的交接块，越过去就续进邻腿了（练 的撇折折腿续进撇的范围）
      for (const dirSign of [-1, 1]) {
        if (dirSign < 0 ? leg !== legs[0] : leg !== legs.at(-1)) continue;
        let k = dirSign < 0 ? lo - 1 : hi + 1, run = null, skipped = 0, blockMax = 0;
        const fine = k => stations[k].ok && !stations[k].block && (blockMax ? stations[k].w <= blockMax * 0.8 - 4 : true);
        while (k >= 0 && k < stations.length) {
          if (fine(k)) { (run ??= []).push(k); skipped = 0; }
          else { if (run) { if (run.length >= 2) runs.push(dirSign < 0 ? run.reverse() : run); run = null; } if (stations[k].w != null) blockMax = Math.max(blockMax, stations[k].w); if (++skipped * STATION_STEP > BLOCK_MAX) break; }
          k += dirSign;
        }
        // 向起端方向（下标递减）收集的段要翻回沿路径的顺序
        if (run && run.length >= 2) runs.push(dirSign < 0 ? run.reverse() : run);
      }
    }
    runs.sort((a, b) => a[0] - b[0]);
    const accepted = runs.flat(), valid = accepted.map(k => stations[k]);
    leg.validW = valid.map(s => s.w);
    const midOf = s => add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2);
    leg.center = [];
    leg.firstIdx = valid.length ? valid[0].i : leg.from; leg.lastIdx = valid.length ? valid.at(-1).i : leg.to;
    leg.runs = runs.length;
    // 见证用：全部有效（射线两侧都命中且不擦边）的测站，带两侧边点与法向；续段之外的站（模块当作并笔块停下的地方）也带着，鼓包可能就在那里
    const acceptedSet = new Set(accepted);
    leg.profileStations = stations.map((s, k) => s.ok ? {i: s.i, p: s.p, n: s.n, outer: s.fo.p, inner: s.fi.p, run: acceptedSet.has(k)} : null).filter(Boolean);
    leg.allStations = stations.map(s => ({i: s.i, w: s.w == null ? null : Math.round(s.w * 10) / 10, ok: s.ok, grazing: s.fo && s.fi ? [Math.round(s.fo.grazing * 100) / 100, Math.round(s.fi.grazing * 100) / 100] : null}));
    const body = valid.filter(s => !s.block);
    // 笔名先定的直线在这里重定：按笔身站（贴着笔身宽的站）的中点拟合——鳞、并笔块、别的笔伸进来的三角都因为变宽而不进拟合；
    // 这样的站不足 6 个或残差太大（真不是直线）才退回按骨架的判定
    // 笔身宽（定线用）：有效测站里出现最多的截面宽（1 单位一档）。腿的起收两头常被斜切边截短、或挂着块，分位数与中位数都会被带偏——
    // 腐 第 5 笔竖：起笔的一头是撇的下缘斜切过来的，头五站的截面只有 34–55（笔身 62），再加上骨架爬进撇尾时量的窄站，20 分位只有 50；
    // 笔身各站的宽度相同，是众数。笔身站 = 宽度在笔身宽 0.9 倍到 1.1 倍 + 2 之间的站：宽的是块，窄的是被斜切边截短的（中点朝长边一侧偏出 4–14）
    const widthBins = new Map();
    for (const s of valid) { const b = Math.round(s.w); widthBins.set(b, (widthBins.get(b) ?? 0) + 1); }
    const modeWidth = [...widthBins].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
    const fullWidth = s => modeWidth != null && s.w >= BODY_WIDTH_MIN * modeWidth && s.w <= modeWidth * 1.1 + 2;
    const twoSided = body.filter(fullWidth), oneSided = body.filter(s => wBand && s.w <= wBand * 1.1 + 2);
    // 笔身站还要占有效站的大半、铺在腿的大半段上才拿来定方向：渐粗的腿（提）、两头尖中间宽的楔形横（裒 7）众数只落在粗的一段，
    // 卡出来是局部的几站，按它们量走向不稳，不如按全腿
    const spread = list => list.length >= 2 ? list.at(-1).i - list[0].i : 0;
    const bodyStations = twoSided.length >= 6 && twoSided.length >= 0.5 * body.length && spread(twoSided) >= 0.6 * Math.max(1, spread(body)) ? twoSided : null;
    // 这样的站不足 6 个退回只卡宽的（原口径），残差太大（真不是直线）才退回按骨架的判定
    if (leg.line?.byName) {
      const bandFit = bodyStations ?? oneSided;
      const fm = bandFit.length >= 6 ? fitLine(bandFit.map(s => add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2))) : null;
      if (fm && fm.residual <= STRAIGHT_FORCED) { leg.line = {...fm, byName: true}; orientLine(); } else leg.line = skelLine;
    }
    // 只在腿里确有块站时再判：没有块的腿按骨架判成曲线有其原因（末端的圆头尾巴、别的笔伸进来的尾巴——缸 第 2 笔横右端的圆头），
    // 按笔身中点硬判成直线会斜着穿出墨迹；块没判出来的（撇与竖夹出的钝角三角，宽度涨得慢）也维持原判
    // 撇折的折腿没有判出块站、宽度却一站站只涨一成多地鼓上去再回落（辍 第 2 笔：右端搭上来的别笔在横身上方鼓成一道斜坡，中线翘上去 22，用户画的是直线）：
    // 同样按块外笔身站的中点再判一次直线——要笔身站拟出的线干净、量出的中点在中途离开它超过 0.4 倍笔身宽、末端又回到线上、起笔那站是笔身宽（渐细的提从粗处起笔，不在此列）
    const gradualHump = name === '撇折' && li === legs.length - 1 && leg.len >= LEG_MIN && Math.abs(leg.chord[1]) <= 0.35 * Math.abs(leg.chord[0]) && !!bodyStations && valid[0]?.w <= modeWidth * 1.2 + 2
      && (() => { const fm0 = fitLine(bodyStations.map(s => add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2))); if (fm0.residual > STRAIGHT_RESIDUAL) return false;
        const devs = valid.map(s => dot(sub(add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2), fm0.mu), fm0.n)); return Math.max(...devs.map(Math.abs)) > 0.4 * modeWidth && Math.abs(devs.at(-1)) < 0.15 * modeWidth; })();
    if (!leg.line && li !== hookLeg && leg.len >= LEG_MIN && body.length >= 6 && (stations.some(s => s.block) || gradualHump)) {
      // 骨架在加宽里绕了一下（鳞里的 Λ 形），按骨架拟合残差大、判成了曲线：按块外笔身站的中点再判一次直线（缎 第 6 笔横的鳞）
      // 渐宽的鼓包没有块站可剔，拟合只用笔身站
      const fm = gradualHump && bodyStations ? fitLine(bodyStations.map(s => add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2))) : fitLine(body.map(s => add(s.fo.p, [-s.n[0], -s.n[1]], s.w / 2)));
      if (fm.residual <= (forced.has(li) ? STRAIGHT_FORCED : STRAIGHT_RESIDUAL)) { leg.line = {...fm}; orientLine(); }
    }
    // 定线只用贴着笔身宽的站：紧挨着块的两站宽度只涨了两三成、没到块的门槛，却已被块的肩部抬高（缎 6：横右段紧挨块的两站 36／41，中点偏 2–4）
    // 只在腿里确有块站时才收紧（没有块的腿——挑、撇这类一路收尖的——尖端几站的中点本来就有几个单位的抖，收紧后反而占了两成、过不了残差）
    const tight = (stations.some(s => s.block) || leg.line?.byName) && leg.line ? oneSided : body;
    const fitStations = leg.line && body.length >= 6 ? (tight.length >= 6 ? tight : body) : valid;
    if (leg.line && valid.length) {
      const L = leg.line;
      const nn = fitStations[Math.min(Math.max(0, middle.length ? middle[0] - accepted[0] : 0), fitStations.length - 1)].n;
      const off = median(fitStations.map(s => dot(sub(s.fo.p, L.mu), nn))) - median(fitStations.map(s => s.w)) / 2;
      L.mu = add(L.mu, nn, off); L.n = nn;
      // 末端弯了就不是直线（系 第 3 笔撇折的折向右缓缓上翘，按水平线出墨迹会丢掉末梢）：两端各 20% 的有效测站上，
      // 外缘、内缘的命中点沿法向相对全腿中位位置同向移动、较小的一侧也超过 LINE_END_DEV，就改按曲线腿量。
      // 只看两侧边同向移动：衬线、起笔斜切面是单侧鼓出或切角（另一侧不动），骨架末梢还会沿边斜翘进角，这些都不算弯。
      // 「法向」取贴正前走向的法向：截面是按贴正后的方向打的，斜 4° 的竖带（纽 第 5 笔）沿截面方向量两端会「同向移动」二十多，其实没弯。
      const n0 = L.d0 ? [-L.d0[1], L.d0[0]] : nn;
      const along = p => dot(sub(p, L.mu), n0), q = Math.max(2, Math.floor(fitStations.length * 0.2));
      const oAll = median(fitStations.map(s => along(s.fo.p))), iAll = median(fitStations.map(s => along(s.fi.p)));
      const bend = region => { const o = median(region.map(s => along(s.fo.p))) - oAll, i = median(region.map(s => along(s.fi.p))) - iAll; return o * i > 0 ? Math.min(Math.abs(o), Math.abs(i)) : 0; };
      leg.endDev = Math.max(bend(fitStations.slice(0, q)), bend(fitStations.slice(-q)));
      leg.stations = valid.map(s => ({i: s.i, p: s.p.map(v => Math.round(v * 10) / 10), w: Math.round(s.w * 10) / 10, outer: s.fo.p.map(v => Math.round(v)), inner: s.fi.p.map(v => Math.round(v))}));
      if (leg.endDev > LINE_END_DEV) leg.line = null;
    }
    // 位置、末端弯不弯（endDev）仍按上面这套站看（收尖的尾巴要留着查弯）；重定方向与共线判定用笔身站——被斜切边截短的端站中点不可靠，
    // 进了共线判定会把残差顶过线、退回骨架的斜向（腐 第 5 笔竖：90 分位残差 5.0 > 3，中线跟着从撇尾斜着下来的骨架斜了 5.6°，用户画的是竖直的 366）
    if (leg.line && valid.length) refineLineByMidpoints(leg, bodyStations ?? fitStations, notes);
    if (leg.line) {
      const L = leg.line;
      leg.center = valid.length ? valid.map(s => add(L.mu, L.d, dot(sub(s.p, L.mu), L.d))) : leg.points.map(p => add(L.mu, L.d, dot(sub(p, L.mu), L.d)));
      leg.straightLine = L;
    } else {
      // 曲线腿：中心点 = 外缘命中点向内半个截面宽。各段的中点按序拼接，段间用并笔块里的骨架点连接。
      // 测站中点 3 站滑动平均（两端不动）：并笔块圆角刚结束处的几站内缘擦着圆角，中点会抖 ±4（琟 第 5 笔撇过肩块）；对弯曲半径 ≥30 的中心线影响可忽略
      const smooth3 = pts => pts.map((p, i) => i === 0 || i === pts.length - 1 ? p : [(pts[i - 1][0] + p[0] + pts[i + 1][0]) / 3, (pts[i - 1][1] + p[1] + pts[i + 1][1]) / 3]);
      const smooth5 = pts => pts.map((p, i) => {
        if (i === 0 || i === pts.length - 1) return p;
        let x = 0, y = 0, c = 0;
        for (let j = Math.max(0, i - 2); j <= Math.min(pts.length - 1, i + 2); j++) { x += pts[j][0]; y += pts[j][1]; c++; }
        return [x / c, y / c];
      });
      // 每个中心点对应测站的截面宽（并笔块里的连接点为 null），判捺脚用
      const centerW = [];
      runs.forEach((run, r) => {
        if (r > 0) {
          const a = runs[r - 1].at(-1), b = run[0];
          if (b > a + 1) { const bridge = smooth5(resampleN(dense.slice(a, b + 1), Math.max(2, Math.round((b - a) * step / STATION_STEP))).slice(1, -1)); leg.center.push(...bridge); centerW.push(...bridge.map(() => null)); }
        }
        const bodyRun = run.filter(k => !stations[k].block);
        leg.center.push(...smooth3(bodyRun.map(k => midOf(stations[k]))));
        centerW.push(...bodyRun.map(k => stations[k].w));
      });
      leg.centerW = centerW;
      if (!leg.center.length) leg.center = leg.points.slice();
      if (li === legs.length - 1 && li !== hookLeg && /捺/.test(name ?? '') && trimFootAlongCurve(leg, inside, notes)) straightEndsLeg = true;
      // 钩腿只取到最低点
      if (li === hookLeg && leg.center.length > 2) {
        const y0 = leg.center[0][1];
        let ext = 0;
        leg.center.forEach((p, i) => { if (Math.abs(p[1] - y0) > Math.abs(leg.center[ext][1] - y0)) ext = i; });
        leg.center = leg.center.slice(Math.min(ext, leg.center.length - 2));
      }
    }
    notes.push(`腿 ${li + 1}：${leg.line ? '直线' : '曲线'}，有效测站 ${valid.length}/${stations.length}${runs.length > 1 ? `（被并笔块隔成 ${runs.length} 段）` : ''}${leg.endDev > LINE_END_DEV ? `（末端偏离直线 ${leg.endDev.toFixed(1)}，不按直线）` : ''}`);
  });

  // 撇折接头（练 1/2、乡 2、紧 6 的画法反推一致）：接头在脚的中段。E = 撇收笔端边（折尖处那条短的平直边，不是脚的长端面）的中点，
  // N = 凹口（折的上缘尽头、撇下缘的起点；撇的测站正停在这里，横向偏半个笔宽），M = E、N 的中点；
  // A = M 到撇中线（沿末端走向延长）的垂足，S = M 到折中线（沿折的首尾弦）的垂足；撇段接到 A，接头 A→S，折段从 S 起。
  //   撇 = 最后一条腿之前最长的曲线腿；折 = 最后一条腿。折尖处骨架常多出一条几十单位的小腿（环打断后的残留，紧 第 6 笔 52 单位），
  //   夹在撇、折之间：它并进接头，不单独出点。
  let pieIdx = -1, pieLen = 0;
  legs.forEach((l, i) => { if (i < legs.length - 1 && !l.line && l.center.length >= 3 && l.len > pieLen) { pieIdx = i; pieLen = l.len; } });
  if (name === '撇折' && pieIdx >= 0 && pieIdx + 1 < legs.length) {
    const zheIdx = legs.length - 1, pie = legs[pieIdx], zhe = legs[zheIdx];
    const tipV = ring0.reduce((b, p) => p[0] < b[0] ? p : b, ring0[0]);
    const chainsHere = (rings.straight ?? []).filter(([ri]) => rings[ri] === ring0).map(([, a0, a1]) => ({a0, a1, len: polylineLength(ring0.slice(a0, a1 + 1))}))
      .filter(c => c.len >= 8 && (Math.hypot(ring0[c.a0][0] - tipV[0], ring0[c.a0][1] - tipV[1]) < 1.5 || Math.hypot(ring0[c.a1][0] - tipV[0], ring0[c.a1][1] - tipV[1]) < 1.5)).sort((x, y) => x.len - y.len);
    const E = chainsHere.length ? [(ring0[chainsHere[0].a0][0] + ring0[chainsHere[0].a1][0]) / 2, (ring0[chainsHere[0].a0][1] + ring0[chainsHere[0].a1][1]) / 2] : tipV;
    // 凹口 N 不必在环上找：撇的测站正停在内缘消失处，凹口沿撇方向的位置就是撇末站的位置，横向偏半个笔宽（朝折的一侧）。
    const pieEnd0 = pie.center.at(-1), zheStart0 = zhe.center[0];
    const tPie = unit(sub(pieEnd0, pie.center[Math.max(0, pie.center.length - 6)])), tZhe = unit(sub(zhe.center.at(-1), zheStart0));
    let nInner = [-tPie[1], tPie[0]];
    if (dot(nInner, sub(zheStart0, pieEnd0)) < 0) nInner = [-nInner[0], -nInner[1]];
    const N = add(pieEnd0, nInner, D(pieEnd0) / scale), M = [(E[0] + N[0]) / 2, (E[1] + N[1]) / 2];
    const foot = (P, P0, t) => add(P0, t, dot(sub(P, P0), t));
    const A = foot(M, pieEnd0, tPie), S = foot(M, zheStart0, tZhe);
    const aAlong = dot(sub(A, pieEnd0), tPie), eAlong = dot(sub(E, pieEnd0), tPie), sBack = dot(sub(S, zheStart0), tZhe);
    // A 在撇末站之外、E 之内（沿撇方向），接头不过长；S 允许比折首站靠里一点（折的测站可能已伸进脚里）
    const joint = aAlong > 0 && aAlong < eAlong + 30 && sBack < 40 && Math.hypot(A[0] - S[0], A[1] - S[1]) < 120 ? {A, S, M} : null;
    if (!joint) notes.push(`撇折接头：几何不合（A 沿撇 ${aAlong.toFixed(0)}／E ${eAlong.toFixed(0)}，S 沿折 ${sBack.toFixed(0)}），不接`);
    if (joint) {
      pie.center = [...pie.center, joint.A]; zhe.center = [joint.S, ...zhe.center];
      if (zheIdx > pieIdx + 1) { notes.push(`撇折接头：并掉折尖处 ${zheIdx - pieIdx - 1} 条小腿`); legs.splice(pieIdx + 1, zheIdx - pieIdx - 1); }
      notes.push(`撇折接头（脚中段）：端边中点 ${E.map(v => Math.round(v))} 凹口 ${N.map(v => Math.round(v))}，撇止于 ${joint.A.map(v => Math.round(v))}，折从 ${joint.S.map(v => Math.round(v))} 起`);
    }
  }
  const segs = legs.map(leg => leg.center.slice());
  // 两条直线腿相接：拐角不是两中线的尖交点，而是沿折角衬线边方向切掉一角（编 5、编 9、乃 1 的画法）：切角线平行于拐角外侧的平直边，
  // 离交点 0.2 × 两条腿的中位笔宽（朝拐角内侧），横段止于切角线、竖段从切角线起。
  // 弯腿起笔一段是直的（横撇的撇在上段近乎直线，腕 第 9 笔）：它与前面的直线腿相接也按折角衬线边切角——取它前 110 单位中心点的最小二乘直线
  // （残差 ≤ 4、跨度 ≥ 80）当第二条线，切角后保留它落在切角线之后的中心点。钩腿不这样接（钩与竖的接头是弧）。
  const startLine = leg => {
    const c = leg.center; if (c.length < 6) return null;
    const cum = [0]; for (let i = 1; i < c.length; i++) cum.push(cum.at(-1) + Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]));
    let n = 1; while (n < c.length && cum[n] < 110) n++;
    const pts = c.slice(0, n); if (pts.length < 6 || cum[n - 1] < Math.min(80, 0.6 * leg.len)) return null;
    // 短腿（挂在横的右段下面的撇只有八九十长，亸 第 6 笔）够不到 80：它的前 60% 是直线就按直线接，拐角同样切角
    const mu = pts.reduce((acc, p) => add(acc, p, 1 / pts.length), [0, 0]);
    let xx = 0, xy = 0, yy = 0; for (const p of pts) { const d = sub(p, mu); xx += d[0] * d[0]; xy += d[0] * d[1]; yy += d[1] * d[1]; }
    const phi = 0.5 * Math.atan2(2 * xy, xx - yy), d = [Math.cos(phi), Math.sin(phi)], nn = [-d[1], d[0]];
    const res = pts.map(p => Math.abs(dot(sub(p, mu), nn))).sort((x, y) => x - y);
    return res[Math.floor(res.length * 0.9)] <= 4 ? {mu, d} : null;
  };
  // 轮廓顶点处的转角（相邻两条边的方向差，0–180°）；环闭合处首尾重复的顶点没有边，跳过
  const cornerTurn = (ring, i) => {
    const n = ring.length, same = (p, q) => p[0] === q[0] && p[1] === q[1];
    let a0 = i, a2 = i; do { a0 = (a0 - 1 + n) % n; } while (same(ring[a0], ring[i]) && a0 !== i); do { a2 = (a2 + 1) % n; } while (same(ring[a2], ring[i]) && a2 !== i);
    const p0 = ring[a0], p1 = ring[i], p2 = ring[a2];
    let t = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]) - Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
    while (t > Math.PI) t -= 2 * Math.PI; while (t < -Math.PI) t += 2 * Math.PI;
    return Math.abs(t);
  };
  for (let j = 1; j < legs.length; j++) {
    if (!(legs[j - 1].line && segs[j - 1].length && segs[j].length) || j === hookLeg) continue;
    const L2 = legs[j].line ?? startLine(legs[j]);
    if (!L2) continue;
    if (!legs[j].line) legs[j].startLine = L2;   // 弯腿起笔一段的直线：收端落在脚里时沿它走出去（竖折）
    const u = dot(legs[j - 1].line.d, legs[j - 1].chord) >= 0 ? legs[j - 1].line.d : [-legs[j - 1].line.d[0], -legs[j - 1].line.d[1]];
    const v = dot(L2.d, legs[j].chord) >= 0 ? L2.d : [-L2.d[0], -L2.d[1]];
    const den = cross(u, v);
    // 两条腿的走向要转够 35° 才是折角：竖弯钩的竖与弯是顺势的，不能切角
    if (Math.abs(den) < Math.sin(rad(35))) continue;
    const w = (median(legs[j - 1].validW) + median(legs[j].validW)) / 2;
    const t = cross(sub(L2.mu, legs[j - 1].line.mu), v) / den, P = add(legs[j - 1].line.mu, u, t);
    // 交点须在两条腿相接的那一头附近（各自最后一个／第一个中心点的 2.5 倍笔宽 + 20 之内），否则不是同一个折角
    const near = Math.hypot(P[0] - legs[j - 1].center.at(-1)[0], P[1] - legs[j - 1].center.at(-1)[1]) <= 2.5 * w + 20 && Math.hypot(P[0] - legs[j].center[0][0], P[1] - legs[j].center[0][1]) <= 2.5 * w + 20;
    if (!near) continue;
    const awayPrev = den > 0 ? [u[1], -u[0]] : [-u[1], u[0]], awayNext = den > 0 ? [v[1], -v[0]] : [-v[1], v[0]];
    const c = 0.2 * w;
    // 折角衬线边：拐角外侧离交点最近的平直边链（不与两条腿平行）；找不到就用两腿方向的角平分线
    let e = unit(sub(v, u));
    const chains = (rings.straight ?? []).filter(([ri, a0, a1]) => rings[ri] === ring0).map(([, a0, a1]) => ({a0, a1, mid: [(ring0[a0][0] + ring0[a1][0]) / 2, (ring0[a0][1] + ring0[a1][1]) / 2], len: polylineLength(ring0.slice(a0, a1 + 1))}))
      .filter(ch => ch.len >= 8 && Math.hypot(ch.mid[0] - P[0], ch.mid[1] - P[1]) <= 1.5 * w + 20 && (dot(sub(ch.mid, P), awayPrev) > 0 || dot(sub(ch.mid, P), awayNext) > 0))
      .map(ch => ({...ch, d: unit(sub(ring0[ch.a1], ring0[ch.a0]))})).filter(ch => Math.abs(cross(u, ch.d)) > 0.2 && Math.abs(cross(v, ch.d)) > 0.2).sort((x, y) => y.len - x.len);
    // 拐角外侧是尖角（两条平直的外侧边直接相交，既没有圆角、也没有折角衬线边：邢 5、帮 5 的撇接弯）：中线经过拐角，不切角——
    // 用户 2026-12-13 保存邢 5，拐角点就在骨架拐角 (786,469)。外侧是圆角的（竖弯钩的竖接横段：匜 4、腕 12）照旧沿角平分线切角。
    if (!chains.length) {
      const eOut = unit(add(awayPrev, awayNext, 1));
      // 尖顶离交点多远：两条外侧边的交点在半笔宽 ÷ sin(转角一半) 处，转角越小尖顶越远；至少笔宽 + 20，至多 3 倍笔宽
      const reach = Math.min(3 * w, Math.max(w + 20, w / 2 / Math.max(0.1, Math.sin(0.5 * Math.asin(Math.min(1, Math.abs(den))))) + 12));
      const cand = ring0.map((q, qi) => ({q, qi, s: dot(sub(q, P), eOut), r: Math.hypot(q[0] - P[0], q[1] - P[1])})).filter(o => o.r <= reach && o.s > 0.3 * o.r).sort((x, y) => y.s - x.s);
      if (cand.length && cornerTurn(ring0, cand[0].qi) >= rad(40)) {
        if (legs[j].line) {
          segs[j - 1] = segs[j - 1].filter(p => dot(sub(p, P), u) <= 0.5); segs[j - 1].push(P);
          segs[j] = segs[j].filter(p => dot(sub(p, P), v) >= -0.5); segs[j].unshift(P);
        }
        notes.push(`腿 ${j}／${j + 1} 的拐角外侧是尖角 ${cand[0].q.map(Math.round)}，中线经过拐角 ${P.map(Math.round)}，不切角`);
        continue;
      }
    }
    let eUsed = chains.length ? chains[0].d : e;
    const a = c / Math.abs(cross(u, eUsed));
    let b = -a * cross(u, eUsed) / cross(v, eUsed);
    if (b < 0) { eUsed = e; b = a * Math.abs(cross(u, e)) / Math.abs(cross(v, e)); }
    if (Math.abs(b) > w + 30) continue;
    const A1 = add(P, u, -a), A2 = add(P, v, b);
    segs[j - 1] = segs[j - 1].filter(p => dot(sub(p, A1), u) <= 0.5); segs[j - 1].push(A1);
    segs[j] = segs[j].filter(p => dot(sub(p, A2), v) >= -0.5);
    // 急拐角（竖弯钩的竖接横段）里拐角块的内圆角把弯腿头一两站的内缘抬高、中线跟着鼓 2–3（腕 第 12 笔：头站宽 65 对笔身 57，
    // 用户把那一点从 −21 改到横段上）。拐角之后 0.3–1 倍笔宽内的中心点若是一条直线（各自最小二乘的偏离都 ≤ 0.6），把前 0.3 倍笔宽内的
    // 中心点投到这条直线；之后还在缓缓弯的（化 4 的弯是大半径的弧，手画也跟着弧走）是真实走向，不动。
    if (!legs[j].line) {
      const alongOf = p => dot(sub(p, A2), v), run = segs[j].filter(p => alongOf(p) > 0.3 * w && alongOf(p) <= w);
      if (run.length >= 4) {
        const n2 = run.length, mu2 = run.reduce((acc, p) => add(acc, p, 1 / n2), [0, 0]);
        let xx2 = 0, xy2 = 0, yy2 = 0; for (const p of run) { const d = sub(p, mu2); xx2 += d[0] * d[0]; xy2 += d[0] * d[1]; yy2 += d[1] * d[1]; }
        const d2 = unit([Math.cos(0.5 * Math.atan2(2 * xy2, xx2 - yy2)), Math.sin(0.5 * Math.atan2(2 * xy2, xx2 - yy2))]), nPerp = [-d2[1], d2[0]];
        if (run.every(p => Math.abs(dot(sub(p, mu2), nPerp)) <= 0.6)) segs[j] = segs[j].map(p => alongOf(p) < 0.3 * w ? add(p, nPerp, -dot(sub(p, mu2), nPerp)) : p);
      }
    }
    segs[j].unshift(A2);
    legs[j].chamferFrom = j - 1;
    notes.push(`腿 ${j}／${j + 1} 的拐角切角：交点 ${P.map(Math.round)}，横段止于 ${A1.map(Math.round)}、下一段从 ${A2.map(Math.round)} 起${legs[j].line ? '' : '（下一段按起笔 110 单位的直线）'}，切角线${chains.length ? '平行折角衬线边' : '取角平分线'}，离交点 ${c.toFixed(1)}`);
  }
  // 弯接钩（用户 2026-12-13 保存 七 2 竖弯钩）：横段的末端是直的、钩从最低点往上挑，接头是两条中线的拐角——按折角衬线边切角，
  // 外侧是尖角就经过拐角，否则沿角平分线切角；不走并笔区的骨架弧（骨架弧贴弯的内侧，比用户画的切角高 7）。
  // 竖钩的竖接钩（东 3、编 9）不在此列：那是一条直线腿接横向的钩，接头是弧，照旧走骨架弧。
  {
    const j = hookLeg;
    if (j > 0 && !legs[j - 1].line && legs[j - 1].center.length >= 6 && legs[j].center.length && segs[j - 1].length && segs[j].length) {
      const prev = legs[j - 1], center0 = prev.center, centerW0 = prev.centerW ?? [], seg0 = segs[j - 1];
      const restore = () => { prev.center = center0; prev.centerW = centerW0; segs[j - 1] = seg0; };
      // 横段末尾几站的截面切进了钩的墨、宽度一站站涨上去（67 → 70 → 73 → 77 → 82 → 90），中点被带高：从末端往回去掉宽度超过笔身宽 1.08 倍 + 2 的站
      const cw = prev.centerW ?? [], widths = cw.filter(v => v != null).sort((a, b) => a - b), modeW = widths.length ? median(widths) : null;
      let keep = prev.center.length, cutNote = null;
      if (modeW) while (keep > 6 && cw[keep - 1] != null && cw[keep - 1] > modeW * 1.08 + 2) keep--;
      if (keep < prev.center.length) {
        cutNote = `弯接钩：横段末 ${prev.center.length - keep} 站并进了钩的墨（宽度 ${cw.slice(keep).filter(v => v != null).map(v => Math.round(v)).join('、')} 对笔身 ${Math.round(modeW)}），不取`;
        prev.center = prev.center.slice(0, keep); prev.centerW = cw.slice(0, keep); segs[j - 1] = segs[j - 1].slice(0, keep);
      }
      const c = prev.center;
      const cum = [0]; for (let i = c.length - 1; i > 0; i--) cum.push(cum.at(-1) + Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]));
      let n = 1; while (n < c.length && cum[n] < 110) n++;
      const pts = c.slice(c.length - n);
      let endLine = null;
      if (pts.length >= 6 && cum[n - 1] >= Math.min(80, 0.6 * prev.len)) {
        const mu = pts.reduce((acc, p) => add(acc, p, 1 / pts.length), [0, 0]);
        let xx = 0, xy = 0, yy = 0; for (const p of pts) { const d = sub(p, mu); xx += d[0] * d[0]; xy += d[0] * d[1]; yy += d[1] * d[1]; }
        const phi = 0.5 * Math.atan2(2 * xy, xx - yy), d = [Math.cos(phi), Math.sin(phi)], nn = [-d[1], d[0]];
        const res = pts.map(p => Math.abs(dot(sub(p, mu), nn))).sort((x, y) => x - y);
        if (res[Math.floor(res.length * 0.9)] <= 4) endLine = {mu, d};
      }
      if (!endLine) { restore(); }
      if (endLine) {
        const u = dot(endLine.d, sub(c.at(-1), c[0])) >= 0 ? endLine.d : [-endLine.d[0], -endLine.d[1]];
        const hd = unit(sub(legs[j].points.at(-1), legs[j].points[0])), v = Math.abs(hd[1]) <= Math.sin(rad(AXIS_SNAP)) ? [Math.sign(hd[0]) || 1, 0] : Math.abs(hd[0]) <= Math.sin(rad(AXIS_SNAP)) ? [0, Math.sign(hd[1]) || 1] : hd;
        const den = cross(u, v);
        // 只管「横段朝右走到头、钩从右端往上挑」这一种（竖弯钩、横折弯钩的弯接钩）：横折钩的竖接钩、犭 的弯钩、阝 的横撇弯钩（横段朝左、钩朝左上）接头是弧，照旧走骨架弧
        const rightEndUp = u[0] > Math.cos(rad(35)) && v[1] > Math.cos(rad(35));
        if (!(Math.abs(den) >= Math.sin(rad(35)))) restore();
        if (!(rightEndUp && Math.abs(den) >= Math.sin(rad(35)))) restore(); else if (cutNote) notes.push(cutNote);
      }
    }
  }
  const legTrend = (pts2, atEnd) => {
    const seq = atEnd ? [...pts2].reverse() : pts2.slice();
    const cum = [0]; for (let i = 1; i < seq.length; i++) cum.push(cum.at(-1) + Math.hypot(seq[i][0] - seq[i - 1][0], seq[i][1] - seq[i - 1][1]));
    const total = cum.at(-1);
    const at = d => { let i = 1; while (i < cum.length - 1 && cum[i] < d) i++; return seq[i]; };
    const d30 = Math.min(total, 30);
    return atEnd ? unit(sub(at(0), at(d30))) : unit(sub(at(d30), at(0)));
  };
  const legDirs = {start: legs[0].center.length > 2 ? legTrend(legs[0].center, false) : null, end: legs.at(-1).center.length > 2 ? legTrend(legs.at(-1).center, true) : null};

  // 拼接线：直线腿的外侧端延长到中心线出墨迹处；非直线相接处用两腿首末测站之间的骨架点连接
  const straightEnds = {start: false, end: straightEndsLeg};
  const out = [];
  legs.forEach((leg, j) => {
    let seg = segs[j];
    let link = [];
    if (j > 0 && !(legs[j - 1].line && leg.line) && !(name === '撇折' && pieIdx >= 0) && leg.chamferFrom !== j - 1) {
      const a = legs[j - 1].lastIdx, b = leg.firstIdx;
      if (b > a + 1) link = resampleN(dense.slice(a, b + 1), Math.max(2, Math.round((b - a) * step / STATION_STEP))).slice(1, -1);
      // 并笔区里的骨架点自身会左右摆动 ±2–4 单位（琟 第 5 笔撇过肩块时 x 来回 4）：5 点滑动平均抹平，两端不动
      link = link.map((p, i) => {
        if (i === 0 || i === link.length - 1) return p;
        let x = 0, y = 0, c = 0;
        for (let j = Math.max(0, i - 2); j <= Math.min(link.length - 1, i + 2); j++) { x += link[j][0]; y += link[j][1]; c++; }
        return [x / c, y / c];
      });
    }
    if (out.length && link.length) out.push(...link);
    if (leg.line && seg.length) {
      const L = leg.straightLine, sgn = dot(sub(dense[leg.to], dense[leg.from]), L.d) >= 0 ? 1 : -1;
      // 横的起笔落在竖上（瀣 第 5 笔：横的左端压在一根竖上，竖从横的上下两侧都伸出去，出墨迹之前那一截两侧都是别笔的墨）：
      // 笔身从块的内侧边起笔，不穿到出墨迹处（用户 2026-12-12 保存：从竖的右侧 (529,753) 起笔）。
      // 只管横的起端：竖落在横上的收笔、横的收端落在别的笔上，没有标准，照旧延长到出墨迹处；L 角、T 口只有一侧是别笔的墨，也照旧
      const half = leg.validW?.length ? median(leg.validW) / 2 : 10;
      const crossingBlock = (p, body, sign) => {
        const q0 = dot(sub(p, L.mu), L.d), e = lineExit(L.mu, L.d, sign), qe = dot(sub(e, L.mu), L.d), run = Math.abs(qe - q0);
        if (run <= 8) return false;
        // 块里两侧伸出的距离要达到笔身起笔处半个厚度的 3 倍（瀣 5：100／82 对 15）：上扬的横起笔头两侧只伸出笔身厚度的 1.1 倍（颈 5、到 6），不是块
        const q = add(p, L.d, sign * Math.min(run, 60) / 2), n = [-L.d[1], L.d[0]];
        const reach = (o, dir) => { let t = 0; while (t < 160 && inside(add(o, dir, t + 1))) t++; return t; };
        const halfLocal = (reach(body, n) + reach(body, [-n[0], -n[1]])) / 2 || half;
        return reach(q, n) >= Math.max(1.6 * half, 3 * halfLocal) && reach(q, [-n[0], -n[1]]) >= Math.max(1.6 * half, 3 * halfLocal);
      };
      // 块里的站宽度是笔身的好几倍（瀣 5：182 对 30）：起（收）笔点取块之后第一个笔身宽的中心点
      const bodyCut = (fromStart) => {
        const w = leg.validW ?? [], wb = w.length ? median(w) : null;
        if (wb == null) return 0;
        let k = 0;
        if (fromStart) { while (k < w.length - 1 && w[k] > 1.6 * wb + 4) k++; return k; }
        while (k < w.length - 1 && w[w.length - 1 - k] > 1.6 * wb + 4) k++;
        return k;
      };
      if (j === 0 || leg.extend?.start) {
        const e0 = lineExit(L.mu, L.d, -sgn), t0 = dot(sub(e0, L.mu), L.d);
        const k = bodyCut(true);
        if (j === 0 && name === '横' && seg.length && crossingBlock(seg[0], seg[Math.min(k, seg.length - 1)], -sgn)) { seg = seg.slice(k); notes.push(`起端落在十字交叉块里：从块的内侧边 ${seg[0].map(v => Math.round(v)).join(',')} 起笔，不穿到出墨迹处 ${e0.map(v => Math.round(v)).join(',')}`); }
        else seg = [e0, ...seg.filter(p => (dot(sub(p, L.mu), L.d) - t0) * sgn >= -0.5)];
        straightEnds.start = true;
      }
      if (j === legs.length - 1 || leg.extend?.end) {
        const e1 = lineExit(L.mu, L.d, sgn), t1 = dot(sub(e1, L.mu), L.d);
        seg = [...seg.filter(p => (t1 - dot(sub(p, L.mu), L.d)) * sgn >= -0.5), e1];
        straightEnds.end = true;
      }
    }
    if (out.length && seg.length) out.push([...out.at(-1)], seg[0]);
    out.push(...seg);
    if (legs[j + 1]?.tinyHook) ctx.stemEndAt = out.length;   // 后面是没有钩的钩腿：记下笔身到哪里
  });
  ctx.points = out.filter((p, i) => !i || Math.hypot(p[0] - out[i - 1][0], p[1] - out[i - 1][1]) > 0.3);
  ctx.legDirs = legDirs;
  ctx.dense = dense;
  ctx.legProfiles = legs.map(leg => ({len: leg.len, straight: !!leg.line, hook: !!leg.hook, stations: leg.profileStations ?? []}));
  ctx.name = name;
  // 调试信息（画板参考层与排查用）：每条腿的测站范围、拟合直线与量出的中心点
  ctx.legs = legs.map(leg => ({from: leg.from, to: leg.to, len: Math.round(leg.len), valid: leg.validW?.length ?? null, stationCount: leg.allStations?.length ?? null, tinyHook: !!leg.tinyHook, hook: !!leg.hook, startLine: leg.startLine ?? null, line: leg.line ? {mu: leg.line.mu.map(v => Math.round(v * 10) / 10), d: leg.line.d.map(v => Math.round(v * 1000) / 1000)} : null, endDev: leg.endDev ?? null, stations: leg.stations ?? null, allStations: leg.allStations ?? null, first: leg.firstIdx, last: leg.lastIdx, center: leg.center.map(p => p.map(v => Math.round(v * 10) / 10)), extend: leg.extend ?? null}));
  return straightEnds;
}

// 端帽（非直线腿的末端）：沿运笔方向打射线，取射线穿过的平直边链为端帽，端点 = 端帽中点内移 2px；
// 没有端帽而末端是圆头（骨架止在圆头中心）的，沿尾巴中心线行进补点；偏离腿方向 ≥ 45° 的末梢截掉。
// 起笔点：笔身中线的走势反向延长，与端帽边链的交点，内移 2；不可用时返回 null（调用方取端帽中点）。
// 走势取两个时间尺度的加权：起笔处的局部走向（刚露出端帽那一段、离端帽线 ≥8 起沿路径 60 单位的最小二乘方向）为主，切掉端帽上的点后离起端 30–90 单位的弦（笔身主体）为辅，2:1。
// 只取主体弦：笔身越走越斜时交点偏到端帽一头（斜钩 贷 4、绕 5 偏 10，用户画在起笔那一段的走向延长线上）；只取局部走向：顶端几站在斜的起笔斜面下会偏（编 7 偏 7）。
// 2:1 加权对 8 个手画起点的偏差：编 7 4.6、练 1 0、练 2 2.5、乡 2 1.5、纵 2 2.6、贷 4 4.7、绕 5 4.8（等权是 3.0／1.6／3.8／4.4／3.8／6.6／6.1；只取主体弦 1.4／1.8／0.8／5.4／11／8.7）。
// 走势与边链夹角不到 30°（平撇 竖着的端帽）返回 null 取端帽中点；局部走向与主体走向相差 ≥25° 时不用局部走向；交点落在边链两头 15% 之外时取边链上最近的可用点。
// local 是起笔墨迹那条腿（不是起笔斜面细刺）的测站中心点序列，从头起取。
function axisOnCap(ptsBefore, cut, local, cap, inside) {
  const rest = ptsBefore.slice(cut);
  if (rest.length < 3) return null;
  const cum = [0];
  for (let i = 1; i < rest.length; i++) cum.push(cum.at(-1) + Math.hypot(rest[i][0] - rest[i - 1][0], rest[i][1] - rest[i - 1][1]));
  const total = cum.at(-1);
  if (total < 60) return null;
  const at = d => { let i = 1; while (i < cum.length - 1 && cum[i] < d) i++; return rest[i]; };
  const a = at(Math.min(30, total * 0.4)), b = at(Math.min(90, total * 0.8));
  let u = unit(sub(a, b));
  // 起笔处的局部走向：起笔墨迹那条腿刚露出端帽（离端帽线 ≥8）的一段、沿路径 60 单位，做最小二乘
  let i0 = 0; while (i0 < local.length && segDist(local[i0], cap.C, cap.V) < 8) i0++;
  const body = [];
  for (let i = i0; i < local.length; i++) { if (body.length && Math.hypot(local[i][0] - local[i0][0], local[i][1] - local[i0][1]) > 60) break; body.push(local[i]); }
  if (body.length >= 4) {
    const n = body.length, mu = body.reduce((acc, p) => add(acc, p, 1 / n), [0, 0]);
    let xx = 0, xy = 0, yy = 0;
    for (const p of body) { const d = sub(p, mu); xx += d[0] * d[0]; xy += d[0] * d[1]; yy += d[1] * d[1]; }
    const phi = 0.5 * Math.atan2(2 * xy, xx - yy), d = [Math.cos(phi), Math.sin(phi)];
    const sign = dot(d, sub(body[0], body.at(-1))) >= 0 ? 1 : -1;
    const local = [d[0] * sign, d[1] * sign];
    // 局部走向只在与主体走向相差不到 25° 时才参与平均：差得多说明顶端那一段不是笔身（横撇 顶上是横、起笔斜面细刺贴着端帽）
    if (dot(local, u) > Math.cos(rad(25))) u = unit(add(u, local, 2));   // 局部走向为主（2:1）：用户看的是起笔那一段的方向
  }
  const e = sub(cap.V, cap.C), den = cross(u, e);
  // 走势与端帽夹角不到 30° 时交点极不稳定（平撇 竖着的端帽、近乎竖直的笔身：走向差几度交点就滑出几十），取端帽中点
  if (Math.abs(den) < Math.sin(rad(30)) * Math.hypot(e[0], e[1]) * Math.hypot(u[0], u[1])) return null;
  const ac = sub(cap.C, a), t = cross(ac, e) / den, s = cross(ac, u) / den;
  if (t < 0) return null;
  // 交点落在边链两头 15% 之外（笔身中线几乎对着端帽的一端，如 横撇 竖直的撇对着斜端帽的尖角）就取边链上离它最近的可用点
  const X = s >= 0.15 && s <= 0.85 ? add(a, u, t) : add(cap.C, e, Math.max(0.15, Math.min(0.85, s))), tangent = unit(e), normal = [-tangent[1], tangent[0]];
  return add(X, inside(add(X, normal, 2)) ? normal : [-normal[0], -normal[1]], 2);
}
function applyCaps(ctx, straightEnds) {
  const {rings, inside, D, scale, notes, ring0, rayHit, lineExit, legDirs} = ctx;
  let pts = ctx.points;
  const capsInfo = [];
  const ring = ring0, n = ring.length;
  // 平直边链：直线命令落到的连续顶点段（方向一致就接起来）
  const chains = [];
  let cur = null;
  for (const [ri, a0, a1] of rings.straight ?? []) {
    if (ri !== rings.indexOf(ring)) continue;
    const d = unit(sub(ring[a1], ring[a0]));
    if (cur && cur[1] === a0 && Math.abs(cross(cur[2], d)) < 0.02) { cur[1] = a1; cur[2] = d; } else { cur = [a0, a1, d]; chains.push(cur); }
  }
  const rayHit2 = (p, d) => {
    let best = null;
    for (let i = 0; i < n; i++) {
      const A = ring[i], B = ring[(i + 1) % n], e = sub(B, A), den = cross(d, e);
      if (Math.abs(den) < 1e-9) continue;
      const ac = sub(A, p), t = cross(ac, d) / den, s = cross(ac, e) / den;
      if (t < 0 || t > 1 || s <= 0 || s > CAP_REACH) continue;
      if (!best || s < best.s) best = {s, p: add(p, d, s)};
    }
    return best;
  };
  const chainsAll = chains.map(([a0, a1]) => ({a0, a1, len: polylineLength(ring.slice(a0, a1 + 1)), mid: [(ring[a0][0] + ring[a1][0]) / 2, (ring[a0][1] + ring[a1][1]) / 2]})).filter(c => c.len >= 8 && c.len <= CAP_MAX);
  const segIntersect = (p, d, A, B) => { const e = sub(B, A), den = cross(d, e); if (Math.abs(den) < 1e-9) return false; const ac = sub(A, p), t = cross(ac, d) / den, s = cross(ac, e) / den; return t >= 0 && t <= 1 && s > 0 && s <= CAP_REACH; };
  const capFor = (endPoint, d, side) => {
    const hit = rayHit2(endPoint, d), H = hit?.p ?? endPoint;
    const dist = c => Math.hypot(c.mid[0] - endPoint[0], c.mid[1] - endPoint[1]);
    // 端帽须与末端的运笔方向明显斜交（夹角 ≥ 25°）：与运笔方向平行的平直边是笔画的侧边，不是端帽——嚭 第 5 笔收笔处曾把竖段右侧
    // 119 单位的直边（只有宽度的 1.8 倍，单靠长度分不开）当端帽，中线斜着跑到右缘中点截止。
    const endUnit = unit(d);
    const usable = chainsAll.filter(c => Math.abs(cross(unit(sub(ring[c.a1], ring[c.a0])), endUnit)) >= Math.sin(rad(25)));
    if (!usable.length) return null;
    // 三层候选：①射线穿过的 ②顶点离命中点 ≤ 15px 的 ③中点离末端 ≤ 40px 的；取离末端最近的
    let cands = usable.filter(c => segIntersect(endPoint, d, ring[c.a0], ring[c.a1]));
    if (!cands.length) cands = usable.filter(c => ring.slice(c.a0, c.a1 + 1).some(v => Math.hypot(v[0] - H[0], v[1] - H[1]) <= 15));
    if (!cands.length) cands = usable.filter(c => dist(c) <= 40);
    if (!cands.length) return null;
    const c = cands.sort((x, y) => dist(x) - dist(y))[0];
    const tangent = unit(sub(ring[c.a1], ring[c.a0])), normal = [-tangent[1], tangent[0]];
    const inward = inside(add(c.mid, normal, 2)) ? normal : [-normal[0], -normal[1]];
    return {C: ring[c.a0], V: ring[c.a1], M: add(c.mid, inward, 2), len: c.len};
  };
  // 沿中线从端点往回走 backUnits 到的那一点（端点起 reverse 序）。
  const pointBack = (side, backUnits) => {
    const seq = side === 'start' ? pts.slice() : [...pts].reverse();
    let acc = 0;
    for (let i = 1; i < seq.length; i++) {
      const d = Math.hypot(seq[i][0] - seq[i - 1][0], seq[i][1] - seq[i - 1][1]);
      if (acc + d >= backUnits) { const t = d ? (backUnits - acc) / d : 0; return [seq[i - 1][0] + (seq[i][0] - seq[i - 1][0]) * t, seq[i - 1][1] + (seq[i][1] - seq[i - 1][1]) * t]; }
      acc += d;
    }
    return seq.at(-1);
  };
  // 本腿末端往里 30–120 单位的走向（指向笔画外）：起端取第一条腿、收端取最后一条腿，腿太短就取整条腿的弦。
  // 端帽的方向判据用它：撇的起笔斜面与本腿走向大角度斜交，竖段右侧的直边则与走向平行（是侧边）；上翘的钩尖所在的腿走向朝上，与水平的顶尖面垂直。
  // 不能用整条中线末端往回 40 个点（多腿的笔会跨进前一条腿），也不能只用末端 30 单位的局部走向（练 第 1 笔撇的骨架先沿头顶横走一段）。
  const legDirection = (side, legIndex = null) => {
    const leg = (legIndex === null ? (side === 'start' ? ctx.legs[0] : ctx.legs.at(-1)) : ctx.legs[legIndex]), c = leg?.center ?? [];
    if (c.length < 2) return null;
    const seq = side === 'start' ? c : [...c].reverse();
    const cum = [0];
    for (let i = 1; i < seq.length; i++) cum.push(cum.at(-1) + Math.hypot(seq[i][0] - seq[i - 1][0], seq[i][1] - seq[i - 1][1]));
    const total = cum.at(-1);
    const at = d => { if (d <= 0) return seq[0]; let i = 1; while (i < cum.length - 1 && cum[i] < d) i++; return seq[i]; };
    const far = Math.min(total, 120), near = Math.min(total, 30);
    return unit(sub(at(far), at(far - near < 10 ? 0 : near)));
  };
  // 指向笔画外的末端走向：本腿的走向；没有腿信息时退到端点往回 30 单位的局部走向。
  const endDir = side => { const inward = legDirection(side); return inward ? [-inward[0], -inward[1]] : unit(sub(side === 'start' ? pts[0] : pts.at(-1), pointBack(side, 30))); };;
  // 本腿末端往里 30–120 单位的走向（指向笔画内部）；腿太短就取整条腿的弦。

  for (const side of ['start', 'end']) {
    if (straightEnds[side]) { notes.push(`${side === 'start' ? '起' : '收'}端是延长线的出墨迹处，不过端帽`); continue; }
    let cap = capFor(side === 'start' ? pts[0] : pts.at(-1), endDir(side), side);
    // 起笔斜面里的细刺（纵 第 2 笔撇折）：主路径从斜面细刺的末端出发 (377,616)，沿斜面横走 57 单位才拐进笔身，端帽的射线朝错的方向找不到，
    // 中线起笔处多出一小段横走。首腿短（不到 LEG_MIN）、是曲线腿、有效测站不到六成时，从第二条腿的起点沿它的走向往外找端帽；
    // 找到（就是那条起笔斜面）就把首腿的点去掉，从端帽起笔。
    // 首腿横在笔身头上、与笔身的走向差 30° 以上时也是这种细刺，哪怕它的末端找得到一小段平边（缩 第 2 笔撇折：撇的头被切给了上一笔，
    // 区域从切口斜边起，骨架沿着切口斜边横走到右端的 19 单位平边，有效测站恰好六成，中线就先横走 60 再拐进笔身——手画是从笔身中线与切口斜边的交点起笔；
    // 赢 第 13 笔撇的骨架从头顶右侧沿着头顶边横走 25 才拐下来，同理）。
    // 以横、竖、提起笔的折笔不在此列：短的首腿就是笔名说的那一笔（赢 第 3 笔竖折的竖只有 58，D16）。
    const spur0 = ctx.legs[0], inward0 = ctx.legs.length > 1 ? legDirection('start', 1) : null;
    // 首腿的走向按它的中心点序列（从主路径起端到并入笔身）取
    const spurChord = spur0.center?.length >= 2 ? unit(sub(spur0.center.at(-1), spur0.center[0])) : null;
    const sideways = !/^(横|竖|提)/.test(ctx.name ?? '') && !!(inward0 && spurChord && dot(spurChord, inward0) < Math.cos(rad(30)));
    if ((!cap || sideways) && side === 'start' && ctx.legs.length > 1 && spur0.len < LEG_MIN && !spur0.line && spur0.valid != null && (spur0.valid < 0.6 * spur0.stationCount || sideways)) {
      const inward = inward0, o = ctx.legs[1].center?.[0];
      if (inward && o) {
        const c2 = capFor(o, [-inward[0], -inward[1]], side);
        const idx = pts.findIndex(p => Math.hypot(p[0] - o[0], p[1] - o[1]) < 2);
        if (c2 && idx > 0) { cap = c2; pts = pts.slice(idx); notes.push(`起端：首腿是起笔斜面里的细刺（${spur0.len} 单位，有效测站 ${spur0.valid}/${spur0.stationCount}${sideways ? '，横在笔身头上' : ''}），去掉它，从斜面起笔`); }
      }
    }
    if (!cap) {
      // 没有钩的钩腿（钩腿里带着笔身、钩的路径不足 15）在收端找不到钩尖：钩腿的点去掉，笔身沿它的直线走到出墨迹处
      if (side === 'end' && ctx.legs.at(-1)?.tinyHook && ctx.legs.length > 1 && ctx.legs.at(-2).line && ctx.stemEndAt >= 2) {
        const L = ctx.legs.at(-2).line, p0 = pts[ctx.stemEndAt - 1], sgn = Math.sign(dot(sub(p0, L.mu), L.d)) || 1;
        pts = [...pts.slice(0, ctx.stemEndAt), lineExit(L.mu, L.d, sgn)];
        notes.push(`收端：钩腿里没有钩，笔身沿直线走到出墨迹处 ${pts.at(-1).map(Math.round)}`);
        continue;
      }
      const lst = side === 'start' ? pts : [...pts].reverse();
      // 腿方向：本腿（起端取第一条腿、收端取最后一条腿）末端往里 30–120 单位的走向（指向笔画内部）。不能拿整条中线上末端往回 40–200 个点的弦：
      // 多腿的笔会跨进前一条腿（练 第 5 笔撇折的折收笔上翘，按撇的走向就把它当成偏枝截掉了）。
      // 「偏离腿方向的末梢」按末梢之前（往回 30–60 单位）的走向判：衬线毛刺是与笔画方向成一个折角的细刺；钩尖、收笔上翘是顺着曲线走的，不算。
      const legDir = unit(sub(pointBack(side, 60), pointBack(side, 30)));
      // 参照宽度取腿中段 60% 的中位半宽（短腿不足 20 个点时不能取固定下标，否则中位数为 undefined、圆头分支永不触发）
      const widths = lst.slice(0, 200).map(p => D(p)), refW = median(widths.slice(Math.floor(widths.length * 0.2), Math.ceil(widths.length * 0.8))), endW = D(lst[0]);
      // 提的收端本该收成尖；骨架末端却鼓成圆头（廖 第 9 笔：末梢鼓成一个 50 宽的圆头），那是末端的鼓包、不是笔身，不跟着尾巴中心线在鼓包里绕——
    // 沿笔身末端的走向走到出墨迹处（用户 2026-12-12 保存 廖 第 9 笔：到了鼓包就朝边界走）
      if (side === 'end' && /提/.test(ctx.name ?? '') && legDirs.end && endW >= 0.5 * refW) {
        pts = [...pts, lineExit(pts.at(-1), legDirs.end, 1)];
        notes.push(`收端：提的末端鼓成圆头，沿笔身走向走到出墨迹处 ${pts.at(-1).map(Math.round)}`);
        continue;
      }
      // 竖折、竖弯末腿的收笔带着脚（匜 5、匣 7：右端朝上翘的加宽，像捺脚），骨架爬进脚里、末端成了圆头——脚不算墨迹（同捺脚、提的鼓包）：
    // 去掉翘离这条腿直线的末梢，沿腿的直线走到出墨迹处（用户 2026-12-12 保存 匜 第 5 笔：沿横一路平走到右尖）
      const footLeg = side === 'end' && /^(竖折|竖弯)$/.test(ctx.name ?? '') && !ctx.legs.at(-1)?.hook ? ctx.legs.at(-1) : null;
      if (footLeg?.startLine && endW >= 0.5 * refW && legDirs.end) {
        const L = footLeg.startLine, sgn = Math.sign(dot(sub(pts.at(-1), L.mu), L.d)) || 1;
        let keep = pts.length;
        const nL = [-L.d[1], L.d[0]];   // startLine 只给 mu、d
        while (keep > 1 && Math.abs(dot(sub(pts[keep - 1], L.mu), nL)) > 6) keep--;
        const lastKept = pts[keep - 1];
        pts = [...pts.slice(0, keep), lineExit(lastKept, L.d, sgn)];
        notes.push(`收端：${ctx.name}末腿的脚不算墨迹，去掉翘进脚里的 ${pts.length - keep} 个点，沿腿的直线走到出墨迹处 ${pts.at(-1).map(Math.round)}`);
        continue;
      }
      if (endW >= 0.5 * refW) {
        // 圆头一类的末端（骨架止在圆头中心）：沿腿末端的局部走向往墨迹里行进，每 6px 量一次垂直截面取中点，
        // 下一步的方向取当前中点相对上一个中点的方向（尾巴会弯，这样能跟着尾巴的中心线走），最后一点落在出墨迹处内收 1px。
        const d = legDirs[side];
        if (d) {
          const sign = side === 'start' ? -1 : 1;
          const step = add(side === 'start' ? pts[0] : pts.at(-1), d, sign * 6);
          if (inside(step)) {
            const added = [];
            let p = side === 'start' ? pts[0] : pts.at(-1), dir = [d[0] * sign, d[1] * sign], prevW = null, grow = 0;
            const d0 = [d[0] * sign, d[1] * sign];
            for (let i = 0; i < 80; i++) {
              const q2 = add(p, dir, 6);
              if (!inside(q2)) break;
              // 截面垂直于当前走向 dir；下一步方向取当前中点相对上一个中点的方向，但不得偏离腿末端初始走向 30° 以上；弦连续两步变宽即到尾巴尖
              const nrm = [-dir[1], dir[0]], fo = rayHit(q2, nrm), fi = rayHit(q2, [-nrm[0], -nrm[1]]);
              if (!fo || !fi) break;
              const w = fo.s + fi.s;
              if (prevW !== null && w > prevW + 1) { grow++; if (grow >= 2) break; } else grow = 0;
              if (prevW === null || w <= prevW + 1) prevW = w;
              const m = add(fo.p, [-nrm[0], -nrm[1]], w / 2);
              // 撇点的点收笔处带脚（下缘先平了、末端鼓成圆头），尾巴不是笔画的弯：走向不转，沿腿末端的走向走到出墨迹处（屡 10、她 1、女 1）
              if (side === 'end' && /撇点/.test(ctx.name ?? '')) { /* 不转 */ }
              else if (Math.hypot(m[0] - p[0], m[1] - p[1]) >= 2 && dot(unit(sub(m, p)), d0) >= Math.cos(rad(30))) dir = unit(sub(m, p));
              added.push(m); p = m;
            }
            if (added.length) {
              const tip = lineExit(p, dir, 1), last = inside(add(tip, dir, -1)) ? add(tip, dir, -1) : tip;
              added.push(last);
              pts = side === 'start' ? [...added.reverse(), ...pts] : [...pts, ...added];
              notes.push(`${side === 'start' ? '起' : '收'}端是圆头：沿尾巴中心线补 ${added.length} 个点，末端 ${last.map(Math.round)}`);
            }
          }
        }
        continue;
      }
      // 没有端帽的末梢：偏离腿方向 ≥ 45° 的截掉
      let cut = 0, arc = 0;
      for (let i = 6; i < lst.length && arc < 100; i += 6) { const d = unit(sub(lst[i], lst[0])); arc = polylineLength(lst.slice(0, i + 1)); if (dot(d, legDir) >= Math.cos(rad(45))) break; cut = i; }
      if (cut) { pts = side === 'start' ? pts.slice(cut) : pts.slice(0, pts.length - cut); notes.push(`${side === 'start' ? '起' : '收'}端没有端帽，截掉偏离腿方向的末梢 ${Math.round(arc)}px`); }
      else notes.push(`${side === 'start' ? '起' : '收'}端没有端帽，保留骨架末端`);
      continue;
    }
    // 有端帽：去掉落在端帽边上的路径点，端点 = 端帽中点内移 2px。
    // 起笔一侧（撇、撇折的头顶边）不取中点，取「笔身中线沿走势反向延长与头顶边的交点」内移 2：起笔斜面是斜的，中线交点偏在一侧——
    // 练 1／练 2／乡 2／纵 2 的手画起点都在这个交点上（取中点各偏 8／6／13／9）；交点落在边链两头 15% 之外或中线与边链夹角不到 20° 时仍取中点。
    let cut = 0;
    if (side === 'start') {
      const before = pts;
      while (cut < pts.length && segDist(pts[cut], cap.C, cap.V) < cap.len / 2) cut++;
      pts = pts.slice(cut);
      // 起笔墨迹的腿：切掉端帽上的点后剩下的第一个点所在的腿（起笔斜面里的细刺即使有六七十单位长、端帽直接找得到而不被去掉，也不算笔身）
      const startLeg = ctx.legs.find(l => (l.center ?? []).some(p => p === pts[0])) ?? ctx.legs.find(l => l.len >= LEG_MIN) ?? ctx.legs[0];
      const M = axisOnCap(before, cut, startLeg?.center ?? [], cap, ctx.inside) ?? cap.M;
      pts = [M, ...pts];
      cap = {...cap, M};
    }
    else { while (cut < pts.length && segDist(pts.at(-1 - cut), cap.C, cap.V) < cap.len / 2) cut++; pts = [...pts.slice(0, pts.length - cut), cap.M]; }
    capsInfo.push({side, ...cap});
    notes.push(`${side === 'start' ? '起' : '收'}端帽 ${Math.round(cap.len)}px（${cap.C.map(Math.round)}→${cap.V.map(Math.round)}），去掉 ${cut} 个路径点，端点 ${cap.M.map(Math.round)}`);
  }
  return {points: pts, caps: capsInfo};
}

// ---------- 区域鼓包见证 ----------
// 剖面：每条腿的有效测站（位置、法向、两侧边点、是否在续段里）、端帽长度与产物中线。outlineMedian 返回它，缓存里随中线一起走。
function buildProfile(legProfiles, caps, out) {
  const r1 = v => Math.round(v * 10) / 10;
  return {
    legs: legProfiles.map((leg, j) => ({index: j + 1, len: Math.round(leg.len), straight: leg.straight, hook: leg.hook,
      stations: leg.stations.map(s => ({i: s.i, p: s.p.map(r1), n: s.n.map(v => Math.round(v * 1000) / 1000), outer: s.outer.map(Math.round), inner: s.inner.map(Math.round), run: s.run}))})),
    caps: (caps ?? []).map(c => ({side: c.side, len: Math.round(c.len)})),
    out,
  };
}

function nearestOnPolyline(p, line) {
  let best = line[0], bestD = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l2)) : 0;
    const q = [a[0] + ex * t, a[1] + ey * t], d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < bestD) { bestD = d; best = q; }
  }
  return best;
}

const medianOrNull = arr => arr.length ? median(arr) : null;

// 候选的 stroke_witness：每笔按剖面算好的见证（判定要用的部分：鼓包、短腿；带与热区不进候选）；模块算不出中线的笔记证据不足；
// 没有轮廓或中线的笔为 null。判定前按当前轮廓重算（缓存命中时零成本）——拓扑修复、修桥改了区域，生成时算的会过期。
export function strokeWitnessFor(strokes, medians, sequence) {
  return (strokes ?? []).map((strokePath, i) => {
    const old = medians?.[i];
    if (!strokePath || !old?.length) return null;
    const measured = outlineMedianForStroke(strokePath, sequence?.[i]?.[0], old);
    return measured.line ? {bulges: measured.witness.bulges, short: measured.witness.short.map(({leg, reason}) => ({leg, reason}))} : {insufficient: measured.reason};
  });
}

// 见证：对每条腿，在笔身内部（续段跨度内，再去掉端帽与腿交界的留边）的测站上，以产物中线为参考量单侧半宽；应有宽度直线腿取全腿内部的中位、
// 曲线腿取前后各 BULGE_WINDOW 的运行中位。某一侧升起超过 BULGE_RATIO 倍、且在内部范围结束前回落到 BULGE_SETTLE 倍以内的，是一个鼓包——
// 别笔的墨被切给了这一笔（升到末端不回落的是衬线一类的加宽，不算）。
// 返回 {bulges, short, band, hot}：band 是整笔按测站边点连成的带（鼓包处裁平到 SETTLE 倍），hot 是每个鼓包超出带的那块多边形，页面照着画。
export function regionBulgeWitness(profile) {
  if (!profile?.out?.length || !profile.legs?.length) return null;
  const bulges = [], short = [], hot = [], band = {outer: [], inner: []};
  for (const leg of profile.legs) {
    const r = witnessLeg(leg, profile);
    bulges.push(...r.bulges); short.push(...r.short.map(({leg, reason}) => ({leg, reason}))); hot.push(...r.hot);
    band.outer.push(...r.outer); band.inner.push(...r.inner);
  }  return {bulges, short, band: {outer: band.outer.flat(), inner: band.inner.flat()}, hot};
}

// 短腿记明：{leg, reason}；跳过的腿只进带
function witnessLeg(leg, profile) {
  const S = leg.stations, none = {bulges: [], short: [], hot: []};
  const measured = {outer: S.map(s => s.outer), inner: S.map(s => s.inner)};
  // 钩腿整条就是与竖腿的交接块（厚角块），不量；有效测站太少的腿也不量。两者都只进带、记明
  const skip = leg.hook ? '钩腿' : S.length < BULGE_MIN_STATIONS ? '有效测站不足' : null;
  if (skip) return {...none, short: [{leg: leg.index, stations: S.length, reason: skip}], ...measured};
  const along = [0];
  for (let k = 1; k < S.length; k++) along.push(along[k - 1] + Math.hypot(S[k].p[0] - S[k - 1].p[0], S[k].p[1] - S[k - 1].p[1]));
  const total = along.at(-1) || 1;
  const width = s => Math.hypot(s.outer[0] - s.inner[0], s.outer[1] - s.inner[1]);
  const runW = S.filter(s => s.run).map(width), w0 = medianOrNull(runW.length ? runW : S.map(width)) || 1;
  const runAt = S.map((s, k) => s.run ? along[k] : null).filter(v => v != null);
  // 以产物中线为参考量两侧半宽（直线腿是拟合直线、曲线腿是平滑过的中心线；一侧鼓出时中线不跟着走，所以用中线而不是测站中点做参考）
  const ref = S.map(s => nearestOnPolyline(s.p, profile.out));
  const H = {outer: [], inner: []};
  for (const [sideName, sign] of [['outer', 1], ['inner', -1]]) H[sideName] = S.map((s, k) => sign * ((s[sideName][0] - ref[k][0]) * s.n[0] + (s[sideName][1] - ref[k][1]) * s.n[1]));
  // 笔身内部：从两端起，两侧半宽都回到笔身 1.3 倍以内的第一站再留一个笔宽（起笔头、收笔衬线的影响比端帽链长）；续段跨度与端帽范围也作下限
  // 端帽范围按端帽链全长计（撇、点的起笔头是斜面，中线起点就在头顶边上，整个头都是端帽区；横的端边只有三四十）
  const capLen = side => profile.caps.find(c => c.side === side)?.len ?? 0;
  const first = leg.index === 1, last = leg.index === profile.legs.length;
  // 应有宽度（基线）：直线腿取中位（全局，或内部范围内的），曲线腿取前后各 BULGE_WINDOW 的运行中位（收尖是渐变的，全局中位在根部永远「没收住」）
  const window = Math.max(2, Math.round(S.length * BULGE_WINDOW));
  // 直线腿的应有半宽取「笔身站」（宽度不超过全体 20 分位的 1.25 倍 + 4）的中位，不用全体／内部的中位：短横收笔的鳞（衬线）能占到六成测站，
  // 中位被抬高一倍多，衬线在末端前二三十单位处斜着回到笔身宽时就算「回到了基线以内」，横自己的鳞被报成鼓包（绽 第 9 笔：基线 35 对笔身 15，
  // 峰 73）。按笔身站取，衬线到末端都不回落，正是「衬线升到末端不回落，不算」。
  const widths = S.map(width).sort((a, b) => a - b), q20 = widths.length ? widths[Math.floor(widths.length * 0.2)] : 0;
  const bandSt = S.map(s => width(s) <= q20 * 1.25 + 4);
  const baseline = (h, mask) => S.map((_, k) => {
    if (!mask[k]) return null;
    const body = leg.straight ? h.filter((_, j) => bandSt[j]) : [];
    const m = leg.straight && body.length >= 3 ? median(body) : medianOrNull(leg.straight ? h.filter((_, j) => mask[j]) : h.filter((_, j) => mask[j] && Math.abs(j - k) <= window));
    return m != null && m > 0 ? m : null;
  });
  const all = S.map(() => true), baseAll = {outer: baseline(H.outer, all), inner: baseline(H.inner, all)};
  const settled = S.map((_, k) => baseAll.outer[k] != null && baseAll.inner[k] != null && Math.abs(H.outer[k]) <= BULGE_SETTLE * baseAll.outer[k] && Math.abs(H.inner[k]) <= BULGE_SETTLE * baseAll.inner[k]);
  const firstSettled = settled.indexOf(true), lastSettled = settled.lastIndexOf(true);
  let startMargin = Math.max(runAt.length ? runAt[0] : 0, firstSettled >= 0 ? along[firstSettled] : 0, (first ? capLen('start') : 0) + BULGE_MARGIN * w0);
  let endMargin = Math.max(runAt.length ? total - runAt.at(-1) : 0, lastSettled >= 0 ? total - along[lastSettled] : 0, (last ? capLen('end') : 0) + BULGE_MARGIN * w0);
  // 横的收笔衬线（鳞）与折角的肩：横腿端部的上缘单侧鼓起，端点前不到一个笔宽处斜着回到笔身宽，按「回到基线以内」算它在内部就回落了，
  // 横自己的鳞会被报成鼓包（绽 第 9 笔的鳞：峰 73 对笔身 15，末端前 32 单位处回到 43；暝 第 6 笔横钩的横腿接钩处同理）。
  // 横腿两头贴着端点的这种单侧加宽不算笔身内部：离端点不到 BULGE_SERIF_NEAR 个笔宽处起、总长不到 BULGE_SERIF_LEN 个笔宽。
  const chordLen = Math.hypot(S.at(-1).p[0] - S[0].p[0], S.at(-1).p[1] - S[0].p[1]) || 1;
  const horizontal = leg.straight && Math.abs(S.at(-1).p[1] - S[0].p[1]) / chordLen <= 0.09;
  if (horizontal) {
    const meanY = side => S.reduce((t, s) => t + s[side][1], 0) / S.length;
    const up = meanY('inner') > meanY('outer') ? 'inner' : 'outer', hUp = H[up], baseUp = baseAll[up];
    const risen = k => k >= 0 && k < S.length && baseUp[k] != null && Math.abs(hUp[k]) > BULGE_SETTLE * baseUp[k];
    const serifMargin = fromEnd => {
      const dir = fromEnd ? -1 : 1, dist = k => fromEnd ? total - along[k] : along[k];
      let k = fromEnd ? S.length - 1 : 0;
      while (k >= 0 && k < S.length && dist(k) <= BULGE_SERIF_NEAR * w0 && !risen(k)) k += dir;
      if (!risen(k) || dist(k) > BULGE_SERIF_NEAR * w0) return 0;
      let j = k; while (risen(j + dir)) j += dir;
      return dist(j) <= BULGE_SERIF_LEN * w0 ? dist(j) : 0;
    };
    startMargin = Math.max(startMargin, serifMargin(false)); endMargin = Math.max(endMargin, serifMargin(true));
  }
  const interior = S.map((_, k) => along[k] >= startMargin && along[k] <= total - endMargin);
  const lastInterior = interior.lastIndexOf(true);
  if (lastInterior - interior.indexOf(true) < 2) return {...none, short: [{leg: leg.index, stations: S.length, reason: '笔身内部测站不足'}], ...measured};
  const spacing = k => k < S.length - 1 ? along[k + 1] - along[k] : along[k] - along[k - 1];
  const clip = {outer: S.map(() => null), inner: S.map(() => null)};
  const bulges = [], hot = [];
  for (const [sideName, sign] of [['outer', 1], ['inner', -1]]) {
    const edges = measured[sideName], h = H[sideName], base = baseline(h, interior);
    let k = 0;
    while (k <= lastInterior) {
      if (base[k] == null || h[k] <= base[k] * BULGE_SETTLE) { k++; continue; }
      let j = k, peak = k;
      while (j <= lastInterior && base[j] != null && h[j] > base[j] * BULGE_SETTLE) { if (h[j] > h[peak]) peak = j; j++; }
      if (j <= lastInterior && h[peak] > base[peak] * BULGE_RATIO) {
        let area = 0;
        for (let t = k; t < j; t++) { area += Math.max(0, h[t] - base[t] * BULGE_SETTLE) * spacing(t); clip[sideName][t] = base[t] * BULGE_SETTLE; }
        if (area >= BULGE_MIN_AREA) {
          bulges.push({leg: leg.index, s: Math.round(along[peak] / total * 100), side: dirName(sign > 0 ? S[peak].n : [-S[peak].n[0], -S[peak].n[1]]), h: Math.round(h[peak]), base: Math.round(base[peak]), area: Math.round(area)});
          const outside = [], inside = [];
          for (let t = k; t <= j; t++) {
            const c = clip[sideName][t] ?? base[Math.min(t, j - 1)] * BULGE_SETTLE;
            outside.push(edges[t]);
            inside.push([ref[t][0] + sign * c * S[t].n[0], ref[t][1] + sign * c * S[t].n[1]].map(Math.round));
          }
          hot.push([...outside, ...inside.reverse()].flat());
        }
      }
      k = j;
    }
  }
  return {bulges, short: [], hot,
    // 带只给页面叠加用：隔站抽样（测站间距 6 单位，抽后 12），首末站保留
    outer: everyOther(S.map((s, k) => clip.outer[k] != null ? [ref[k][0] + clip.outer[k] * S[k].n[0], ref[k][1] + clip.outer[k] * S[k].n[1]].map(Math.round) : s.outer)),
    inner: everyOther(S.map((s, k) => clip.inner[k] != null ? [ref[k][0] - clip.inner[k] * S[k].n[0], ref[k][1] - clip.inner[k] * S[k].n[1]].map(Math.round) : s.inner))};
}

const everyOther = pts => pts.filter((_, k) => k % 2 === 0 || k === pts.length - 1).flat();

const dirName = n => Math.abs(n[1]) >= Math.abs(n[0]) ? (n[1] > 0 ? '上侧' : '下侧') : (n[0] > 0 ? '右侧' : '左侧');

// ---------- 生成端接入用的量法（带门禁与缓存） ----------
// 给生成器与模板对应用：按笔名量出该笔中线并过门禁——按像素覆盖收点（阈值 MEDIAN_PIXEL_COVERAGE，与定稿时同口径）后每个点仍须达标、
// 无空笔、长度是原中线 old 的 0.7–1.3 倍；不通过返回 {line: null, reason}，调用方沿用原中线并记原因。
// 没给笔名时按 old 的起笔点定向（模板对应处只拿它来与模板中线比较：模板中线来自已验收产物或别的生成结果，都是同一套规则，
// 而 extract() 的追踪中线是老规则，两种中线直接比 cloudCost 会对不上——extract() 在桥搜索里跑成百上千次，不能在那里重算）。
// 结果按（笔名、轮廓路径、原中线长度）缓存：一次 generate() 里 generateOnce 会跑多遍（恢复、守卫的试切），同一笔的路径反复出现。
const MEDIAN_LENGTH_RATIO = [0.7, 1.3];
const MEDIAN_LENGTH_SLACK = 40;    // 短笔的绝对余量（单位）：点的圆头尾巴沿中心线多走二三十单位是规则本身，不能按比例卡
const OUTLINE_MEDIAN_CACHE = new Map();
export function outlineMedianForStroke(path, feature = null, old) {
  const key = `${feature}\u0000${path}\u0000${Math.round(polylineLength(old))}`, hit = OUTLINE_MEDIAN_CACHE.get(key);
  if (hit) return hit;
  const answer = measureWithGate(path, feature, old);
  if (OUTLINE_MEDIAN_CACHE.size >= 4000) OUTLINE_MEDIAN_CACHE.clear();
  OUTLINE_MEDIAN_CACHE.set(key, answer);
  return answer;
}
function measureWithGate(path, feature, old) {
  let res;
  try { res = outlineMedian(path, feature, feature ? {} : {direction: {start: old[0]}}); }
  catch (error) { return {line: null, reason: `算不出：${error.message}`}; }
  if (!res.points) return {line: null, reason: `算不出：${res.notes.at(-1) ?? ''}`};
  let line = res.points;
  // 提的起笔瓣绕一圈加的长度不算在长度比里（资 第 2 笔：绕一圈多了 280，原中线 509）；原中线若已带着这一圈（刷新过的产物），下限也按同样长度放宽
  const oldLength = polylineLength(old), length = polylineLength(line) - (res.detour ?? 0), reported = polylineLength(line), detour = res.detour ?? 0;
  // 按笔身中线走出来的（区域里并进了别笔墨、原中线连那块墨一起描了：中 1、史 1 的竖连着口的两截横，原中线 950、笔身 443）：下限放宽到 0.35——
  // 这条线就是按笔名取的笔身，不是量漏了；上限照旧
  // 端头落在十字交叉块里、从块的内侧边起（止）的也一样放宽（瀣 5：原中线连着那根竖描了 295，笔身 134）
  const bodyLine = res.notes.some(n => n.startsWith('主路径盖不住笔身') || n.includes('落在十字交叉块里'));
  const low = bodyLine ? Math.min(0.35, MEDIAN_LENGTH_RATIO[0]) : MEDIAN_LENGTH_RATIO[0];
  if (length < oldLength * low - MEDIAN_LENGTH_SLACK - detour || length > oldLength * MEDIAN_LENGTH_RATIO[1] + MEDIAN_LENGTH_SLACK) return {line: null, reason: `长度 ${Math.round(reported)} 是原中线 ${Math.round(oldLength)} 的 ${(length / oldLength).toFixed(2)} 倍`};
  let coverage;
  try { coverage = strokeCoverage(path); } catch { return {line: null, reason: '路径上游解析不支持，无法按像素覆盖核对'}; }
  const settled = q => [[3, 0], [-3, 0], [0, 3], [0, -3], [2, 2], [-2, 2], [2, -2], [-2, -2]].every(d => coverage(q[0] + d[0], q[1] + d[1]) >= MEDIAN_PIXEL_COVERAGE);
  const pulled = pullMedianByCoverage(line, coverage, settled, {});
  if (pulled) line = pulled.line;
  if (line.length < 2) return {line: null, reason: '收点后不足两点'};
  // 退化的中线（各点重合、总长不足 20 单位）：名形旗标等消费方会按固定偏移取点，长度为零的重采样只剩一个点
  if (polylineLength(line) < 20) return {line: null, reason: `中线退化（总长 ${Math.round(polylineLength(line))}）`};
  if (line.some(p => coverage(p[0], p[1]) < MEDIAN_PIXEL_COVERAGE)) return {line: null, reason: '按像素覆盖收点后仍有采样点所在像素覆盖不足'};
  // 剖面以收点后的最终中线为参考；见证跟着算一次，随缓存走
  const profile = {...res.profile, out: line};
  return {line, reason: null, profile, witness: regionBulgeWitness(profile)};
}

// 页面叠加用的带与热区：按候选的轮廓与中线从缓存的剖面取（候选只存判定结果）。
export function witnessBandsFor(strokes, medians, sequence) {
  return (strokes ?? []).map((strokePath, i) => {
    const old = medians?.[i];
    if (!strokePath || !old?.length) return null;
    const measured = outlineMedianForStroke(strokePath, sequence?.[i]?.[0], old);
    return measured.line ? {outer: measured.witness.band.outer, inner: measured.witness.band.inner, hot: measured.witness.hot} : null;
  });
}

// ---------- 中线画板用的轮廓信息 ----------
// 外缘规则与量测站同一张方向表（outerSide）：轮廓顶点按最近的中线点归类，落在该侧的连续顶点段就是外缘。
export function outerEdgeByRule(rings, median) {
  const dense = [];
  for (let i = 1; i < median.length; i++) for (let t = 0; t < 1; t += 0.1) dense.push([median[i - 1][0] + (median[i][0] - median[i - 1][0]) * t, median[i - 1][1] + (median[i][1] - median[i - 1][1]) * t, median[i][0] - median[i - 1][0], median[i][1] - median[i - 1][1]]);
  if (median.length > 1) dense.push([...median.at(-1), median.at(-1)[0] - median.at(-2)[0], median.at(-1)[1] - median.at(-2)[1]]);
  if (!dense.length) return [];
  // 把中线按折角（前后 20px 弦夹角 > 60°）切成若干腿，每个点取所在腿的整体走向
  const total = dense.length, spacing = polylineLength(median) / Math.max(1, total - 1), half = Math.max(1, Math.round(20 / spacing));
  const dir = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const cuts = [0];
  for (let i = half; i < total - half; i++) { const u = dir(dense[i - half], dense[i]), v = dir(dense[i], dense[i + half]); if (u[0] * v[0] + u[1] * v[1] < Math.cos(rad(60)) && i - cuts.at(-1) > half) cuts.push(i); }
  cuts.push(total - 1);
  // 短腿（< 80px，收笔上翘一类的末梢）沿用它前面那条长腿的走向
  const legs = [];
  for (let c = 0; c + 1 < cuts.length; c++) {
    const a = dense[cuts[c]], b = dense[cuts[c + 1]];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const len = polylineLength(dense.slice(cuts[c], cuts[c + 1] + 1));
    if (Math.hypot(dx, dy) < 10) { const i = cuts[c], d = dir(dense[Math.max(0, i - half)], dense[Math.min(total - 1, i + half)]); dx = d[0]; dy = d[1]; }
    legs.push({from: cuts[c], to: cuts[c + 1], dx, dy, len});
  }
  for (let c = 0; c < legs.length; c++) {
    if (legs[c].len < 80 && legs.length > 1) { const ref = legs[c - 1]?.len >= 80 ? legs[c - 1] : legs[c + 1]; if (ref) { legs[c].dx = ref.dx; legs[c].dy = ref.dy; } }
    for (let i = legs[c].from; i <= legs[c].to; i++) { dense[i][2] = legs[c].dx; dense[i][3] = legs[c].dy; }
  }
  const runs = [];
  for (const ring of rings.slice().sort((a, b) => b.length - a.length).slice(0, 1)) {
    const flags = ring.map(v => {
      let best = null;
      for (const d of dense) { const dist = Math.hypot(v[0] - d[0], v[1] - d[1]); if (!best || dist < best.dist) best = {dist, d}; }
      const c = outerSide([best.d[2], best.d[3]]);
      return (v[0] - best.d[0]) * c[0] + (v[1] - best.d[1]) * c[1] > 0;
    });
    // 起点取一个不在外缘上的顶点，避免首尾断开
    const start = flags.findIndex(f => !f) >= 0 ? flags.findIndex(f => !f) : 0;
    let cur = [];
    for (let k = 0; k < ring.length; k++) { const i = (start + k) % ring.length; if (flags[i]) cur.push(ring[i]); else if (cur.length) { runs.push(cur); cur = []; } }
    if (cur.length) runs.push(cur);
  }
  return runs;
}

// 画板数据：该笔的环（取到 0.1）、平直段、外缘段（按上面规则，以 median 归类）、正方形视框（屏幕 y = 900 − 字形 y）。
export function strokeOutlineInfo(strokePath, median, {pad = 30} = {}) {
  const rings = typeof strokePath === 'string' ? pathToRings(strokePath) : strokePath;
  const round = p => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];
  const all = rings.flat();
  const bx0 = Math.min(...all.map(p => p[0])), bx1 = Math.max(...all.map(p => p[0])), by0 = Math.min(...all.map(p => p[1])), by1 = Math.max(...all.map(p => p[1]));
  const side = Math.max(bx1 - bx0, by1 - by0) + 2 * pad, cx = (bx0 + bx1) / 2, cy = 900 - (by0 + by1) / 2;
  const viewBox = [cx - side / 2, cy - side / 2, side, side].map(v => +v.toFixed(1));
  return {
    rings: rings.map(r => r.map(round)),
    straight: (rings.straight ?? []).map(([ri, a0, a1]) => ({ring: ri, from: a0, to: a1, points: rings[ri].slice(a0, a1 + 1).map(round)})),
    outer: (median?.length > 1 ? outerEdgeByRule(rings, median) : []).map(r => r.map(round)),
    viewBox,
  };
}
