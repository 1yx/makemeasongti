// 交叉带与端切证据（OpenSpec recover-crossing-bands-before-stroke-matching）。
// 一条原生切刀两侧的墨迹形态决定它在交点里的角色：
//   - 带侧切（band）：两侧垂直延伸都长，沿切刀方向的延续只在一侧——它是被穿过笔画的一条侧边（横×竖 交叉带里贴着竖缘的那条）；
//   - 端切（terminal）：一侧沿切刀方向延续、垂直延伸只有横带的厚度，另一侧垂直延伸长——这是终止笔画的端头（竖底平、横端、撇颈）；
//   - 其它：折角切刀（两侧都不延续）、沿笔画边缘的切刀（两侧都延续）等，不动。
// 两条带侧切按同一横带的上下缘配对，补上沿上下缘的连接桥，横与穿过的笔画就在带内各自连续并重叠；
// 补桥前后都用带外四臂（横的左右臂、穿过笔画的上下臂）和带内墨迹验证，只有 T 口或折角的地方不补。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {distance, bridgeKey} from './shared.mjs';
import {BLOCKING} from './acceptance-judgment.mjs';
import {coveredBy} from './crossing-rectangle.mjs';
import {endpointsFor} from '../bridge-core.mjs';

// 恢复模式：交叉带补全、端切保护、名形矛盾罚分、衬体切法与起笔修正在这个开关打开时才生效。
// 生成器先按原流程跑一遍；结果笔数不对、提取出错、有交叉带没贯通、端切被搜索／模板删掉、或接点处有楔形／衬体该重判时，
// 再打开开关重跑一遍，两遍里取逐笔与整字都合格的那一个（已验收字的原路径结果不被改动）。
export const recoveryMode = {on: false};

class BoundedCache extends Map {
  constructor(limit) { super(); this.limit = limit; }
  set(key, value) {
    if (this.size >= this.limit && !this.has(key)) this.delete(this.keys().next().value);
    return super.set(key, value);
  }
}
const cache = new BoundedCache(128);
const keyOf = input => input.path;
function geometryOf(input) {
  const key = keyOf(input);
  if (!cache.has(key)) cache.set(key, tool.svg.convertSVGPathToPaths(input.path).map(p => tool.svg.getPolygonApproximation(p, 8)));
  return cache.get(key);
}
const inside = (polygons, p) => polygons.filter(poly => tool.svg.polygonContainsPoint(poly, p)).length % 2 === 1;
// 从 from 沿 dir 每 2 单位走一步，返回墨迹连续延伸的距离（上限 limit）。
function inkDepth(polygons, from, dir, limit = 400) {
  let d = 2;
  while (d <= limit && inside(polygons, [from[0] + dir[0] * d, from[1] + dir[1] * d])) d += 2;
  return d - 2;
}
// 轮廓顶点的凹凸：沿路径走到 V 再离开，转角内侧的一点 V+ε·(−来向+去向) 有墨是凸角，无墨是凹角（缺口）。
function cornersOf(input) {
  const key = 'corners:' + keyOf(input);
  if (!cache.has(key)) {
    const map = new Map();
    const polygons = geometryOf(input);
    for (const sub of tool.svg.convertSVGPathToPaths(input.path)) for (let i = 0; i < sub.length; i++) {
      const e1 = sub[i], e2 = sub[(i + 1) % sub.length];
      if (Math.hypot(e1.end[0] - e2.start[0], e1.end[1] - e2.start[1]) > 0.01) continue;
      const d1 = [e1.end[0] - e1.start[0], e1.end[1] - e1.start[1]], d2 = [e2.end[0] - e2.start[0], e2.end[1] - e2.start[1]];
      const L1 = Math.hypot(...d1) || 1, L2 = Math.hypot(...d2) || 1;
      const bis = [-d1[0] / L1 + d2[0] / L2, -d1[1] / L1 + d2[1] / L2], L = Math.hypot(...bis) || 1;
      const probe = [e1.end[0] + bis[0] / L * 4, e1.end[1] + bis[1] / L * 4];
      map.set(e1.end.map(v => v.toFixed(3)).join(','), !inside(polygons, probe));
    }
    cache.set(key, map);
  }
  return cache.get(key);
}
export const isConcave = (input, point) => cornersOf(input).get(point.map(v => v.toFixed(3)).join(',')) === true;

