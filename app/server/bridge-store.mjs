import {bounds,defaultReversed,reconcileReversed,resample,fit} from '../lib/bridges/shared.mjs';
import {repairCorrespondence} from '../lib/bridges/stroke-correspondence.mjs';
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';
import {outlineMedian} from '../lib/bridges/outline-median.mjs';
import {skeleton} from '../lib/bridges/skeleton.mjs';
import {birdShoulders,applyBirdShoulders} from '../lib/bridges/short-tailed-bird.mjs';
import {horizontalMedian} from '../lib/bridges/horizontal-median.mjs';
// 修桥状态：bridgeInput / bridgeState / bridgeRead / bridgeWrite（含操作日志）。
import fs from 'node:fs';
import path from 'node:path';
import {applyPixelPatches} from '../../scripts/technical-validation/pixel-patches.mjs';
import {applyExtraEndpoints} from '../lib/bridge-core.mjs';
import {carryCorrespondence, matchRegions} from './region-identity.mjs';

// 参考方向（按槽位）：这一笔按轮廓量的中线的走向（中线规则按笔名定的书写方向，播放面板刷新后画的就是它）。只由轮廓与笔名决定，不读库、不读 vendor 的参考中线
// （makemeahanzi 的参考中线有的笔本身是反的：编 的两笔撇折按它取就倒着画）。量不出来或不到两点的笔给 null：折笔就不判，只有笔名规则的笔照判。
// outlineMedianForStroke 有进程内缓存，刷新一个字时它的中线本来就要量，这里不多花时间
function referenceGuide(result, order, entry) {
  return order.map((region, slot) => {
    try { const r = outlineMedian(result.strokes[region], entry.sequence[slot][0]); return r?.points?.length >= 2 ? r.points : null; } catch { return null; }
  });
}

