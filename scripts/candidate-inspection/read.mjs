// 读字：不靠人眼，按笔逐条判断候选哪里错了，并给出机制归类。输出每笔一行，末尾给出 ✓／✗ 与错笔清单。
//   node scripts/candidate-inspection/read.mjs 字 [字…] [--cand 候选.json] [--all]
// 默认读 data/auto 中的落盘候选；--all 连没有强标记的笔也逐条列出。只读，不写候选。
//
// 每笔看的证据（都来自字形自身或落盘候选，参考中线只作弱提示）：
//   名形  笔名要求的走向（横 h／竖 v／撇捺 d）与有向中线起止向量是否矛盾；折笔有没有转折、直笔有没有多出转折、钩笔有没有钩。
//   区域  区域里是否还装着别的参考笔（合并）、本笔参考笔是否还穿过别的区域（切开）、中线采样点是否落在区域外。
//   原生  追踪器的原生切刀有哪些没进最终桥集，且贴在本笔区域上（后续步骤删掉的 T 口／交叉切刀）。
import path from 'node:path';
import fs from 'node:fs';
import {ctx, root, catalog, candidates, read, autoFile, fontFile, polygons, within, bounds, parseArgs} from './lib.mjs';
import {endpointsFor} from '../../app/lib/bridge-core.mjs';
import {resample, fit, bridgeKey} from '../../app/lib/bridges/shared.mjs';
import {undercoveredMedianChecks} from '../../app/lib/bridges/stroke-geometry.mjs';
import {loadStrokePriors, verifyStrokePrior, describeStrokePrior} from '../../app/lib/stroke-prior.mjs';
import {strokePriorDetail} from '../../app/lib/acceptance-with-prior.mjs';
import {conventionChecks} from '../../app/lib/conventions.mjs';

const {chars, options} = parseArgs(process.argv.slice(2), {valueOptions: ['--cand'], flagOptions: ['--all']});
if (!chars.length) throw Error('用法：node scripts/candidate-inspection/read.mjs 字 [字…] [--cand 候选.json] [--all]');

const STRAIGHT = {'横': 'h', '竖': 'v', '撇': 'd', '捺': 'd', '平撇': 'd', '竖撇': 'd', '提': 'd', '横钩': 'h', '竖钩': 'v'};
const HOOK = /钩$/;
const TURN = /折|弯|撇点/;
const turnNamed = f => TURN.test(f) && !/竖撇/.test(f);
const straightNamed = f => f in STRAIGHT && !turnNamed(f);
const polylineLength = m => m.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - m[i][0], p[1] - m[i][1]), 0);
const deg = r => r * 180 / Math.PI;