// 切刀两侧的墨迹形态：垂直延伸深度（法向 ±30° 扇面内取最大，斜笔的侧切也能量到横臂），
// 沿切刀方向越过两端 12 单位、偏向该侧 6 单位处是否有墨（parallel），以及从两端沿切刀方向在该侧能走多远（continuation）。
const analysisCache = new BoundedCache(2048);
export function analyzeCut(input, bridge) {
  const [a, b] = bridge, length = distance(a, b);
  if (!(length >= 4)) return null;
  const key = bridgeKey(bridge) + '@' + keyOf(input);
  if (analysisCache.has(key)) return analysisCache.get(key);
  const polygons = geometryOf(input);
  const u = [(b[0] - a[0]) / length, (b[1] - a[1]) / length], n = [-u[1], u[0]];
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const rotate = (d, deg) => { const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); return [d[0] * c - d[1] * s, d[0] * s + d[1] * c]; };
  const depth = s => Math.max(...[-30, -20, -10, 0, 10, 20, 30].map(deg => inkDepth(polygons, [mid[0] + n[0] * s * 1.5, mid[1] + n[1] * s * 1.5], rotate([n[0] * s, n[1] * s], deg))));
  const at = (p, d, s) => [p[0] + d[0] * 12 + n[0] * s * 6, p[1] + d[1] * 12 + n[1] * s * 6];
  const parallel = s => inside(polygons, at(a, [-u[0], -u[1]], s)) && inside(polygons, at(b, u, s));
  const continuation = s => ({a: parallel(s) ? 12 + inkDepth(polygons, at(a, [-u[0], -u[1]], s), [-u[0], -u[1]]) : 0, b: parallel(s) ? 12 + inkDepth(polygons, at(b, u, s), u) : 0});
  const analysis = {bridge, length, u, n, mid, concave: bridge.map(p => isConcave(input, p)), depth: {plus: depth(1), minus: depth(-1)}, parallel: {plus: parallel(1), minus: parallel(-1)}, continuation: {plus: continuation(1), minus: continuation(-1)}};
  analysisCache.set(key, analysis);
  return analysis;
}

// 「深」：越过了另一条笔画的另一边仍在墨里（横臂、笔身）。
const deep = (d, length) => d >= Math.max(100, length * 1.5);

// 切刀在交点里的角色。bandSide／strokeSide 是 n 的符号（+1／−1）。两侧中只有一侧沿切刀方向延续（parallel）：
//   延续侧本身很深（穿过它的另一边还是墨：横臂接在竖的另一侧）→ 它是穿过的笔画，这是横带的一条侧切（band）；
//   延续侧只有一条笔画的厚度、另一侧很深 → 延续侧是横带，另一侧是终止笔身，这是端切（terminal）。
export function classifyCut(analysis) {
  if (!analysis) return {kind: 'other'};
  const {depth, parallel, length, concave, continuation} = analysis;
  if (parallel.plus === parallel.minus) return {kind: 'other'};
  const cont = parallel.plus ? 1 : -1, other = -cont;
  const contDepth = cont > 0 ? depth.plus : depth.minus, otherDepth = cont > 0 ? depth.minus : depth.plus;
  if (deep(contDepth, length)) return {kind: 'band', bandSide: other, crossSide: cont};
  const run = cont > 0 ? continuation.plus : continuation.minus;
  // 端切：终止笔身比切刀长得多，两侧端点都是凹角，被接的笔画在两端都还延续（拐角的衬线块只伸出十几单位，不算）。
  if (concave.every(Boolean) && otherDepth >= Math.max(100, length * 2) && contDepth >= 8 && Math.min(run.a, run.b) >= 40) return {kind: 'terminal', strokeSide: other, bandSide: cont};
  return {kind: 'other'};
}

