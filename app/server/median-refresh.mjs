// 中线按轮廓量的按需刷新（OpenSpec recompute-medians-from-outline，能力 accepted-median-refresh 与 design D21）：
// 一个字的中线换成按轮廓量的——已验收产物过与批量脚本同一套门禁，产物、验收记录、候选三份一起换（切分桥、逐笔轮廓、笔序不动），写回前备份；
// 未验收的存档候选只换候选（重跑判定更新状态，不自动落盘）。审查页加载一个字时先过这一道（/api/character → ensureFresh），
// 批量脚本 scripts/production/refresh-accepted-medians.mjs 对字表逐字调用同一个函数。
// 不留旧线的两类（任务 7.3 ②，用户 2026-12-11 定）：修桥区方向与新中线不一致的，方向标记按新中线重取后照样换；自动落盘未经人工确认、重判后要求复看的，
// 新中线只写进候选并置为待复看（queued），产物与验收记录不动，由人采纳或退回。只有门禁不过的字暂时留旧线（kept）。
// 已刷新的候选记 median_refresh {version, rules, …}：rules 是中线模块与像素覆盖模块的源码哈希，规则一改（D12–D20 都没升过版本号）
// 下次加载就重新按轮廓量；判为保留的也记一笔（kept），免得每次加载重算。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {outlineMedianForStroke, OUTLINE_MEDIAN_VERSION, strokeWitnessFor} from '../lib/bridges/outline-median.mjs';
import {resample, distance} from '../lib/bridges/shared.mjs';
import {directionMismatches, opposedStrokes, syncRegionDirections} from './candidate-directions.mjs';

const chord = m => m && m.length >= 2 ? [m.at(-1)[0] - m[0][0], m.at(-1)[1] - m[0][1]] : null;
import {measure, rasterize} from '../../scripts/technical-validation/raster-node.mjs';
import {productSha256} from '../lib/ai-prescreen.mjs';

// 规则指纹：按轮廓量中线用到的两个模块的源码哈希（前 12 位）。
export function medianRulesHash(root) {
  return crypto.createHash('sha256').update(['app/lib/bridges/outline-median.mjs', 'app/lib/bridges/median-coverage.mjs']
    .map(f => fs.readFileSync(path.join(root, f))).join('\n')).digest('hex').slice(0, 12);
}

const gap = (a, b) => { const x = resample(a), y = resample(b); return Math.max(...x.map(p => Math.min(...y.map(q => distance(p, q)))), ...y.map(p => Math.min(...x.map(q => distance(p, q))))); };

