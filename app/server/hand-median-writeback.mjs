// 画板保存写回（OpenSpec recompute-medians-from-outline，design D26）：用户在中线画板保存某一笔的手画中线后，不必等 Agent——
// 这一笔立刻换进该字的存档候选（已验收的连产物与验收记录一起换），并以修桥草稿里的整笔中线覆盖（median_overrides，按笔序槽位）钉住：
// 之后重新生成（generate 用草稿里的覆盖替换这一笔）、按需刷新（草稿钉住的笔不动）都不再改它。
// 门禁与生成端同一条：手画的每个点都要落在这一笔的区域轮廓内（区域原始轮廓的奇偶包含）；落在边上的点离轮廓不到 2 个单位时收进轮廓（拖到边上差一个像素是常事），
// 再往外的不写回、说明原因，候选、草稿、记录都不动。
// 没有草稿时从候选自己的切分建一份（桥、笔序、方向、精度设置照抄），再钉这一笔；草稿建好先过一遍 bridgeState，取不到状态就撤回。
import fs from 'node:fs';
import path from 'node:path';
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';
import {productSha256} from '../lib/ai-prescreen.mjs';

export function createHandMedianWriteback({ctx, bridge}) {
  const draftFile = char => path.join(ctx.dir, 'bridges', `wenjin-${char.codePointAt(0).toString(16)}.json`);
  const readJson = file => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;

  // 与 generate.mjs 末段同一判定：用区域原始轮廓（最终笔画路径里的接口面小环会被奇偶规则当成孔）
  const INSIDE_NUDGE = 2;
  // 返回该轮廓的奇偶包含判定函数；算不出多边形时返回 null
  function containment(regionPath) {
    try {
      const polys = tool.svg.convertSVGPathToPaths(regionPath).map(p => tool.svg.getPolygonApproximation(p, 4));
      return pt => polys.filter(poly => tool.svg.polygonContainsPoint(poly, pt)).length % 2 === 1;
    } catch { return null; }
  }
  // 落在边上的点：在 1 单位的网格上找最近的轮廓内点（最多 INSIDE_NUDGE 个单位），找不到返回 null
  function nudge(inside, pt) {
    for (let r = 1; r <= INSIDE_NUDGE; r++) for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r || Math.hypot(dx, dy) > INSIDE_NUDGE) continue;
      const q = [pt[0] + dx, pt[1] + dy];
      if (inside(q)) return q;
    }
    return null;
  }

  // 返回 {applied, reason?, accepted?, revision?, count?}
  function apply(char, stroke, line, {at = new Date().toISOString()} = {}) {
    const cand = ctx.read(ctx.files(char, 'auto'));
    if (!cand?.glyph?.medians?.length) return {applied: false, reason: '这个字还没有存档候选，先在审查页生成'};
    const i = stroke - 1;
    if (!cand.glyph.medians[i]) return {applied: false, reason: `第 ${stroke} 笔不在候选里`};
    if (!Array.isArray(line) || line.length < 2 || line.some(p => !Array.isArray(p) || p.length !== 2 || p.some(v => typeof v !== 'number' || !Number.isFinite(v)))) return {applied: false, reason: '手画中线须是至少两个 [x, y] 的数字对'};
    const hasRegions = Array.isArray(cand.raw) && cand.raw.length === cand.glyph.strokes.length && Array.isArray(cand.order) && cand.order.length === cand.glyph.strokes.length;
    const region = hasRegions ? cand.raw[cand.order[i]] : cand.glyph.strokes[i];
    const inside = containment(region);
    if (!inside) return {applied: false, reason: '取不到这一笔的区域轮廓，没有写回'};
    const points = [], nudged = [];
    for (const [k, p] of line.entries()) {
      const q = [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];
      if (inside(q)) { points.push(q); continue; }
      const pulled = nudge(inside, q);
      if (!pulled) return {applied: false, reason: `手画中线第 ${k + 1} 个点落在这一笔的轮廓之外，没有写回；如果这一笔的区域变过，先在审查页重新生成`};
      points.push([Math.round(pulled[0] * 10) / 10, Math.round(pulled[1] * 10) / 10]); nudged.push(k + 1);
    }

    const input = bridge.bridgeInput(char);
    if (!input) return {applied: false, reason: '取不到这个字的字形输入，没有写回'};
    const file = draftFile(char), previousDraft = readJson(file);
    // 草稿是别的字形版本的（哈希对不上）就不沿用
    const base = previousDraft && previousDraft.hash === input.hash ? previousDraft : null;
    const draft = base ? {...base} : {
      id: input.id, char, font: input.font, hash: input.hash,
      bridges: cand.bridges ?? [], automatic_bridges: cand.automatic_bridges ?? [], recover_junctions: cand.recover_junctions,
      preserve_bridges: cand.preserve_bridges ?? [], cap_precision: cand.cap_precision, cut_style: cand.cut_style, auto_recovery: cand.auto_recovery,
      order: cand.order, reversed: cand.reversed, reference: cand.reference ?? null, extra_endpoints: cand.extra_endpoints ?? [],
    };
    // 整笔覆盖与手定端点不并存：同一笔以整笔覆盖为准
    if (Array.isArray(draft.median_endpoints)) draft.median_endpoints = draft.median_endpoints.filter(p => p.stroke !== i);
    draft.median_overrides = {...(draft.median_overrides ?? {}), [i]: points};
    draft.updated_at = at;
    ctx.write(file, draft);
    let pinned;
    try { pinned = bridge.bridgeState(input, draft); }
    catch (error) {
      if (base) ctx.write(file, previousDraft); else fs.rmSync(file, {force: true});
      return {applied: false, reason: `钉进草稿后取不到切分状态（${error.message}），已撤回，没有写回`};
    }
    // 区域数与笔数相符时记下这一笔覆盖所在区域的轮廓哈希（bridge-store 的 override_regions）：之后改桥、区域数来回变，覆盖靠它找回同一块墨的槽位
    if (Array.isArray(pinned.order) && pinned.order.length === ctx.catalog.characters[char]?.count && pinned.raw[pinned.order[i]] != null) {
      draft.override_regions = {...(draft.override_regions ?? {}), [i]: ctx.hash(pinned.raw[pinned.order[i]])};
      ctx.write(file, draft);
    }

    const glyph = {...cand.glyph, medians: cand.glyph.medians.map((m, k) => k === i ? points : m)};
    const next = {...cand, glyph};
    // 修桥面板的区域中线按现有方向标记存（展示方向相对追踪中线要不要反转）
    const regionIndex = hasRegions ? cand.order[i] : i;
    if (Array.isArray(next.medians) && next.medians[regionIndex]) {
      const flipped = Array.isArray(cand.reversed) && cand.reversed[regionIndex];
      next.medians = next.medians.map((m, k) => k === regionIndex ? (flipped ? [...points].reverse() : points) : m);
    }
    // 草稿钉住的笔没有剖面（与生成端一致），旧中线的鼓包见证不能留
    if (Array.isArray(next.stroke_witness) && next.stroke_witness.length === glyph.medians.length) next.stroke_witness = next.stroke_witness.map((w, k) => k === i ? null : w);
    next.hand_medians = [...new Set([...(cand.hand_medians ?? []), stroke])].sort((a, b) => a - b);
    next.revision = ctx.revisionFor(next);
    // 几何里与中线有关的项是旧中线的：清掉，审查页打开时按新版本重量（awaiting_geometry 时页面自动补一次浏览器端检查）
    next.geometry = null; next.measurement_source = null; delete next.automatic_review; next.prior = null;
    next.status = 'awaiting_geometry'; next.reasons = [];
    ctx.write(ctx.files(char, 'auto'), next);

    const product = ctx.read(path.join(ctx.dir, 'reviewed', char + '.json')), review = ctx.read(ctx.files(char, 'reviews'));
    const wasAccepted = !!(product && review && ['reviewed_pass', 'automatic_pass'].includes(review.decision) && JSON.stringify(product) === JSON.stringify(cand.glyph));
    if (wasAccepted) {
      // 已验收的：产物换这一笔，验收记录的修订、字形哈希、产物哈希跟着改（accepted() 三项都核），决定与确认不动——与按需刷新同步记录的做法一致
      ctx.write(path.join(ctx.dir, 'reviewed', char + '.json'), glyph);
      ctx.write(ctx.files(char, 'reviews'), {...review, revision: next.revision, glyph_sha256: ctx.hash(JSON.stringify(glyph)), product_sha256: productSha256(next), updated_at: at});
    }
    return {applied: true, char, stroke, count: points.length, nudged: nudged.length ? nudged : undefined, nudgeLimit: INSIDE_NUDGE, accepted: wasAccepted, revision: next.revision};
  }

  // 删除保存：撤掉草稿里的整笔覆盖。候选与产物不动，下一次重新生成或按需刷新时这一笔按规则重量。
  function remove(char, stroke) {
    const file = draftFile(char), draft = readJson(file);
    if (!draft?.median_overrides || !(stroke - 1 in draft.median_overrides)) return {applied: false};
    const overrides = {...draft.median_overrides}; delete overrides[stroke - 1];
    const marks = {...(draft.override_regions ?? {})}; delete marks[stroke - 1];
    const next = {...draft, updated_at: new Date().toISOString()};
    if (Object.keys(overrides).length) next.median_overrides = overrides; else delete next.median_overrides;
    if (Object.keys(marks).length) next.override_regions = marks; else delete next.override_regions;
    ctx.write(file, next);
    return {applied: true, char, stroke};
  }

  return {apply, remove};
}