// 配对两条带侧切：同一横带（两端分别对齐、宽 20–160）、带侧法向背向、切刀方向与带的厚度方向一致，
// 带外四臂（横的左右臂、穿过笔画的上下臂）与带中心都有墨。返回连接桥与验证探测点。
function pairBand(input, A, B) {
  const nA = [A.n[0] * A.bandSide, A.n[1] * A.bandSide], nB = [B.n[0] * B.bandSide, B.n[1] * B.bandSide];
  // 两侧切刀的「带侧」背向（带在两者之间），且彼此平行。
  if (nA[0] * nB[0] + nA[1] * nB[1] > -0.9) return null;
  if (Math.abs(A.u[0] * B.u[0] + A.u[1] * B.u[1]) < 0.85) return null;
  const toward = [B.mid[0] - A.mid[0], B.mid[1] - A.mid[1]];
  if (toward[0] * nA[0] + toward[1] * nA[1] >= 0) return null;
  const width = distance(A.mid, B.mid);
  if (width < 20 || width > 160) return null;
  const v = [toward[0] / width, toward[1] / width], t = [-v[1], v[0]];
  // 切刀沿带的厚度方向（斜笔的侧切允许偏 30°）。
  if (Math.abs(A.u[0] * t[0] + A.u[1] * t[1]) < 0.85) return null;
  // 端点按沿厚度方向的投影分「上缘／下缘」，两桥的上缘、下缘各自对齐。
  const proj = p => p[0] * t[0] + p[1] * t[1];
  const [aBot, aTop] = [...A.bridge].sort((p, q) => proj(p) - proj(q)), [bBot, bTop] = [...B.bridge].sort((p, q) => proj(p) - proj(q));
  const hA = proj(aTop) - proj(aBot), hB = proj(bTop) - proj(bBot), height = (hA + hB) / 2;
  const tol = Math.max(6, 0.25 * height);
  if (Math.abs(proj(aTop) - proj(bTop)) > tol || Math.abs(proj(aBot) - proj(bBot)) > tol || Math.abs(hA - hB) > tol) return null;
  const center = [(A.mid[0] + B.mid[0]) / 2, (A.mid[1] + B.mid[1]) / 2];
  const shift = (p, d, s) => [p[0] + d[0] * s, p[1] + d[1] * s];
  // 四臂在带外：横臂沿带方向越过两条侧切、穿过笔画的臂沿厚度方向越过带的上下缘。
  const arm = Math.sign(A.u[0] * t[0] + A.u[1] * t[1]);
  const probes = {center, left: shift(center, v, -(width / 2 + 14)), right: shift(center, v, width / 2 + 14), above: shift(center, t, (height / 2 + 14) * arm), below: shift(center, t, -(height / 2 + 14) * arm)};
  const polygons = geometryOf(input);
  if (!Object.values(probes).every(p => inside(polygons, p))) return null;
  return {cuts: [A.bridge, B.bridge], connectors: [[aBot, bBot], [aTop, bTop]], probes, width, height};
}

// 两条切刀已被现有桥（直接或经一条桥）连起来时，它们之间已是闭合面（交叉菱形、完整的矩形），不再补连接桥。
function connectedThrough(bridges, A, B) {
  const key = bridgeKey, ends = b => b.map(p => p.join(','));
  const [a1, a2] = ends(A.bridge), [b1, b2] = ends(B.bridge);
  const touches = (bridge, p, q) => { const e = ends(bridge); return e.includes(p) && e.includes(q); };
  const other = bridges.filter(b => key(b) !== key(A.bridge) && key(b) !== key(B.bridge));
  if ([a1,a2].every(p => other.some(b => touches(b,p,b1) || touches(b,p,b2)))) return true;
  for (const p of [a1, a2]) for (const q of [b1, b2]) {
    const viaP = other.filter(b => ends(b).includes(p)), viaQ = other.filter(b => ends(b).includes(q));
    if (viaP.some(b1 => viaQ.some(b2 => key(b1) !== key(b2) && ends(b1).some(x => x !== p && x !== q && ends(b2).includes(x))))) return true;
  }
  return false;
}