export function createMedianRefresh({ctx, candidates, bridge, root}) {
  const dir = ctx.dir, rules = medianRulesHash(root);
  const templateSource = JSON.parse(fs.readFileSync(path.join(root, 'scripts/radical-transfer-validation/inputs.json'), 'utf8')).source.char;
  const isCurrent = marker => marker?.version === OUTLINE_MEDIAN_VERSION && marker?.rules === rules;

  // row：{char, status: current｜updated｜kept｜skipped, reason?, kept?, replaced, deviations, uncovered, bulges, points}
  // acceptedOnly：批量脚本只处理已验收产物（未验收的字由 drive 重新生成）；审查页加载时 false（存档候选也换）
  function refreshChar(char, {apply = false, at = new Date().toISOString(), backupDir = null, force = false, acceptedOnly = false, allowTemplateSource = false} = {}) {
    const hex = char.codePointAt(0).toString(16);
    let pinnedSlots = new Set();
    const reviewed = ctx.read(path.join(dir, 'reviewed', char + '.json')), review = ctx.read(ctx.files(char, 'reviews')), cand = ctx.read(ctx.files(char, 'auto'));
    // 「已验收」按当前审批是否成立判（与 candidates.accepted() 的哈希核对同口径）：验收记录的产物哈希、候选字形哈希都要对得上存档候选。
    // 只看决定不够——修桥、重新生成之后旧记录的决定还在，审批早已不成立，照「已验收」刷新会把旧决定重新写有效
    const passDecision = !!(reviewed && review && ['reviewed_pass', 'automatic_pass'].includes(review.decision));
    const acceptedProduct = !!(passDecision && cand?.glyph && (!review.glyph_sha256 || review.glyph_sha256 === ctx.hash(JSON.stringify(cand.glyph)))
      && (!review.product_sha256 || review.product_sha256 === productSha256(cand)));
    const row = {char, status: 'skipped', reason: null, replaced: [], deviations: {}, uncovered: [null, null], bulges: [], points: null};
    const skip = reason => { row.reason = reason; return row; };
    const keep = reason => {
      row.status = 'kept'; row.reason = reason;
      // 保留的也记一笔，下次加载不再重算（规则变了哈希不同，自然会重算）
      if (apply) ctx.write(ctx.files(char, 'auto'), {...cand, median_refresh: {version: OUTLINE_MEDIAN_VERSION, rules, at, kept: reason, strokes: []}});
      return row;
    };
    if (acceptedOnly && !acceptedProduct) return skip(passDecision ? '验收记录与存档候选对不上（修订或产物哈希不同），先核对再刷新' : '没有已验收产物（不在本批处理范围）');
    if (!cand?.glyph?.strokes?.length || (acceptedProduct && !cand.path)) return skip(acceptedProduct ? '没有存档候选，无法同步' : '没有存档候选');
    if (!force && isCurrent(cand.median_refresh)) { row.status = 'current'; row.kept = cand.median_refresh.kept ?? null; row.replaced = cand.median_refresh.strokes ?? []; return row; }
    // 部件模板的来源产物（必 ← 珌）被移植输入按哈希钉住（scripts/radical-transfer-validation/inputs.json、data/components/必.json、context 启动校验）：
    // 刷新它会改哈希，服务端与脚本一起报「部件模板未准备或来源已变化」。要换它的中线，须重新生成并复核移植输入后再单独处理。
    // 所以默认跳过；批量脚本的 --template-source（allowTemplateSource）是唯一的入口，与重新生成移植输入、更新 必.json 的哈希在同一次改动里做完
    if (acceptedProduct && char === templateSource && !allowTemplateSource) return skip('部件模板的来源产物（移植输入钉住了这一版的哈希），须重新生成并复核移植输入后再刷新；批量脚本加 --template-source，与重新生成移植输入同一次做');
    const entry = candidates.entry(char);
    const strokes = acceptedProduct ? reviewed.strokes : cand.glyph.strokes, old = acceptedProduct ? reviewed.medians : cand.glyph.medians;
    if (strokes?.length !== entry.count || old?.length !== entry.count) return skip(`笔数 ${strokes?.length}／${old?.length} 与目录 ${entry.count} 不符`);
    if (acceptedProduct && JSON.stringify(reviewed) !== JSON.stringify(cand.glyph)) return skip('存档候选与冻结产物不一致（先核对再刷新）');
    // 草稿（修桥区存的 wenjin-<码点>.json）里整笔覆盖或手定端点的笔不动，与生成器的 outlineMedianPass 同一口径
    const draft = ctx.read(path.join(dir, 'bridges', `wenjin-${hex}.json`));
    const pinned = i => !!(draft?.median_overrides?.[i] || draft?.median_endpoints?.some(p => p.stroke === i));
    const features = entry.sequence.map(s => s[0]);
    const next = old.slice(), replaced = [], keptStrokes = {}, deviations = {};
    let flagsReset = null, queueReason = null;
    features.forEach((feature, i) => {
      if (pinned(i)) return;
      const r = outlineMedianForStroke(strokes[i], feature, old[i]);
      if (r.line) { next[i] = r.line; replaced.push(i + 1); deviations[i + 1] = +gap(old[i], r.line).toFixed(1); }
      else keptStrokes[i + 1] = r.reason;
    });
    if (!replaced.length) { row.replaced = []; return keep('各笔都是草稿整笔覆盖或手定端点，不动'); }
    // 见证只算换过的笔（草稿钉住的笔没有剖面，与生成器一致）
    const measuredAll = strokeWitnessFor(strokes, next, entry.sequence);
    pinnedSlots = new Set(features.flatMap((_, i) => pinned(i) ? [i] : []));
    if (Object.keys(keptStrokes).length) return keep(`第 ${Object.keys(keptStrokes).join('、')} 笔新中线未通过：${Object.values(keptStrokes).join('；')}`);
    // 整字栅格门禁：缺失／溢出不变、无中线越界点
    const original = rasterize([cand.path], 1024);
    const mOld = measure(strokes, original, old, 1024), mNew = measure(strokes, original, next, 1024);
    if (mNew.missing_px !== mOld.missing_px || mNew.overflow_px !== mOld.overflow_px) return keep(`缺失／溢出变了 ${mOld.missing_px}/${mOld.overflow_px} → ${mNew.missing_px}/${mNew.overflow_px}`);
    const outside = mNew.strokes.filter(s => s.median_points_outside).length;
    if (outside) return keep(`${outside} 笔新中线有越界点`);
    // 区域鼓包见证：按当前轮廓重算（桥与区域没变，鼓包是刷新前就有的），只报告不据此保留
    const witness = measuredAll.map((w, i) => pinnedSlots.has(i) ? null : w);
    const bulges = witness.flatMap((w, i) => (w?.bulges ?? []).map(b => ({stroke: i + 1, ...b})));
    // 同步候选：中线、区域中线、几何里与中线有关的项、来源与版本。方向标记 reversed[区域] 不动——它是修桥区的约定（相对重新提取的追踪中线要不要反转，
    // design D13），也是人工改过的方向（改了方向旧验收就不再沿用）；加载时的刷新把它重算会抹掉人工的改动。只核对：修桥区按现有标记展示的方向要与新产物中线
    // （书写方向）一致，不一致就保留旧中线（平点、竖、横折按笔名定的起笔端与参考方向相反的情形）；区域中线按现有标记把新产物中线反着存回。
    const glyph = acceptedProduct ? {char, strokes, medians: next} : {...cand.glyph, medians: next};
    const candidate = {...cand, glyph};
    const input = bridge.bridgeInput(char);
    if (input) {
      let state;
      try { state = bridge.bridgeState(input, candidate, undefined, null, strokes.map((s, i) => { try { return outlineMedianForStroke(s, entry.sequence[i][0], next[i]).line ?? null; } catch { return null; } })); } catch (error) { return keep(`修桥区状态取不到：${error?.message ?? error}`); }
      const order = state.order ?? candidate.order ?? [], n = order.length;
      const reversed = Array.isArray(candidate.reversed) && candidate.reversed.length === n ? candidate.reversed : Array(n).fill(false);
      const medians = Array(n).fill(null);
      order.forEach((region, slot) => { const line = candidate.glyph?.medians?.[slot]; medians[region] = chord(line) ? (reversed[region] ? [...line].reverse() : [...line]) : candidate.medians?.[region] ?? null; });
      candidate.reversed = reversed; candidate.medians = medians;
      let mismatches = directionMismatches(candidate, state);
      if (mismatches.length) {
        // 任务 7.3 ②（用户 2026-12-11 定：方向相反就是有错，不留旧线）：标记按重新提取的追踪中线相对新产物中线重取，修桥区的展示与播放随之按笔名方向；
        // 人工在修桥页改过的方向若与之相反，也以规则为准——当初人工是对的就算规则错，回画板改规则
        // 核对要用同步后的标记（state.reversed 是改动前的）：syncRegionDirections 返回的 mismatches 已按新标记算过
        const synced = syncRegionDirections(candidate, state, null);
        flagsReset = mismatches;
        mismatches = synced.mismatches;
        // 重取后仍不一致的，是新中线与这一笔的区域（追踪中线）走向相反：规则的错或产物切分的错，机器分不清——不保留旧线，进复看队列（下面 queued）
        if (mismatches.length) queueReason = `修桥区展示方向与新中线相反，方向标记按规则重取后仍不一致：第 ${mismatches.join('、')} 笔`;
        else queueReason = `方向标记与按规则重取的结果不同（人工在修桥页改过的方向以规则为准），第 ${flagsReset.join('、')} 笔`;   // 重取过标记就不直接换：人得看一眼
      }
      // 重取后仍不一致的（新中线与区域的走向相反：规则的错或切分的错），未验收的候选也带上阻断原因，判定不再自动通过、进复看队列；一致了就去掉旧的。
      // 只是重取过标记、重取后已一致的，已验收的按 7.3 ② 要人看一眼（queueReason 留着），未验收的候选本来就还没经过人，不为这个拦它
      // 明确画反的（余弦低于 -0.3）才算阻断原因；走向差得古怪但不是反的短笔不算
      const opposed = opposedStrokes(candidate, {...state, reversed: candidate.reversed});
      candidate.reasons = [...new Set([...(candidate.reasons ?? []).filter(r => r !== 'direction_mismatch'), ...(opposed.length ? ['direction_mismatch'] : [])])];
      if (!acceptedProduct && !opposed.length) queueReason = null;
    }
    if (cand.geometry) candidate.geometry = {...cand.geometry, median_uncovered_px: mNew.median_uncovered_px, strokes: (cand.geometry.strokes ?? []).map((s, i) => ({...s, median_points: next[i].length, median_points_outside: mNew.strokes[i].median_points_outside}))};
    candidate.median_source = OUTLINE_MEDIAN_VERSION;
    candidate.median_replaced = replaced;
    candidate.median_notes = {};
    candidate.stroke_witness = witness;
    candidate.median_refresh = {version: OUTLINE_MEDIAN_VERSION, rules, at, strokes: replaced, uncovered: [mOld.median_uncovered_px, mNew.median_uncovered_px], bulges: bulges.length, ...(flagsReset ? {flags_reset: flagsReset} : {})};
    candidate.revision = ctx.revisionFor(candidate);
    // 重跑判定：已验收且未经人工确认的自动落盘记录，重判后要求复看或带阻断原因的不刷新；未验收的候选重判后更新状态与原因
    const unconfirmedAuto = acceptedProduct && review.decision === 'automatic_pass' && !review.confirmed;
    if (acceptedProduct ? (unconfirmedAuto || cand.automatic_review || queueReason) : !!cand.geometry) {
      const measurementSource = candidate.measurement_source;
      candidate.measurement_source = 'browser';
      try { candidates.applyReviewGate(candidate); } finally { candidate.measurement_source = measurementSource; }
      // 任务 7.3 ②：自动落盘未经人工确认的字，重判后要求复看或带阻断原因的，不为保住自动通过而留旧线——新中线只写进候选、候选置为待复看，产物与验收记录不动，
        // 由人采纳（y：产物换成新中线）或退回（n）；只有门禁不过的字（上面那些 keep）暂时留旧线
        if (queueReason || (unconfirmedAuto && (candidate.status !== 'machine_pass' || candidate.automatic_review?.requires_review || candidate.automatic_review?.blocking?.length))) {
          const judged = `重判后不再自动通过：${candidate.status}${candidate.automatic_review?.blocking?.length ? ' 阻断 ' + candidate.automatic_review.blocking.join(',') : ''}${candidate.automatic_review?.reasons?.length ? ' 原因 ' + candidate.automatic_review.reasons.join(',') : ''}`;
          const why = [queueReason, unconfirmedAuto && candidate.status !== 'machine_pass' ? judged : null].filter(Boolean).join('；');
          candidate.median_refresh = {...candidate.median_refresh, pending_review: why};
          candidate.review = 'pending';
          // 进队列的候选不再是「已验收」，stored() 会按来源哈希判它过期：中线与判定已是当前的，来源哈希同步成当前的，页面上才能直接复看、不必先重建
          candidate.source = {...(candidate.source ?? {}), algorithm_hash: ctx.algorithmHash, catalog_hash: ctx.catalogHash, left_ren_template: candidates.leftRenFor?.(char)?.sha256 ?? null};
          Object.assign(row, {status: 'queued', reason: why, replaced, deviations, uncovered: [mOld.median_uncovered_px, mNew.median_uncovered_px], bulges, points: next.map(m => m.length), flags_reset: flagsReset});
          if (!apply) return row;
          if (backupDir) { const from = ctx.files(char, 'auto'), to = path.join(backupDir, 'auto', path.basename(from)); if (fs.existsSync(from)) { fs.mkdirSync(path.dirname(to), {recursive: true}); fs.copyFileSync(from, to); } }
          ctx.write(ctx.files(char, 'auto'), candidate);
          return row;
        }
    }
    Object.assign(row, {status: 'updated', replaced, deviations, uncovered: [mOld.median_uncovered_px, mNew.median_uncovered_px], bulges, points: next.map(m => m.length), flags_reset: flagsReset});
    if (!apply) return row;
    if (backupDir) for (const [folder, from] of [['reviewed', path.join(dir, 'reviewed', char + '.json')], ['reviews', ctx.files(char, 'reviews')], ['auto', ctx.files(char, 'auto')]]) {
      const name = path.basename(from); if (!fs.existsSync(from)) continue;
      const to = path.join(backupDir, folder, name); fs.mkdirSync(path.dirname(to), {recursive: true}); fs.copyFileSync(from, to);
    }
    if (acceptedProduct) {
      ctx.write(path.join(dir, 'reviewed', char + '.json'), glyph);
      ctx.write(ctx.files(char, 'reviews'), {...review, revision: candidate.revision, glyph_sha256: ctx.hash(JSON.stringify(glyph)), product_sha256: productSha256(candidate), median_refresh: candidate.median_refresh, updated_at: at});
    }
    // 未验收的候选只换中线、重判后更新状态与原因，不替人验收、也不自动落盘：修桥等改动之后审查要回到待定，自动落盘只走生成／检查／重判那几条路
    ctx.write(ctx.files(char, 'auto'), candidate);
    return row;
  }

  // 审查页加载时调用：写入，备份到 DATA_DIR/tmp/refresh-medians-onload-<日期>/；出错不挡页面（记日志、沿用旧中线）
  function ensureFresh(char) {
    try { return refreshChar(char, {apply: true, backupDir: path.join(dir, 'tmp', 'refresh-medians-onload-' + new Date().toISOString().slice(0, 10).replace(/-/g, ''))}); }
    catch (error) { console.error(`[median-refresh] ${char}：${error?.stack ?? error}`); return {char, status: 'error', reason: error?.message ?? String(error)}; }
  }
  return {refreshChar, ensureFresh, rules, templateSource};
}