// 中线走向分类：按起止向量；折笔另算转折。
function shapeClass(m) {
  const dx = Math.abs(m.at(-1)[0] - m[0][0]), dy = Math.abs(m.at(-1)[1] - m[0][1]);
  if (Math.max(dx, dy) < 60) return '?';
  if (dx >= 2.5 * dy) return 'h';
  if (dy >= 2.5 * dx) return 'v';
  return 'd';
}
// 区域面积（按环的有向面积求和，孔洞为负）：干净笔画的面积≈中位宽度×中线长，多出的面积就是并进来的别的笔画。
function signedArea(polys) {
  return polys.reduce((sum, poly) => sum + poly.reduce((a, p, i) => { const q = poly[(i + 1) % poly.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2, 0);
}
// 区域宽度剖面：沿中线每个内点（避开两端笔头、钩和转折处）求垂直于中线、包含该点的连续区间，两侧分别记 lo／hi。
// 干净的笔画两侧各约半宽；交叉带只让两侧多出对方笔宽的一半（小），并入别的笔画的横段、竖头、笔尾则会让某一侧
// 远远超出半宽。返回半宽、最大单侧宽度及其位置。
function widthProfile(polys, median, turnAt) {
  const pts = resample(median, 20), widths = [];
  for (let i = 3; i < pts.length - 4; i++) {
    if (turnAt && Math.hypot(pts[i][0] - turnAt[0], pts[i][1] - turnAt[1]) < 45) continue;
    const [tx, ty] = [pts[i + 1][0] - pts[i - 1][0], pts[i + 1][1] - pts[i - 1][1]], L = Math.hypot(tx, ty) || 1;
    const nx = -ty / L, ny = tx / L;
    let lo = 0, hi = 0;
    while (lo < 300 && within(polys, [pts[i][0] - nx * (lo + 2), pts[i][1] - ny * (lo + 2)])) lo += 2;
    while (hi < 300 && within(polys, [pts[i][0] + nx * (hi + 2), pts[i][1] + ny * (hi + 2)])) hi += 2;
    widths.push({w: lo + hi, lo, hi, at: pts[i]});
  }
  if (!widths.length) return {median: 0, max: 0, at: null};
  const sorted = [...widths].map(x => x.w).sort((a, b) => a - b), middle = sorted[Math.floor(sorted.length / 2)];
  const widest = widths.reduce((a, b) => Math.max(b.lo, b.hi) > Math.max(a.lo, a.hi) ? b : a, widths[0]);
  return {median: middle, max: Math.max(widest.lo, widest.hi), min: Math.min(widest.lo, widest.hi), at: widest.at};
}
// 转折分析：中线重采样 48 点，在每点用前后各 4 点的弦夹角找最大转折（角度与两侧沿线长度）；
// 另算末端钩（最后 6 点相对之前一段的偏转）和相对首尾弦的最大偏离（直笔是否被并成 L／T 形）。
function turns(median) {
  const pts = resample(median, 48), w = 4;
  const chordAngle = (a, b) => { const la = Math.hypot(...a), lb = Math.hypot(...b); return la < 8 || lb < 8 ? 0 : deg(Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / (la * lb))))); };
  let best = {angle: 0, before: 0, after: 0};
  for (let i = w; i < pts.length - w; i++) {
    const angle = chordAngle([pts[i][0] - pts[i - w][0], pts[i][1] - pts[i - w][1]], [pts[i + w][0] - pts[i][0], pts[i + w][1] - pts[i][1]]);
    if (angle > best.angle) best = {angle, at: pts[i], before: polylineLength(pts.slice(0, i + 1)), after: polylineLength(pts.slice(i))};
  }
  const last = pts.at(-1), hookAngle = chordAngle([pts.at(-7)[0] - pts.at(-17)[0], pts.at(-7)[1] - pts.at(-17)[1]], [last[0] - pts.at(-7)[0], last[1] - pts.at(-7)[1]]);
  const hook = hookAngle >= 55 && polylineLength(pts.slice(-7)) >= 10;
  const [x0, y0] = pts[0], [x1, y1] = last, L = Math.hypot(x1 - x0, y1 - y0) || 1;
  const deviation = Math.max(...pts.map(([x, y]) => Math.abs((x1 - x0) * (y0 - y) - (x0 - x) * (y1 - y0)) / L)) / polylineLength(pts);
  return {...best, hook, deviation};
}
const fmt = p => p.map(v => Math.round(v)).join(',');
const near = (polys, p) => within(polys, p) || polys.some(poly => poly.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 8));