export function proposeCrossingBands(input, bridges, {slantedFrame = false} = {}) {
  const sides = bridges.map(b => ({a: analyzeCut(input, b), c: null})).filter(x => x.a);
  for (const x of sides) x.c = classifyCut(x.a);
  const candidates = sides.filter(x => x.c.kind === 'band');
  const pairs = [];
  for (let i = 0; i < candidates.length; i++) for (let j = i + 1; j < candidates.length; j++) {
    const band = pairBand(input, {...candidates[i].a, bandSide: candidates[i].c.bandSide}, {...candidates[j].a, bandSide: candidates[j].c.bandSide});
    if (band && !connectedThrough(bridges, candidates[i].a, candidates[j].a)) pairs.push(band);
  }
  // 斜撇侧缘与横带法线夹角较大时，直接核对上下两条水平墨边。
  // 四个端点各自向带外延伸，且两侧沿同一斜率贯穿。
  const slanted=slantedFrame ? bridges.map(b=>[...b].sort((a,b)=>b[1]-a[1])).filter(([p,q])=>{
    const h=p[1]-q[1],dx=Math.abs(p[0]-q[0]);
    return h>=18&&h<=65&&dx>h*0.65&&dx<h*2;
  }) : [];
  if(slanted.length>=2){
    const edges=tool.svg.convertSVGPathToPaths(input.path).flat().filter(e=>!e.control&&Math.abs(e.start[1]-e.end[1])<0.1);
    const extendsTo=(p,sign)=>edges.some(e=>[e.start,e.end].some((v,k)=>distance(v,p)<0.1&&
      sign*((k?e.start:e.end)[0]-v[0])>32));
    for(const a of slanted)for(const b of slanted){
      const [lt,lb]=a,[rt,rb]=b,h=lt[1]-lb[1],w=rt[0]-lt[0];
      if(w<24||w>145||Math.abs(lt[1]-rt[1])>1||Math.abs(lb[1]-rb[1])>1||
         Math.abs((rb[0]-lb[0])-w)>6||!extendsTo(lt,-1)||!extendsTo(lb,-1)||!extendsTo(rt,1)||!extendsTo(rb,1))continue;
      const mid=(p,q)=>p.map((v,i)=>(v+q[i])/2);
      const top=mid(lt,rt),bottom=mid(lb,rb),center=mid(top,bottom),dx=(top[0]-bottom[0])/h;
      const probes={center,left:[center[0]-w/2-16,center[1]],right:[center[0]+w/2+16,center[1]],
        above:[top[0]+16*dx,top[1]+16],below:[bottom[0]-16*dx,bottom[1]-16]};
      if(!Object.values(probes).every(p=>inside(geometryOf(input),p)))continue;
      pairs.push({cuts:[a,b],connectors:[[lt,rt],[lb,rb]],probes,width:w,height:h});
    }
  }
  pairs.sort((a, b) => a.width - b.width);
  const used = new Set(), bands = [], added = [];
  for (const band of pairs) {
    const keys = band.cuts.map(bridgeKey);
    if (keys.some(k => used.has(k))) continue;
    keys.forEach(k => used.add(k));
    band.connectors = band.connectors.filter(c => !coveredBy(bridges, ...c) && !coveredBy(added, ...c));
    bands.push(band);
    added.push(...band.connectors);
  }
  return {bands, added};
}