export function createBridgeStore(ctx, {generate, extract, endpointsFor, validateBridges, mergePieces}) {
  const {root, dir, catalog, files, algorithmHash, hash, read} = ctx;
  // vendor 参考中线（与 candidates.referenceFor 同一个文件，不读库）：名形不符试换对位时的裁判
  const referenceFor = char => {
    const file = path.join(root, 'vendor/makemeahanzi-medians', char + '.json');
    if (!fs.existsSync(file)) return null;
    try { const r = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(r.medians) && r.medians.length ? r : null; } catch { return null; }
  };
  const endpoints = new Map();
  const bridgePathCache = new Map();

  function bridgeInput(char) {
    const code = char.codePointAt(0).toString(16);
    const file = path.join(root, 'data/font-inputs', code + '.json');
    if (!fs.existsSync(file)) return null;
    const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!catalog.characters[char] || cached.char !== char) return null;
    let input = {...cached, id: 'production-' + code, expected_count: catalog.characters[char].count};
    // 构造端点：把草稿中的 extra_endpoints 分割进路径，新顶点即可建桥。
    const draftPath = path.join(dir, 'bridges', `wenjin-${code}.json`);
    const extra = fs.existsSync(draftPath) ? JSON.parse(fs.readFileSync(draftPath, 'utf8')).extra_endpoints : null;
    if (Array.isArray(extra) && extra.length) input = applyExtraEndpoints(input, extra);
    if (!endpoints.has(input.id) || JSON.stringify([input.path,input.bridgeJunctions]) !== bridgePathCache.get(input.id)) {
      const native=endpointsFor(input);
      if (catalog.characters[char].dependencies?.includes('隹') || char==='隹') {
        const plans=birdShoulders(input,skeleton(char,catalog.models),native.bridges);
        native.bridges=applyBirdShoulders(native.bridges,plans);
      }
      endpoints.set(input.id, native);
      bridgePathCache.set(input.id, JSON.stringify([input.path,input.bridgeJunctions]));
    }
    return input;
  }
  // 笔序数组按槽位索引（order[槽位]＝区域），方向数组按区域索引（reversed[区域]＝是否反转「重新提取的追踪中线」，见 candidate-directions.mjs）：草稿、候选、页面状态、draft.mjs 都如此。
  // previous（改桥前的状态）只在桥集变了而 saved 没带有效笔序／方向时使用：按区域身份把它的对应带过来，其余区域用默认对应补齐（见 region-identity.mjs）。
  // guide（按槽位）：调用方已经量过各笔中线时传进来（刷新一个字时本来就要量），省得再量；缺省现量
  function bridgeState(input, saved, points = endpoints.get(input.id), previous = null, guide = null) {
    if(saved?.recover_junctions)input={...input,recover_junctions:true};
    const bridges = saved?.bridges || points.bridges;
    validateBridges(bridges, points.endpoints);
    const cap_precision = saved?.cap_precision || 'native';
    if (!['native', 'legacy_integer'].includes(cap_precision)) throw Error('笔端精度设置无效');
    const cut_style = saved?.cut_style || 'straight';
    if (!['straight', 'rounded'].includes(cut_style)) throw Error('切口样式无效');
    const auto_recovery = saved?.auto_recovery ?? true;
    if (typeof auto_recovery !== 'boolean') throw Error('自动切分设置无效');
    const key = b => b.map(p => p.join(',')).sort().join('|');
    const preserved = cut_style === 'straight' ? bridges : (saved?.preserve_bridges || []);
    validateBridges(preserved, points.endpoints);
    const active = new Set(bridges.map(key));
    const preserve_bridges = preserved.filter(b => active.has(key(b)));
    const result = extract({...input, cap_precision, cut_style, preserve_bridges}, bridges);
    result.strokes=applyPixelPatches(saved?.pixel_patches?.length?result.raw:result.strokes,saved?.pixel_patches);
    const n = result.raw.length;
    const entry_ = catalog.characters[input.char];
    // 带了笔序／方向就按区域数校验、照用（只带一个时另一个用默认）；都没带才按区域身份沿用改桥前的对应。
    const orderGiven = Array.isArray(saved?.order), reversedGiven = Array.isArray(saved?.reversed);
    if ((saved?.order !== undefined && !orderGiven) || (saved?.reversed !== undefined && !reversedGiven) || (orderGiven && saved.order.length !== n) || (reversedGiven && saved.reversed.length !== n)) throw Error('笔顺或方向数据无效');
    const explicit = orderGiven && reversedGiven;
    const previousSet = previous?.bridges ? new Set(previous.bridges.map(key)) : null;
    const bridgesChanged = !previousSet || previousSet.size !== bridges.length || bridges.some(b => !previousSet.has(key(b)));
    const carry = !orderGiven && !reversedGiven && bridgesChanged && Array.isArray(previous?.order) && Array.isArray(previous.raw) && previous.order.length === previous.raw.length ? previous : null;
    const filling = !explicit && entry_ && n === entry_.count && (!carry || matchRegions(carry.raw, result.raw).fresh.length > 0);
    const defaults = filling ? generate(input, entry_, catalog.models, {hash: input.hash, bridges, preserve_bridges, cap_precision, cut_style, auto_recovery: false}) : null;
    let order, reversed, remap = null;
    if (carry) ({order, reversed, remap} = carryCorrespondence(carry.raw, result.raw, {order: carry.order, reversed: carry.reversed, defaults}));
    else if (explicit) { order = saved.order; reversed = saved.reversed; }
    else { order = orderGiven ? saved.order : defaults?.order ?? Array.from({length: n}, (_, i) => i); reversed = reversedGiven ? saved.reversed : defaults?.reversed ?? Array(n).fill(false); }
    if (order.length !== n || new Set(order).size !== n || order.some(i => !Number.isInteger(i) || i < 0 || i >= n) || reversed.length !== n || reversed.some(x => typeof x !== 'boolean')) throw Error('笔顺或方向数据无效');
    // 名形不符就试换对位（与生成端同一条规则、同一份输入：重新提取的追踪中线 + vendor 参考中线按轮廓包围盒拟合），修桥面板与播放面板的对位才一致。
    // 人工在修桥页录过笔顺的（order_manual）不换；换过的笔号随状态返回（order_repaired），页面说明
    // 对调过的笔号随状态返回：按已对调过的候选（或自动对应 defaults）加载、对位原样沿用时照带，这次加载又对调的并列
    const sameOrder = o => Array.isArray(o) && JSON.stringify(o) === JSON.stringify(order);
    let order_repaired = sameOrder(saved?.order) && Array.isArray(saved.order_repaired) ? [...saved.order_repaired] : sameOrder(defaults?.order) && Array.isArray(defaults?.order_repaired) ? [...defaults.order_repaired] : [];
    if (!saved?.order_manual && n === entry_?.count && result.medians.every(m => m?.length >= 2)) {
      const reference = referenceFor(input.char);
      if (reference?.medians.length === n) {
        const referenceGuide = reference.medians.map(m => resample(fit(m, bounds(reference.medians.flat()), bounds(tool.svg.convertSVGPathToPaths(input.path).flat().flatMap(s => [s.start, s.end])))));
        const repaired = repairCorrespondence(order, entry_.sequence, result.medians, referenceGuide);
        if (repaired.swapped.length) {
          order = repaired.order; order_repaired = [...order_repaired, ...repaired.swapped];
          for (const [a, b] of repaired.swapped) {
            const [i, j] = [a - 1, b - 1];
            reversed[order[i]] = defaultReversed(entry_.sequence[i][0], result.medians[order[i]], referenceGuide[i]);
            reversed[order[j]] = defaultReversed(entry_.sequence[j][0], result.medians[order[j]], referenceGuide[j]);
          }
        }
      }
    }
    if (n === entry_?.count) {
      const medians = [...result.medians];
      order.forEach((region, slot) => {
        if (saved?.median_endpoints?.some(p => p.stroke === slot)) return;
        medians[region] = horizontalMedian(entry_.sequence[slot][0], result.raw[region], medians[region]);
      });
      result.medians = medians;
    }
    // 方向标记核对（design D13）：标记相对的是重新提取的追踪中线，存着的或带过来的标记若已画反，就按当前的追踪中线重取，不等人手翻——
    // 播放面板画候选里存的中线、修桥面板画区域追踪中线套标记，两边各行其是，凫 第 2 笔就一个朝左一个朝右。参考方向取这一笔按轮廓量的中线的走向
    // （中线规则按笔名定的书写方向），量不出的笔只按笔名规则、折笔不判。人工在修桥页翻转方向后保存的，若与规则相反同样取回（任务 7.3 ②：当初人工是对的就算规则错，回画板改规则）。
    // 重取的笔号随状态返回（direction_fixed），页面说明
    let direction_fixed = [], direction_manual = [];
    if (n === entry_?.count) {
      const guide_ = guide && guide.length === n ? guide : referenceGuide(result, order, entry_);
      const checked = reconcileReversed(order, reversed, entry_.sequence.map(s => s[0]), result.medians, guide_);
      reversed = checked.reversed; direction_fixed = checked.fixed;
    }
    // 页面上明确翻转过、存进草稿的 direction_manual 区域是人工的决定（7.3 ② 只在刷新产物时以规则为准）：不取回，随状态带着
    direction_manual = [...new Set([...(Array.isArray(direction_manual) ? direction_manual : []), ...(Array.isArray(saved?.direction_manual) ? saved.direction_manual : [])])].sort((a, b) => a - b).filter(r => Number.isInteger(r) && r >= 0 && r < n);
    for (const region of direction_manual) if (Array.isArray(saved?.reversed)) reversed[region] = saved.reversed[region];
    direction_fixed = direction_fixed.filter(slot => !direction_manual.includes(order[slot - 1]));
    // 「恢复自动桥」的目标：无草稿时就是生产默认切分（候选自带的桥集），有草稿时沿用草稿首次保存时记录的自动桥集；都没有才退回原生桥。
    // 原生桥只含字体自身的切口与隹肩计划，不含生产流程补出的桥，与页面初始显示的候选不一致。
    let automatic_bridges = points.bridges;
    if (saved?.method && Array.isArray(saved.bridges) && saved.bridges.length) automatic_bridges = saved.bridges;
    else if (Array.isArray(saved?.automatic_bridges) && saved.automatic_bridges.length) automatic_bridges = saved.automatic_bridges;
    try { validateBridges(automatic_bridges, points.endpoints); } catch { automatic_bridges = points.bridges; }
    return {...input, ...result, bridges, preserve_bridges, auto_recovery, order, reversed, reference: saved?.reference || null, extra_endpoints: saved?.extra_endpoints || [],
      endpoints: points.endpoints.map(e => ({point: e.point, corner: e.corner})), review: 'pending', automatic_bridges, direction_fixed, direction_manual, ...(order_repaired.length ? {order_repaired} : {}), ...(saved?.order_manual ? {order_manual: true} : {}), ...(remap ? {remap} : {})};
  }
  const bridgeDraft = input => path.join(dir, 'bridges', `wenjin-${input.char.codePointAt(0).toString(16)}.json`);
  function bridgeRead(input) {
    const p = bridgeDraft(input);
    const record = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
    if (record && record.hash !== input.hash) throw Error('字形来源已变化，请先备份旧草稿');
    const candidateFile = files(input.char, 'auto');
    const candidate = fs.existsSync(candidateFile) ? JSON.parse(fs.readFileSync(candidateFile, 'utf8')) : null;
    // 过期候选（算法或来源已变）不代表当前默认切分，页面会先重建它；此时不作为编辑器的保存状态。
    // 已验收的候选不会被重建，算法版本变化后仍是最终切分：编辑器必须显示它自己的桥，而不是回退到原生桥。
    const review = read(files(input.char, 'reviews'));
    const frozen = candidate?.hash === input.hash && review && ['reviewed_pass', 'automatic_pass'].includes(review.decision) && review.glyph_sha256 === hash(JSON.stringify(candidate.glyph));
    if (candidate?.hash === input.hash && candidate.status !== 'failed' && candidate.status !== 'stale' && (frozen || candidate.source?.algorithm_hash === algorithmHash) && (!record || candidate.method === 'median_guided_bridge' && 'recovery_from_draft' in candidate && candidate.recovery_from_draft === (record.updated_at || null))) return candidate;
    return record;
  }
  // 整笔中线覆盖（median_overrides：画板保存写回、draft.mjs --median）是草稿专属字段，按笔序槽位编号，不在编辑状态里。
  // 写草稿时从旧草稿带过来。区域数与笔数相符时，槽位就是笔号：用户重排笔序或改桥后同一块墨换到别的槽位，覆盖按区域身份跟过去（s.remap.map）；
  // 同时把每一笔覆盖所在区域的轮廓哈希记进 override_regions。区域数与笔数不符（加桥切开、删桥合并之后）时带过来的笔序只保证未变区域的先后，
  // 槽位不再对应笔号：覆盖不改挂，仍挂在原来的笔号上（峥 2026-12-12：删桥后 9 区变 8 区，第 5 笔横撇的覆盖被改挂到第 3 笔的槽位，
  // 第 3 笔被当成钉住的笔没刷新）；区域数回到笔数那一步，按记下的轮廓哈希找回同一块墨所在的新槽位。
  function carriedOverrides(input, p, s) {
    if (!fs.existsSync(p)) return undefined;
    const previous = JSON.parse(fs.readFileSync(p, 'utf8'));
    const overrides = previous.median_overrides;
    if (!overrides || typeof overrides !== 'object' || !Object.keys(overrides).length || previous.hash !== input.hash) return undefined;
    if (!Array.isArray(previous.order) || JSON.stringify(previous.order) === JSON.stringify(s.order)) return overrides;
    const count = catalog.characters[input.char]?.count;
    if (s.order.length !== count) return overrides;
    if (previous.order.length !== count) {
      const marks = previous.override_regions ?? {}, next = {};
      for (const [slot, line] of Object.entries(overrides)) {
        const h = marks[slot], region = h ? s.raw.findIndex(r => hash(r) === h) : -1;
        next[region >= 0 ? s.order.indexOf(region) : slot] = line;
      }
      return next;
    }
    const next = {};
    for (const [slot, line] of Object.entries(overrides)) {
      const region = previous.order[Number(slot)];
      const mapped = s.remap ? s.remap.map[region] ?? -1 : region;
      const target = mapped >= 0 ? s.order.indexOf(mapped) : -1;
      if (target >= 0) next[target] = line;
    }
    return next;
  }
  // 每一笔覆盖所在区域的轮廓哈希：区域数与笔数相符时按现在的切分记，不符时沿用旧草稿里的
  function overrideRegions(input, p, s, overrides) {
    let previous = {};
    if (fs.existsSync(p)) { try { previous = JSON.parse(fs.readFileSync(p, 'utf8')).override_regions ?? {}; } catch {} }
    if (!overrides) return undefined;
    if (s.order.length !== catalog.characters[input.char]?.count) { const out = {}; for (const slot of Object.keys(overrides)) if (previous[slot]) out[slot] = previous[slot]; return out; }
    const out = {};
    for (const slot of Object.keys(overrides)) { const region = s.order[Number(slot)]; if (s.raw[region] != null) out[slot] = hash(s.raw[region]); }
    return out;
  }
  function bridgeWrite(input, s) {
    fs.mkdirSync(path.dirname(bridgeDraft(input)), {recursive: true});
    const p = bridgeDraft(input), temp = p + '.tmp';
    const median_overrides = carriedOverrides(input, p, s);
    const override_regions = overrideRegions(input, p, s, median_overrides);
    fs.writeFileSync(temp, JSON.stringify({id: input.id, char: input.char, font: input.font, hash: input.hash, bridges: s.bridges, automatic_bridges: s.automatic_bridges, recover_junctions: s.recover_junctions, preserve_bridges: s.preserve_bridges, cap_precision: s.cap_precision, cut_style: s.cut_style, auto_recovery: s.auto_recovery, order: s.order, reversed: s.reversed, direction_manual: s.direction_manual || [], ...(s.order_manual ? {order_manual: true} : {}), reference: s.reference, extra_endpoints: s.extra_endpoints || [], ...(median_overrides ? {median_overrides, override_regions} : {}), updated_at: new Date().toISOString()}, null, 2));
    fs.renameSync(temp, p);
  }
  function logEdit(input, body, before, after) {
    const key = b => b.map(p => p.join(',')).sort().join('|');
    const snapshot = s => ({bridges: s.bridges, order: s.order, reversed: s.reversed,
      region_count: s.raw.length, preserve_bridges: s.preserve_bridges,
      cap_precision: s.cap_precision, cut_style: s.cut_style, auto_recovery: s.auto_recovery});
    const prevKeys = new Set(before.bridges.map(key));
    const nextKeys = new Set(after.bridges.map(key));
    const entry = {
      schema: 2,
      ts: new Date().toISOString(),
      char: input.char,
      hash: input.hash,
      expected_count: input.expected_count,
      action: body.action || 'edit',
      added: after.bridges.filter(b => !prevKeys.has(key(b))),
      removed: before.bridges.filter(b => !nextKeys.has(key(b))),
      order_changed: JSON.stringify(before.order) !== JSON.stringify(after.order),
      reversed_changed: JSON.stringify(before.reversed) !== JSON.stringify(after.reversed),
      selected: body.selected || null,
      bridge_count: after.bridges.length,
      before: snapshot(before),
      after: snapshot(after),
    };
    fs.appendFileSync(
      path.join(dir, 'bridges', `wenjin-${input.char.codePointAt(0).toString(16)}-log.jsonl`),
      JSON.stringify(entry) + '\n');
  }
  return {endpoints, bridgeInput, bridgeState, bridgeRead, bridgeWrite, logEdit};
}