for (const char of chars) try {
  const entry = candidates.entry(char), n = entry.count;
  const candidate = options.cand ? JSON.parse(fs.readFileSync(path.resolve(options.cand), 'utf8')) : read(autoFile(char));
  if (!candidate?.glyph) { console.log(`${char}：没有候选`); continue; }
  if (candidate.order.some(r => !candidate.raw[r]) || candidate.glyph.medians.length !== n) {
    const geometry = candidate.geometry ? `几何 ${candidate.geometry.missing_px}/${candidate.geometry.overflow_px}` : '无几何记录';
    console.log(`\n== ${char} rev ${String(candidate.revision || '内存结果').slice(0, 8)} ${candidate.method}：笔数或区域不完整（${candidate.reasons?.join('／') || '-'}；${geometry}）→ ✗ ${char} 先补齐切分，再读笔`);
    continue;
  }
  const input = await candidates.inputFor(char);
  const native = endpointsFor({...input, cut_style: 'straight'}).bridges;
  const reference = (await candidates.referenceFor(char))?.medians;
  // 中线覆盖不足与验收判定同一口径（中线长／区域长边／同尺度参考笔长）：高置信档作错笔标记，可疑档作提示，缺参考档由判定那边记证据不足。
  const coverage = undercoveredMedianChecks(candidate.glyph, entry.sequence, reference);
  const glyphBox = bounds(polygons(input.path).flat());
  // 参考中线来自另一种字形：先按包围盒缩放到本字，只作合并／切开的弱提示，不作判据。
  const guide = reference?.length === n ? reference.map(m => resample(fit(m, bounds(reference.flat()), glyphBox), 24)) : null;
  const owner = candidate.order.map((region, k) => [region, k]);
  const regionStroke = region => (owner.find(([r]) => r === region)?.[1] ?? -1) + 1;
  const finalKeys = new Set(candidate.bridges.map(bridgeKey));
  const removedNative = native.filter(b => !finalKeys.has(bridgeKey(b)));
  const lines = [], wrong = [], mechanisms = new Set();
  for (const [k, [f]] of entry.sequence.entries()) {
    const region = candidate.order[k], m = candidate.glyph.medians[k], polys = polygons(candidate.raw[region]);
    const flags = [], hints = [];
    if (!m?.length) { flags.push('无中线'); wrong.push(k + 1); lines.push([`${k + 1}`, f, '—', '—', flags.join('；')]); continue; }
    const cls = shapeClass(m), turn = turns(m), length = polylineLength(m);
    const bigTurn = turn.angle >= 50 && Math.min(turn.before, turn.after) >= 40;
    const merged = turn.angle >= 70 && Math.min(turn.before, turn.after) >= 70 && turn.deviation >= 0.18;
    const shown = cls === 'h' ? '横' : cls === 'v' ? '竖' : cls === 'd' ? '斜' : '短';
    // 名形
    if (f === '点' && cls === 'h') flags.push('点呈横向（像横段）');
    if (HOOK.test(f)) {
      if (!turn.hook && !bigTurn) flags.push('钩缺失');
    } else if (straightNamed(f)) {
      const want = STRAIGHT[f];
      const slant = Math.abs(m.at(-1)[0] - m[0][0]) / (Math.abs(m.at(-1)[1] - m[0][1]) || 1);
      const steep = Math.abs(m.at(-1)[1] - m[0][1]) > Math.abs(m.at(-1)[0] - m[0][0]);
      const bad = want === 'h' ? cls !== 'h' && (cls !== 'd' || steep)
        : want === 'v' ? cls === 'h' || cls === 'd' && f !== '竖撇' && slant >= 0.6
        : cls === 'h' && f !== '提' && f !== '平撇' && Math.abs(m.at(-1)[1] - m[0][1]) / (Math.abs(m.at(-1)[0] - m[0][0]) || 1) < 0.2;
      if (bad) flags.push(`名形矛盾（${f}却呈${shown}向）`);
      if (want === 'd' && cls === 'v') hints.push('撇近乎竖向');
      if (want === 'v' && f === '竖' && cls === 'd' && turn.deviation < 0.12 && Math.abs(m.at(-1)[0] - m[0][0]) / (Math.abs(m.at(-1)[1] - m[0][1]) || 1) < 0.45) hints.push('竖略斜');
      else if (want === 'v' && f === '竖' && cls === 'd' && turn.deviation < 0.12) flags.pop();
      if (merged) flags.push(`直笔带折（${turn.angle.toFixed(0)}°）`);
    } else if (turnNamed(f)) {
      if (!(bigTurn || turn.hook)) flags.push('折笔无转折');
    }
    // 区域
    if (guide) {
      const inside = guide.map(g => g.filter(p => within(polys, p)).length);
      if (inside[k] < 12) hints.push(`本笔参考仅 ${inside[k]}/24 在区内`);
      const others = inside.map((v, j) => j !== k && v >= 8 ? [j, v] : null).filter(Boolean);
      if (others.length) {
        const absorbed = others.filter(([j, v]) => v >= 12 && inside[j] < 12);
        hints.push(`区内还有参考${others.map(([j, v]) => `${j + 1}${entry.sequence[j][0]}(${Math.round(v / 24 * 100)}%)`).join('、')}`);
        if (absorbed.length) { flags.push(`并入了参考${absorbed.map(([j]) => j + 1).join('、')}`); mechanisms.add('④端点相接或圆角处无切点'); }
      }
      const through = guide[k].map(p => candidate.order.map((r, j) => within(polygons(candidate.raw[r]), p) ? j : -1).filter(j => j >= 0)).flat();
      const counts = {};
      for (const j of through) counts[j] = (counts[j] || 0) + 1;
      const split = Object.entries(counts).filter(([j, v]) => +j !== k && v >= 6).map(([j, v]) => `区${+j + 1}(${Math.round(v / 24 * 100)}%)`);
      if (split.length) { hints.push(`本笔参考还穿过${split.join('、')}`); if (split.some(s => Number(s.match(/\((\d+)%/)[1]) >= 25)) mechanisms.add('③横被斜笔切开或撇尾穿角'); }
      const ratio = length / polylineLength(guide[k]);
      if (ratio < 0.55 || ratio > 1.9) hints.push(`参考长度比${ratio.toFixed(2)}`);
    }
    const cover = coverage.find(h => h.stroke === k + 1);
    if (cover && cover.confidence !== 'insufficient') (cover.confidence === 'high' ? flags : hints).push(`中线覆盖不足（${cover.detail}）`);
    const outside = resample(m, 24).filter(p => !within(polys, p)).length;
    if (outside >= 3) flags.push(`中线出区${outside}/24`);
    const geometry = candidate.geometry?.strokes?.[k]?.median_points_outside;
    if (geometry) flags.push(`栅格中线越界${geometry}点`);
    // 原生切刀
    const lost = removedNative.filter(b => b.every(p => near(polys, p)));
    if (lost.length) {
      hints.push(`删原生切刀${lost.length}条@${lost.map(b => fmt(b[0])).join('/')}`);
      if (flags.length || hints.some(h => h.startsWith('区内还有'))) mechanisms.add('①原生切刀被后续步骤删除或改残');
    }
    if (flags.length) {
      if (lost.length || flags.some(x => x.startsWith('折笔无转折')) && removedNative.length) mechanisms.add('①原生切刀被后续步骤删除或改残');
      if (flags.some(x => x.startsWith('折笔无转折'))) mechanisms.add('②横折拐角多出切刀');
      if (flags.some(x => x.startsWith('名形矛盾')) && /^(横|撇)/.test(f) || flags.some(x => x.startsWith('直笔带折')) && f === '竖') mechanisms.add('③横被斜笔切开或撇尾穿角');
      if (flags.some(x => x.startsWith('区域带岔')) && !lost.length) mechanisms.add('④端点相接或圆角处无切点');
    }
    // 区域剖面：中线沿主干走，岔出去的横／竖段只在区域里，剖面能看出来。
    const profile = widthProfile(polys, m, turn.at);
    const extra = Math.abs(signedArea(polys)) - profile.median * length;
    // 别的笔的笔端贴在本笔上时，接口处（切分面）本来就会加宽，只作提示。
    const tips = candidate.glyph.medians.flatMap((mm, j) => j === k || !mm ? [] : [mm[0], mm.at(-1)]);
    const joint = profile.at && tips.some(t => Math.hypot(t[0] - profile.at[0], t[1] - profile.at[1]) < 36);
    const shared = profile.at && candidate.order.some((r2, j) => j !== k && candidate.raw[r2] && within(polygons(candidate.raw[r2]), profile.at));
    if (profile.median > 0 && profile.max - profile.median / 2 >= 55 && extra >= 2000 && !joint && !(shared && extra < 6000)) {
      flags.push(`区域带岔（单侧${profile.max}超出半宽${Math.round(profile.median / 2)}@${fmt(profile.at)}，多出面积${Math.round(extra)}）`);
      if (!mechanisms.size) mechanisms.add(removedNative.some(b => b.every(p => near(polys, p))) ? '①原生切刀被后续步骤删除或改残' : '④端点相接或圆角处无切点');
    } else if (profile.median > 0 && profile.max - profile.median / 2 >= 55 && extra >= 2000) hints.push(`接头加宽（多出面积${Math.round(extra)}@${fmt(profile.at)}）`);
    if (flags.length) wrong.push(k + 1);
    if (flags.length || options.all || hints.length) lines.push([`${k + 1}`, f, cls, `${fmt(m[0])}→${fmt(m.at(-1))}`, [...flags, ...hints].join('；') || '✓']);
  }
  const geometryNote = candidate.geometry ? `几何 ${candidate.geometry.missing_px}/${candidate.geometry.overflow_px}` : '无几何记录（越界要另跑 geometry.mjs）';
  console.log(`\n== ${char} rev ${String(candidate.revision || '内存结果').slice(0, 8)} ${candidate.method} 桥 ${candidate.bridges.length}（原生 ${native.length}，删 ${removedNative.length}，加 ${candidate.bridges.length - native.length + removedNative.length}；${geometryNote}）`);
  for (const [k, f, cls, span, note] of lines) console.log(`  ${k.padStart(2)} ${f.padEnd(3, '　')} ${cls}  ${span.padEnd(16)} ${note}`);
  console.log(wrong.length ? `  ✗ ${char} 错笔 ${wrong.join('、')} — ${[...mechanisms].join('／') || '机制待定'}` : `  ✓ ${char} 各笔名形一致${options.all ? '' : '（用 --all 看逐笔提示）'}`);
  // 部件切法约定：口、日 竖到顶到底，口右下角按位置，艹、木 交叉块归竖。只读。
  try {
    const conventions = conventionChecks({char, glyph: candidate.glyph, sequence: candidate.sequence ?? candidates.entry(char).sequence, catalog});
    for (const hit of conventions.hits) console.log(`     约定 ✗ 第 ${hit.stroke} 笔 ${hit.feature} ${hit.rule}（${hit.confidence}）：${hit.detail}`);
    if (conventions.hits.length) console.log(`  约定：${conventions.hits.length} 处不符（${conventions.criterion}）`);
  } catch (error) { console.log(`  约定：检查失败 ${error.message}`); }
  // 已登记逐笔先验：按部件把已验收的同部件实例配准到本字，逐笔比墨迹归属与中线（位置、方向）。只读，索引缺失时提示构建命令。
  try {
    const priors = loadStrokePriors(ctx.dir, {root, rebuild: false});
    if (!priors) console.log('  先验：没有可用索引（node scripts/production/build-stroke-priors.mjs）');
    else {
      const prior = verifyStrokePrior({char, glyph: candidate.glyph, sequence: candidate.sequence ?? candidates.entry(char).sequence, catalog, outline: read(fontFile(char))?.path, priors, guide: candidate.guide ?? null});
      const mark = {ok: '✓', suspect: '？', wrong: '✗', insufficient: '－'};
      for (const s of prior.strokes) if (s.verdict !== 'ok' || options.all) console.log(`     先验 ${String(s.stroke).padStart(2)} ${s.feature} ${mark[s.verdict]} ${strokePriorDetail(s)}${s.verdict === 'insufficient' ? `（${s.component} 没有可用实例或配准不可信）` : ''}`);
      console.log(`  先验：${describeStrokePrior(prior)}（${prior.msecs} 毫秒，索引 ${prior.index_sha256.slice(0, 8)}）`);
    }
  } catch (error) { console.log(`  先验：核对失败 ${error.message}`); }
} catch (error) { console.log(`  ✗ ${char} 读取失败：${error.message}`); if (process.env.READ_DEBUG) console.error(error.stack); }