// 有轮廓证据的端切（竖底平、横端、撇颈一类）：桥搜索与部件模板替换后必须仍在，或由等价边界替代。
// 三条桥两两共端点围成三角面时，那不是任何一笔的端头，而是三叉接点（友 的长撇／短横／捺）里归穿过笔画的楔形，不算端切。
export function terminalCuts(input, bridges) {
  const cuts = bridges.filter(b => classifyCut(analyzeCut(input, b)).kind === 'terminal');
  const key = bridgeKey, far = (b, p) => b.find(q => distance(q, p) >= 0.01);
  const at = p => bridges.filter(b => b.some(q => distance(q, p) < 0.01));
  // 与另两条桥围成三角形（本桥的两端各接一条、那两条的另一端相连）：三叉接点里归穿过笔画的楔形，不算端切。
  const inTriangle = cut => at(cut[0]).some(x => key(x) !== key(cut) && at(cut[1]).some(y => key(y) !== key(cut) && key(y) !== key(x) && distance(far(x, cut[0]), far(y, cut[1])) < 0.01));
  return cuts.filter(c => !inTriangle(c));
}

// 三叉接点的楔形（友 的长撇／短横／捺）：三条桥两两共端点围成一个小三角。沿穿过笔画边缘的那条在两端都顺着笔画延续很长，
// 另两条各有一端只伸出几十单位（终止笔画的端头）。穿过笔画应拿走这个楔形（「竖拿角块」）：去掉沿边缘的那条，端切留下。
export function junctionWedgeCuts(input, bridges) {
  const key = bridgeKey, analyses = new Map(bridges.map(b => [key(b), analyzeCut(input, b)]));
  const run = x => { const a = analyses.get(key(x)); if (!a || a.parallel.plus === a.parallel.minus) return null; const r = a.parallel.plus ? a.continuation.plus : a.continuation.minus; return Math.min(r.a, r.b); };
  const out = [];
  for (let i = 0; i < bridges.length; i++) for (let j = i + 1; j < bridges.length; j++) for (let k = j + 1; k < bridges.length; k++) {
    const [a, b, c] = [bridges[i], bridges[j], bridges[k]];
    const ends = x => x.map(p => p.join(','));
    const shared = (x, y) => x.some(p => y.includes(p));
    const [ea, eb, ec] = [a, b, c].map(ends);
    if (new Set([...ea,...eb,...ec]).size !== 3) continue;
    if (!(shared(ea, eb) && shared(eb, ec) && shared(ea, ec))) continue;
    // 只处理接点处的小三角（每边 ≤70）；大三角是别处的切法，不动。
    if ([a, b, c].some(x => distance(...x) > 70)) continue;
    const kinds = [a, b, c].map(x => classifyCut(analyses.get(key(x))).kind);
    const runs = [a, b, c].map(run);
    const edge = runs.findIndex(r => r !== null && r >= 60);
    // 三条都不能是带侧切（它们是接点处的端切与边缘切刀，不是交叉带的侧边）。
    if (edge < 0 || kinds.some(k => k === 'band')) continue;
    if (runs.some((r, index) => index !== edge && (r === null || r >= 60))) continue;
    if (!out.includes([a, b, c][edge])) out.push([a, b, c][edge]);
  }
  return out;
}

