// 按槽位的局部笔数恢复（OpenSpec recover-canonical-stroke-count）。
// 整字桥搜索（recovery.mjs）耗尽预算仍切多／切少时，先定位偏差在哪：⿰ 字按部件槽位（componentScope），其余整字一个槽位；
// 只在偏差槽位里生成加、删、换桥的组合，重提后按「槽位笔数＝规范、每笔非空、提取日志无错、有向对应代价」择优，并列按签名稳定排序。
// 试切有预算，耗尽时返回槽位诊断（规范笔数、实际笔数、试切数、最好分数），由 generate.mjs 记进候选的 search 字段。
// 两个槽位偏差相抵时整字笔数会「凑对」：这里也给出逐槽位核对结果，供阻断「凑对总数仍有错笔」的候选。
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {endpointsFor, mediansFor} from '../bridge-core.mjs';
import {distance, cloudCost, resample, bridgeKey} from './shared.mjs';

const key = bridgeKey;
const centroidOf = poly => {let x = 0, y = 0;for (const p of poly) {x += p[0]; y += p[1];}return [x / poly.length, y / poly.length];};
const insideAny = (polys, point) => polys.filter(poly => tool.svg.polygonContainsPoint(poly, point)).length % 2 === 1;
const centre = box => [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
// 槽位包围盒：componentScope 给了 box；没有时从轮廓顶点算。
const slotBox = scope => {if (!scope) return null;if (scope.box) return scope.box;const pts = scope.input.contours.flatMap(c => tool.svg.convertSVGPathToPaths(c).flatMap(s => [s.start, s.end]));return [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];};

// 每个区域归到哪个槽位：区域多边形的质心落在该槽位的轮廓里。⿰ 字两个槽位；否则只有一个槽位。
export function slotOfRegions(result, scopes) {
  const polys = result.raw.map(path => tool.svg.convertSVGPathToPaths(path).map(ring => tool.svg.getPolygonApproximation(ring, 8)));
  // 槽位定不下来（componentScope 为空）时整字算一个槽位。
  if (!scopes || !scopes.some(Boolean)) return result.raw.map(() => 0);
  // 用槽位包围盒归属（轮廓带孔时按奇偶性会判到孔外）；质心同时落在两个盒里时取离盒心近的。
  const boxes = scopes.map(scope => slotBox(scope));
  return polys.map(rings => {
    const outer = rings.reduce((a, b) => (b.length > a.length ? b : a), rings[0] || []);
    const c = centroidOf(outer);
    const hits = boxes.map((box, slot) => ({box, slot})).filter(({box}) => box && c[0] >= box[0] && c[0] <= box[2] && c[1] >= box[1] && c[1] <= box[3]);
    if (!hits.length) return -1;
    hits.sort((a, b) => distance(c, centre(a.box)) - distance(c, centre(b.box)) || a.slot - b.slot);
    return hits[0].slot;
  });
}

// 有向对应代价：正向前提是主代价，反向只作兜底并加罚分，避免把方向相反的笔当成好对应。
function directedCost(a, b) {
  const forward = cloudCost(a, b), backward = cloudCost(a, [...b].reverse());
  return backward < forward ? {cost: backward + 15, reversed: true} : {cost: forward, reversed: false};
}

export function recoverLocalCount(input, bridges, entry, result, guide, {slots = null, scopes = null, budget = 192, protectedPoints = null} = {}) {
  if (guide?.length !== entry.count) return null;
  let slotList = slots ?? [entry.sequence.map((_, i) => i)];
  let assigned = slotOfRegions(result, scopes);
  // 槽位轮廓不完整（休 的 亻、木 是两块独立墨块，componentScope 只拿到其中一块）时有区域落不进任何槽位：退回整字一个槽位。
  if (assigned.includes(-1)) {slotList = [entry.sequence.map((_, i) => i)]; assigned = slotOfRegions(result, null);}
  const before = slotList.map((_, slot) => assigned.filter(s => s === slot).length);
  const expected = slotList.map(indices => indices.length);
  const deviating = slotList.map((_, slot) => slot).filter(slot => before[slot] !== expected[slot]);
  const diagnostics = {slots: slotList.map((_, slot) => ({slot, expected: expected[slot], actual: before[slot]})), attempts: 0};
  if (!deviating.length) return {resolved: false, reason: 'no_slot_deviation', ...diagnostics};
  // 候选桥：端点都在偏差槽位的包围盒里、在墨内、不是已有桥、不碰受保护点；按长度稳定排序。
  const paths = tool.svg.convertSVGPathToPaths(input.path), polygons = paths.map(p => tool.svg.getPolygonApproximation(p, 8));
  const endpoints = endpointsFor(input).endpoints;
  const existing = new Set([...bridges.map(key), ...paths.flatMap(p => p.map(s => key([s.start, s.end])))]);
  const boxOf = slot => scopes?.[slot] ? scopes[slot].box : null;
  const inBox = (p, box) => !box || (p[0] >= box[0] - 1 && p[0] <= box[2] + 1 && p[1] >= box[1] - 1 && p[1] <= box[3] + 1);
  const protectedHit = bridge => protectedPoints?.size && bridge.some(point => protectedPoints.has(point.join(',')));
  const candidatesBySlot = deviating.map(slot => {
    const box = boxOf(slot), local = [];
    for (let i = 0; i < endpoints.length; i++) for (let j = i + 1; j < endpoints.length; j++) {
      const a = endpoints[i], b = endpoints[j], bridge = [a.point, b.point], length = distance(...bridge);
      if (!(a.corner || b.corner) || a.index[0] !== b.index[0] || length < 4 || length > 160 || existing.has(key(bridge))) continue;
      if (!inBox(bridge[0], box) || !inBox(bridge[1], box) || protectedHit(bridge)) continue;
      const inside = Array.from({length: 7}, (_, k) => bridge[0].map((v, d) => v + (bridge[1][d] - v) * (k + 1) / 8)).every(p => polygons.filter(poly => tool.svg.polygonContainsPoint(poly, p)).length % 2 === 1);
      if (inside) local.push({bridge, length});
    }
    return [slot, local.sort((a, b) => a.length - b.length || key(a.bridge).localeCompare(key(b.bridge))).map(x => x.bridge)];
  });
  const boxesAll = scopes?.map(slotBox) ?? null;
  const bridgeSlot = bridge => {const c = [(bridge[0][0] + bridge[1][0]) / 2, (bridge[0][1] + bridge[1][1]) / 2];if (!boxesAll) return 0;const hits = boxesAll.map((box, slot) => ({box, slot})).filter(({box}) => box && c[0] >= box[0] && c[0] <= box[2] && c[1] >= box[1] && c[1] <= box[3]);if (!hits.length) return -1;hits.sort((a, b) => distance(c, centre(a.box)) - distance(c, centre(b.box)) || a.slot - b.slot);return hits[0].slot;};
  // 组合：按槽位缺口生成删（多切）／加（少切）／换（删一加一）的 1～2 元组合；其余槽位的桥不动。
  const combos = [];
  for (const [slot, local] of candidatesBySlot) {
    const need = expected[slot] - before[slot];
    const removable = bridges.filter(b => bridgeSlot(b) === slot && !protectedHit(b));
    const adds = local.slice(0, 24), removes = removable.map(r => ({remove: r}));
    const single = need < 0 ? removes : adds.map(a => ({add: a}));
    const pairs = [];
    if (Math.abs(need) >= 2) {
      if (need < 0) for (let i = 0; i < removes.length; i++) for (let j = i + 1; j < removes.length; j++) pairs.push({remove: removable[i], remove2: removable[j]});
      else for (let i = 0; i < adds.length; i++) for (let j = i + 1; j < adds.length; j++) pairs.push({add: adds[i], add2: adds[j]});
    }
    const swaps = removes.slice(0, 8).flatMap(r => adds.slice(0, 6).map(a => ({remove: r.remove, add: a})));
    // 缺口 ≥3 时补三元删／加（只取最短的几条，受预算约束）。
    const triples = [];
    const shortRemoves = [...removable].sort((a, b) => distance(...a) - distance(...b)).slice(0, 9), shortAdds = adds.slice(0, 9);
    if (need <= -3) for (let i = 0; i < shortRemoves.length; i++) for (let j = i + 1; j < shortRemoves.length; j++) for (let k = j + 1; k < shortRemoves.length; k++) triples.push({remove: shortRemoves[i], remove2: shortRemoves[j], remove3: shortRemoves[k]});
    if (need >= 3) for (let i = 0; i < shortAdds.length; i++) for (let j = i + 1; j < shortAdds.length; j++) for (let k = j + 1; k < shortAdds.length; k++) triples.push({add: shortAdds[i], add2: shortAdds[j], add3: shortAdds[k]});
    for (const combo of [...single, ...pairs.slice(0, 36), ...triples.slice(0, 84), ...swaps.slice(0, 48)]) combos.push({slot, need, ...combo});
  }
  const apply = combo => {
    let bs = bridges;
    for (const r of [combo.remove, combo.remove2, combo.remove3]) if (r) bs = bs.filter(b => key(b) !== key(r));
    for (const a of [combo.add, combo.add2, combo.add3]) if (a) bs = [...bs, a];
    return bs;
  };
  const signature = bs => bs.map(key).sort().join(';');
  const seen = new Set([signature(bridges)]);
  const medianCache = new Map();
  const scored = [];
  let best = null;
  for (const combo of combos) {
    const bs = apply(combo), sig = signature(bs);
    if (seen.has(sig)) continue;
    seen.add(sig);
    if (diagnostics.attempts >= budget) {diagnostics.reason = 'local_search_budget_exhausted'; break;}
    diagnostics.attempts++;
    let extracted;
    try {extracted = tool.stroke_extractor.getStrokes(input.path, bs);} catch {continue;}
    const n = extracted.strokes.length;
    if (!n || extracted.log.some(l => l.cls === 'error') || extracted.strokes.some(s => !s || !s.trim())) continue;
    const probe = {raw: extracted.strokes, strokes: extracted.strokes};
    const slotAssignment = slotOfRegions(probe, scopes);
    const after = slotList.map((_, slot) => slotAssignment.filter(s => s === slot).length);
    // 只接受把偏差槽位修到规范笔数、且其他槽位笔数不变的方案。
    if (after[combo.slot] !== expected[combo.slot] || after.some((count, slot) => slot !== combo.slot && count !== before[slot])) continue;
    const medians = mediansFor(extracted.strokes, medianCache);
    if (medians.some(m => !m)) continue;
    const guideLines = slotList[combo.slot].map(i => resample(guide[i]));
    const localLines = medians.filter((_, i) => slotAssignment[i] === combo.slot).map(m => resample(m));
    const cost = guideLines.map(g => localLines.map(l => directedCost(g, l).cost));
    const order = [...new tool.Hungarian(cost.map(row => row.map(v => -v))).x_match];
    const scores = order.map((j, i) => cost[i][j]);
    const score = scores.reduce((a, b) => a + b, 0) / scores.length;
    const candidate = {slot: combo.slot, bridges: bs, signature: sig, score, max: Math.max(...scores), reversed: order.some((j, i) => directedCost(guideLines[i], localLines[j]).reversed),
      removed: [combo.remove, combo.remove2, combo.remove3].filter(Boolean), added: [combo.add, combo.add2, combo.add3].filter(Boolean)};
    scored.push(candidate);
    // 对应代价上限：128 以内算好对应；最多放到 256，仍远好于笔数不符的硬阻断，max 记进诊断供复核。
    if (candidate.max <= 256 && (!best || score < best.score || (score === best.score && sig.localeCompare(best.signature) < 0))) best = candidate;
  }
  // 多个槽位同时偏差时，单槽位的修法不能单独采用（整字笔数仍不对）：每个偏差槽位取前三条修法，组合后重提，只收整字笔数＝规范且各槽位都到位的方案。
  const perSlot = new Map();
  for (const c of scored) {if (c.slot < 0) continue;const list = perSlot.get(c.slot) ?? [];list.push(c);perSlot.set(c.slot, list);}
  for (const list of perSlot.values()) list.sort((a, b) => a.score - b.score || a.signature.localeCompare(b.signature));
  if (perSlot.size >= 2) best = null;
  const topLists = [...perSlot.entries()].sort((a, b) => a[0] - b[0]).map(([slot, list]) => list.slice(0, 3));
  const combine = (i, bs, removed, added) => {
    if (diagnostics.attempts >= budget) {diagnostics.reason = 'local_search_budget_exhausted';return;}
    if (i === topLists.length) {
      const sig = signature(bs);
      if (seen.has(sig)) return;
      seen.add(sig); diagnostics.attempts++;
      try {
        const extracted = tool.stroke_extractor.getStrokes(input.path, bs), n = extracted.strokes.length;
        if (n !== entry.count || extracted.log.some(l => l.cls === 'error') || extracted.strokes.some(s => !s || !s.trim())) return;
        const medians = mediansFor(extracted.strokes, medianCache);
        if (medians.some(m => !m)) return;
        const slotAssignment = slotOfRegions({raw: extracted.strokes}, scopes);
        const after = slotList.map((_, slot) => slotAssignment.filter(s => s === slot).length);
        if (after.some((count, slot) => count !== expected[slot])) return;
        const maxima = [], costs = [];
        for (const slot of slotList.keys()) {
          const guideLines = slotList[slot].map(k => resample(guide[k])), localLines = medians.filter((_, k) => slotAssignment[k] === slot).map(m => resample(m));
          const cost = guideLines.map(g => localLines.map(l => directedCost(g, l).cost));
          const order = [...new tool.Hungarian(cost.map(row => row.map(v => -v))).x_match];
          const scores = order.map((j, k) => cost[k][j]);
          maxima.push(Math.max(...scores)); costs.push(scores.reduce((a, b) => a + b, 0) / scores.length);
        }
        const score = costs.reduce((a, b) => a + b, 0) / costs.length, max = Math.max(...maxima);
        const candidate = {slot: -1, bridges: bs, signature: sig, score, max, reversed: false, combined: true, removed, added};
        scored.push(candidate);
        if (max <= 256 && (!best || score < best.score || (score === best.score && sig.localeCompare(best.signature) < 0))) best = candidate;
      } catch {}
      return;
    }
    for (const c of topLists[i]) {
      let next = bs;
      for (const r of c.removed ?? []) next = next.filter(b => key(b) !== key(r));
      combine(i + 1, [...next, ...(c.added ?? [])], [...removed, ...(c.removed ?? [])], [...added, ...(c.added ?? [])]);
    }
  };
  if (topLists.length >= 2) combine(0, bridges, [], []);
  diagnostics.best = scored.length ? scored.reduce((a, b) => (b.score < a.score || (b.score === a.score && b.signature.localeCompare(a.signature) < 0) ? b : a)) : null;
  if (diagnostics.best) diagnostics.best = {score: Math.round(diagnostics.best.score), max: Math.round(diagnostics.best.max), reversed: diagnostics.best.reversed};
  if (!best) return {resolved: false, reason: diagnostics.reason ?? 'no_candidate_restores_slot_count', ...diagnostics};
  const cuts = new Set(best.bridges.map(key));
  const preserve_bridges = [...result.preserve_bridges.filter(b => cuts.has(key(b))), ...best.bridges.filter(b => !existing.has(key(b)))];
  // 与 recoverBridge 同形的返回：整字有向对应（guide×medians）给出 order／scores，供下游按 recovery.order 排笔序。
  const extracted = tool.stroke_extractor.getStrokes(input.path, best.bridges);
  const medians = mediansFor(extracted.strokes, medianCache);
  const guideLines = guide.map(m => resample(m));
  const cost = guideLines.map(g => medians.map(m => directedCost(g, resample(m)).cost));
  const order = [...new tool.Hungarian(cost.map(row => row.map(v => -v))).x_match], scores = order.map((j, i) => cost[i][j]);
  return {resolved: true, bridges: best.bridges, preserve_bridges, guide: guideLines, order, scores, attempts: diagnostics.attempts, score: best.score, max: best.max, good: best.max <= 128, slots: diagnostics.slots, slot: best.slot, combined: !!best.combined};
}

// 逐槽位笔数核对：⿰ 字两个槽位的偏差可能相抵（整字笔数凑对），这里把每个槽位的规范笔数与实际区域数列出来供阻断。
export function slotCountReport(result, scopes, atoms, char, operatorSlots) {
  const assigned = slotOfRegions(result, scopes);
  return operatorSlots.map((_, slot) => {
    const expected = atoms.filter(atom => atom.path.includes(`${char}[${slot}]`)).length;
    return {slot, expected, actual: assigned.filter(s => s === slot).length};
  }).filter(x => x.expected);
}