// 衬体归属（丫 的撇尖落在竖顶右侧衬体上）：接点处三条桥围成衬体的小三角，其中一条沿被接笔画的端边（与它共线），
// 另两条是斜切。沿端边的切刀把衬体留给被接笔画、来笔止于端边；斜切会把衬体分给来笔、来笔中线末段回勾到衬尖上。
// 只留共线的那条，去掉另两条。端边共线：切刀从端点出发的方向与该端点相邻轮廓边的方向夹角 ≤12°（或为其延长线）。
export function serifJunctionCuts(input, bridges) {
  const key = bridgeKey;
  const edges = tool.svg.convertSVGPathToPaths(input.path).flat();
  const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.01;
  const dir = (p, q) => { const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [(q[0] - p[0]) / L, (q[1] - p[1]) / L]; };
  const angle = (u, v) => Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))) * 180 / Math.PI;
  const collinear = bridge => {
    const d = dir(...bridge);
    return bridge.some((p, i) => {
      const q = bridge[1 - i], toward = i === 0 ? d : [-d[0], -d[1]];
      // 切刀从端点出发的方向与轮廓边从该端点出发的方向共线（同向是沿边、反向是延长线）。
      return edges.some(e => (near(e.start, p) || near(e.end, p)) && (angle(toward, near(e.start, p) ? dir(e.start, e.end) : dir(e.end, e.start)) <= 12 || angle(toward, near(e.start, p) ? dir(e.start, e.end) : dir(e.end, e.start)) >= 168) && !near(e.start, q) && !near(e.end, q));
    });
  };
  const out = [];
  for (let i = 0; i < bridges.length; i++) for (let j = i + 1; j < bridges.length; j++) for (let k = j + 1; k < bridges.length; k++) {
    const tri = [bridges[i], bridges[j], bridges[k]];
    const ends = tri.map(x => x.map(p => p.join(',')));
    const shared = (x, y) => x.some(p => y.includes(p));
    if (new Set(ends.flat()).size !== 3) continue;
    if (!(shared(ends[0], ends[1]) && shared(ends[1], ends[2]) && shared(ends[0], ends[2]))) continue;
    // 只处理衬体的小三角（每边 ≤45）；三角里没有沿笔画边缘的桥（两侧都延续的那种是贴着笔画边的薄条，不是衬体）。
    if (tri.some(x => distance(...x) > 45)) continue;
    if (tri.some(b => { const a = analyzeCut(input, b); return !a || (a.parallel.plus && a.parallel.minus); })) continue;
    const flags = tri.map(collinear);
    if (flags.filter(Boolean).length !== 1) continue;
    tri.forEach((b, index) => { if (!flags[index] && !out.some(x => key(x) === key(b))) out.push(b); });
  }
  return out;
}

// 有轮廓证据、搜索不得删的切刀：端切，加上已是交叉带侧边的带侧切（删了它横又被切成两段）。
export function protectedCuts(input, bridges) {
  if (!recoveryMode.on) return [];
  return bridges.filter(b => { const k = classifyCut(analyzeCut(input, b)).kind; return k === 'terminal' || k === 'band'; });
}

// 替换后的桥集是否保住了全部端切：每条端切仍在，或有一条端点相同（≤1 单位）的等价切刀。
export function terminalCutsKept(input, bridges, native = endpointsFor(input).bridges) {
  const same = (b, c) => (distance(b[0], c[0]) <= 1 && distance(b[1], c[1]) <= 1) || (distance(b[0], c[1]) <= 1 && distance(b[1], c[0]) <= 1);
  return terminalCuts(input, native).every(c => bridges.some(b => same(b, c)));
}

// 区域（偶奇）包含点：给 bandOwnedBy 用的本地实现，不依赖 scripts 目录。
export function containsPoint(path, point) {
  return tool.svg.convertSVGPathToPaths(path).filter(ring => tool.svg.polygonContainsPoint(tool.svg.getPolygonApproximation(ring, 2), point)).length % 2 === 1;
}

// 重切后核对一个带：横的左右臂与带中心同属一个区域，穿过笔画的上下臂与带中心同属另一个区域。
export function bandOwnedBy(band, regions, contains) {
  const owners = point => regions.filter(path => contains(path, point));
  const {probes} = band;
  const left = owners(probes.left), right = owners(probes.right), above = owners(probes.above), below = owners(probes.below), center = owners(probes.center);
  const bar = left.filter(p => right.includes(p) && center.includes(p));
  const cross = above.filter(p => below.includes(p) && center.includes(p));
  return left.length === 1 && right.length === 1 && above.length === 1 && below.length === 1 && center.length === 2 && bar.length === 1 && cross.length === 1 && bar[0] !== cross[0];
}

// 候选里记的交叉带清单（诊断用）：每条的连接桥与带中心。
export function crossingBandsRecord(bands) {
  return bands.map(b => ({connectors: b.connectors.map(c => c.map(p => p.map(v => +v.toFixed(3)))), center: b.probes.center.map(v => +v.toFixed(1)), width: +b.width.toFixed(1), height: +b.height.toFixed(1)}));
}

// 起笔绕行衬尖：竖的笔身沿主轴直行，却从旁边衬体的尖上起步——开头 90 单位有一段 ≥20 单位、与主轴夹角 >80° 的横斜段，随后回到主轴。
// 去掉回到主轴之前的点，中线从笔身起笔。只用于起笔、只对横竖：撇捺的尾巴本来就弯，折笔、带钩的笔画本来就有转折，都不动。
const STRAIGHT = new Set(['横', '竖']);
const unit = (p, q) => { const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [(q[0] - p[0]) / L, (q[1] - p[1]) / L]; };
const degrees = (u, v) => Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))) * 180 / Math.PI;
function trimJogEnd(line, atStart) {
  const pts = atStart ? line : [...line].reverse();
  const lengths = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  const total = lengths.reduce((a, b) => a + b, 0);
  const at = t => { let d = t * total; for (let i = 0; i < lengths.length; i++) { if (d <= lengths[i]) return pts[i].map((v, k) => v + (pts[i + 1][k] - v) * (d / lengths[i])); d -= lengths[i]; } return pts.at(-1); };
  const axis = unit(at(0.3), at(0.8));
  let acc = 0, jog = -1;
  for (let k = 0; k < lengths.length && acc < 90; k++) { if (lengths[k] >= 20 && degrees(unit(pts[k], pts[k + 1]), axis) > 80) jog = k; acc += lengths[k]; }
  if (jog < 0) return line;
  for (let k = jog + 1; k < pts.length - 2; k++) if (degrees(unit(pts[k], pts[k + 1]), axis) <= 30) {
    const kept = pts.slice(k);
    return atStart ? kept : kept.reverse();
  }
  return line;
}
export function trimSerifJog(feature, median) {
  if (!recoveryMode.on) return median;
  if (!STRAIGHT.has(feature) || !median || median.length < 4) return median;
  return trimJogEnd(median, true);
}

// 原流程的结果是否需要重跑恢复：笔数／提取／中线失败，或有交叉带在结果里没贯通（左右臂不同区、穿过的笔画不贯穿），
// 或有轮廓证据的端切已不在最终桥集里，或接点处有该归穿过笔画的楔形、该重判的衬体三角。
export function needsCrossingRecovery(input, out, native, entry) {
  if (!out || out.status === 'failed') return false;
  if (out.reasons.some(r => ['stroke_count_mismatch', 'extraction_error', 'median_failed'].includes(r))) return true;
  if (!terminalCutsKept(input, out.bridges, native)) return true;
  if (junctionWedgeCuts(input, native).length || serifJunctionCuts(input, native).length) return true;
  const {bands} = proposeCrossingBands(input, native);
  return bands.some(b => !bandOwnedBy(b, out.raw, containsPoint));
}

// 恢复重跑的结果是否可取：笔数正确、无提取错误、所补的交叉带都贯通、端切都在。
export function acceptsCrossingRecovery(input, out, native, entry, first = null) {
  if (!out || out.status === 'failed' || out.raw.length !== entry.count) return false;
  if (out.reasons.some(r => ['stroke_count_mismatch', 'extraction_error', 'median_failed'].includes(r))) return false;
  if (out.reasons.includes('crossing_misassigned') || !terminalCutsKept(input, out.bridges, native)) return false;
  if (out.reasons.some(r => BLOCKING.includes(r) && !first?.reasons.includes(r))) return false;
  const rejected = [...junctionWedgeCuts(input,native), ...serifJunctionCuts(input,native)];
  if (rejected.some(c => out.bridges.some(b => bridgeKey(b) === bridgeKey(c)))) return false;
  for (const [a,b] of rejected) {
    const length = distance(a,b);
    const probe = side => [(a[0]+b[0])/2 + side*(b[1]-a[1])/length, (a[1]+b[1])/2 - side*(b[0]-a[0])/length];
    if (!out.raw.some(region => containsPoint(region,probe(2)) && containsPoint(region,probe(-2)))) return false;
  }
  const {bands} = proposeCrossingBands(input, native);
  return bands.every(b => bandOwnedBy(b, out.raw, containsPoint) || (first && out.deferred_bands?.includes(bridgeKey(b.cuts[0])) && !bandOwnedBy(b, first.raw, containsPoint)));
}
