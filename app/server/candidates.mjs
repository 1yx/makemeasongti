// 候选管理：referenceFor / entry / inputFor / accepted / saveAutomatic / stored / summary / checked。
import fs from 'node:fs';
import path from 'node:path';
import {hasMisassignedCrossing} from '../lib/bridges/crossing-ownership.mjs';
import {CRITERION_VERSION,judgeAcceptance,validateCoverage} from '../lib/bridges/acceptance-judgment.mjs';
import {judgeWithPrior} from '../lib/acceptance-with-prior.mjs';
import {loadStrokePriors, priorMode} from '../lib/stroke-prior.mjs';
import {loadFonts, extractGlyph} from '../lib/font-extract.mjs';
import {skeleton} from '../lib/production-core.mjs';
import {hasLeftRen, leftRenTemplate, componentBridgeTemplate} from '../lib/bridges/left-ren-template.mjs';
import {productSha256, aiPrescreenVerdict} from '../lib/ai-prescreen.mjs';

export function createCandidates(ctx, {generate, canApprove}) {
  const {root, dir, hash, read, write, files, catalog, catalogHash, algorithmHash, fontHashes, template} = ctx;
  const loading = new Map();
  const TWO_OPERAND = new Set(['⿰', '⿱', '⿸', '⿺', '⿿']);
  let fontsCache;
  const getFonts = () => fontsCache ||= loadFonts(path.join(root, 'vendor/wenjin/ttf'));

  function referenceFor(char) {
    const file = path.join(root, 'vendor/makemeahanzi-medians', char + '.json');
    if (!fs.existsSync(file)) return null;
    const bytes = fs.readFileSync(file);
    const reference = JSON.parse(bytes);
    if (!Array.isArray(reference.medians) || !reference.medians.length || reference.medians.some(m => !Array.isArray(m) || m.length < 2 || m.some(p => !Array.isArray(p) || p.length !== 2 || p.some(v => !Number.isFinite(v)))))
      throw Error('参考中线格式无效');
    return {...reference, sha256: hash(bytes)};
  }
  function entry(char) {
    if (typeof char !== 'string' || [...char].length !== 1 || !catalog.characters[char]) throw Error('未知字符');
    return catalog.characters[char];
  }
  async function inputFor(char) {
    entry(char);
    if (!loading.has(char)) loading.set(char, (async () => {
      const cache = read(path.join(root, 'data/font-inputs', char.codePointAt(0).toString(16) + '.json'));
      if (cache && cache.path && fontHashes[cache.font_file] === cache.font_sha256) return {...cache, expected_count: entry(char).count};
      const data = extractGlyph(getFonts(), char); // 命中时直接提取并落盘缓存（同 Python 版行为）
      const file = path.join(root, 'data/font-inputs', char.codePointAt(0).toString(16) + '.json');
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file + `.${process.pid}.tmp`, JSON.stringify(data));
      fs.renameSync(file + `.${process.pid}.tmp`, file);
      return {...data, expected_count: entry(char).count};
    })().catch(e => {loading.delete(char); throw e;}));
    return loading.get(char);
  }
  function accepted(c) {
    if (!c) return null;
    const review = read(files(c.char, 'reviews'));
    const glyph = read(path.join(dir, 'reviewed', c.char + '.json'));
    if (review?.glyph_sha256 && review.glyph_sha256 !== hash(JSON.stringify(c.glyph))) return null;
    if (review?.decision === 'automatic_pass' && !review.confirmed) {
      // 当前判据版本的记录以写入时的共享判定为准；旧记录沿用读取时的播放告警与交叉检查，由历史复判按版本重新分类。
      if (c.automatic_review?.criterion === CRITERION_VERSION) {
        if (c.automatic_review.glyph_sha256 !== hash(JSON.stringify(c.glyph)) || c.automatic_review.requires_review || c.automatic_review.blocking.length) return null;
      } else if (c.reasons?.includes('stroke_playback_review') || hasMisassignedCrossing(c.glyph, catalog.characters[c.char]?.sequence)) return null;
    }
    return review && ['reviewed_pass', 'automatic_pass'].includes(review.decision) && glyph && JSON.stringify(glyph) === JSON.stringify(c.glyph) ? review : null;
  }
  function confirmedComponentSource(char) {
    if (read(files(char, 'reviews'))?.confirmed !== true) return null;
    const candidate = read(files(char, 'auto'));
    const review = accepted(candidate);
    return review?.confirmed === true && review.revision === candidate.revision &&
      fontHashes[candidate.font_file] === candidate.font_sha256 ? candidate : null;
  }
  function confirmedBi() {
    const source = template.source.char;
    const review = read(files(source, 'reviews'));
    const final = path.join(dir, 'reviewed', source + '.json');
    return review?.confirmed === true && ['reviewed_pass', 'automatic_pass'].includes(review.decision) &&
      review.glyph_sha256 === template.source.template_sha256 && fs.existsSync(final) &&
      hash(fs.readFileSync(final)) === template.source.template_sha256 ? template : null;
  }
  let sourceVersion, confirmedRen = null;
  function confirmedLeftRen() {
    const source = '亿';
    const sourceFiles = [files(source, 'reviews'), files(source, 'auto'), path.join(dir, 'reviewed', source + '.json')];
    const version = sourceFiles.map(file => {
      const stat = fs.statSync(file, {throwIfNoEntry: false});
      return stat ? `${stat.ino}:${stat.mtimeMs}:${stat.size}` : '';
    }).join('|');
    if (version !== sourceVersion) {
      confirmedRen = null;
      const candidate = confirmedComponentSource(source);
      if (candidate) {
        const template = leftRenTemplate(candidate);
        if (template) confirmedRen = {...template, sha256: hash(JSON.stringify([candidate.hash, template]))};
      }
      sourceVersion = version;
    }
    return confirmedRen;
  }
  const leftRenFor = char => char !== '亿' && hasLeftRen(catalog.models[char]) ? confirmedLeftRen() : null;
  // Index immediate operands, including private-use variants that have no standalone entry.
  const occurrences = new Map(), derivedChildren = new Map(), splicedParents = new Map();
  function append(map, key, value) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  }
  for (const [char, {glyph}] of Object.entries(catalog.models)) {
    if (glyph?.type === 'spliced_component' && catalog.characters[char])
      glyph.operandList.forEach((part, slot) => append(splicedParents, part, {char, slot}));
    if (glyph?.type === 'derived_component') append(derivedChildren, glyph.source, char);
    if (glyph?.operator === '⿰' && catalog.characters[char])
      glyph.operandList.forEach((component, slot) => append(occurrences, component, {char, slot}));
  }
  function relation(from, to) {
    const forward = catalog.models[to]?.glyph;
    const reverse = catalog.models[from]?.glyph;
    const invert = !(forward?.type === 'derived_component' && forward.source === from);
    const derived = invert ? reverse : forward;
    if (derived?.type !== 'derived_component' || derived.source !== (invert ? to : from)) return [];
    const refs = derived.strokes.flatMap((stroke, index) => stroke.feature !== 'reference' ? [] :
      [invert ? {target: stroke.index, source: index} : {target: index, source: stroke.index}]);
    return new Set(refs.map(ref => ref.target)).size === refs.length ? refs : [];
  }
    function spliceTemplate(source, whole, slot, reverse) {
      const candidate=confirmedComponentSource(source);
      if(!candidate)return;
      const slots=skeleton(whole,catalog.models).flatMap((atom,i)=>atom.path.includes(`${whole}[${slot}]`)?[i]:[]);
      const medians=reverse?slots.map(i=>candidate.glyph.medians[i]):candidate.glyph.medians;
      if(!slots.length||slots.length!==medians.length||medians.some(m=>!m?.length))return;
      const component=catalog.models[whole].glyph.operandList[slot];
      const template={kind:reverse?'spliced_reverse':'spliced',char:source,component,sourceSlot:reverse?slot:null,
        slot:reverse?null:slot,medians,bridges:reverse?[]:candidate.bridges,
        references:slots.map((target,source)=>({target:reverse?source:target,source}))};
      return {...template,sha256:hash(JSON.stringify([candidate.revision,template]))};
    }
  function componentFor(target, source, slot, targetSlot = slot) {
    entry(source);
    const from = catalog.models[source]?.glyph, to = catalog.models[target]?.glyph;
    if(slot===null && to?.type==='spliced_component' && to.operandList[targetSlot]===source ||
       targetSlot===null && from?.type==='spliced_component' && from.operandList[slot]===target){
      const reverse=targetSlot===null;
      const template=spliceTemplate(source,reverse?source:target,reverse?slot:targetSlot,reverse);
      if(template)return template;
      throw Error('拼接部件缺少可用的人工确认来源');
    }
    // 两操作数结构（⿰ ⿱ ⿸ ⿺ ⿿）的槽位都按操作数下标取；⿰ 以外的来源是 OpenSpec complete-stroke-junction-cuts 放宽进来的。
    const local = (glyph, index) => TWO_OPERAND.has(glyph?.operator) && [0, 1].includes(index) && glyph.operandList?.[index];
    const component = slot === null ? source : local(from, slot);
    const destination = targetSlot === null ? target : local(to, targetSlot);
    if (!component || !destination || (slot === null && targetSlot === null && component === destination)) throw Error('部件或位置不匹配');
    if (component !== destination) {
      const references = relation(component, destination);
      const candidate = references.length && confirmedComponentSource(source);
      if (!candidate) throw Error('派生关系无可用的人工确认来源');
      const slots = skeleton(source, catalog.models).flatMap((atom, i) =>
        slot === null || atom.path.includes(`${source}[${slot}]`) ? [i] : []);
      const localSource = slot === null ? {medians:candidate.glyph.medians, bridges:candidate.bridges}
        : componentBridgeTemplate(candidate, slot, slots);
      if (!localSource || !references.every(ref => localSource.medians[ref.source]?.length >= 2))
        throw Error('派生来源笔画不完整');
      const template = {char:source, component:destination, sourceSlot:slot, slot:targetSlot,
        references, medians:localSource.medians, bridges:localSource.bridges};
      return {...template, sha256:hash(JSON.stringify([candidate.revision, template]))};
    }
    const defaultRen = slot === 0 && targetSlot === 0 && component === '亻' ? confirmedLeftRen() : null;
    if (defaultRen) return defaultRen;
    const candidate = confirmedComponentSource(source);
    if(!candidate && slot===null){
      const current=read(files(source,'auto')),review=accepted(current);
      if(review?.confirmed && review.glyph_sha256===hash(JSON.stringify(current.glyph)) &&
          fontHashes[current.font_file]===current.font_sha256){
        const medians=current.glyph.medians;
        const template={char:source, component, sourceSlot:null, slot:targetSlot,kind:'correspondence',
          medians,bridges:[],references:medians.map((_,index)=>({source:index,target:index}))};
        return {...template,sha256:hash(JSON.stringify([review.glyph_sha256,template]))};
      }
    }
    if (candidate) {
      const slots = skeleton(source, catalog.models).flatMap((atom, i) =>
        slot === null || atom.path.includes(`${source}[${slot}]`) ? [i] : []);
      const template = componentBridgeTemplate(candidate, slot, slots, slot===null || targetSlot===null || slots.some(i=>candidate.sequence?.[i]?.[0]==='横撇'));
      if (template) {
        const identity = [candidate.hash, template, slot];
        if (targetSlot !== slot) identity.push(targetSlot);
        return {...template, char: source, component, sourceSlot: slot, slot: targetSlot, sha256: hash(JSON.stringify(identity))};
      }
    }
    throw Error(`「${source}」此位置没有人工确认且可复用的部件模板`);
  }
  function previousComponentFor(target, previous) {
    if (!previous) return null;
    const {char, component, slot} = previous;
    let sourceSlot = previous.sourceSlot;
    if (sourceSlot === undefined) {
      const operands = catalog.models[char]?.glyph.operandList;
      if (char === component) sourceSlot = null;
      else if (operands?.[slot] === component) sourceSlot = slot;
      else if (operands?.indexOf(component) === operands?.lastIndexOf(component)) sourceSlot = operands?.indexOf(component);
    }
    try {return componentFor(target, char, sourceSlot, slot);}
    catch {return null;}
  }
  function automaticComponentsFor(target) {
    const glyph = catalog.models[target]?.glyph;
    // ⿰ 目标只收 ⿰ 来源、同下标槽位（清单与从前逐项相同）；⿱ ⿸ ⿺ ⿿ 的目标按同名操作数收任何两操作数结构的来源，
    // 来源槽位可以不同（腐 ⿸府肉 收 俯 ⿰亻府 的 府@1→@0），范围取不到时生成侧退到槽位对应模板。
    const leftRight = glyph?.operator === '⿰';
    // 整字位置（slot 为空）从前就有，保留；两操作数结构再加按操作数的槽位位置。
    // TWO_OPERAND_TEMPLATES=off 关掉放宽（⿱ ⿸ ⿺ ⿿ 目标退回只找整字来源）。
    const widen = process.env.TWO_OPERAND_TEMPLATES !== 'off' && TWO_OPERAND.has(glyph?.operator);
    const positions = leftRight
      ? glyph.operandList.map((component, slot) => ({component, slot}))
      : [{component: target, slot: null}, ...(widen ? glyph.operandList.map((component, slot) => ({component, slot})) : [])];
    const templates = [];
    for (const {component, slot} of positions) {
      const sources = slot === null ? [] : [{char: component, sourceSlot: null}];
      for (const char of catalog.inverted[component] || []) {
        if (char === target) continue;
        const model = catalog.models[char]?.glyph;
        // 整字位置（slot 为空）与 ⿰ 目标只收 ⿰ 来源（与从前相同）；非 ⿰ 两操作数目标的槽位位置才收任何两操作数结构的来源。
        if (slot === null || leftRight || !widen ? model?.operator !== '⿰' : !TWO_OPERAND.has(model?.operator)) continue;
        for (const [sourceSlot, part] of model.operandList.entries()) {
          if (part !== component) continue;
          if (slot === null || (leftRight ? sourceSlot === slot : true)) sources.push({char, sourceSlot});
        }
      }
      for (const {char, sourceSlot} of sources) {
        if (read(files(char,'reviews'))?.confirmed!==true) continue;
        try {templates.push(componentFor(target, char, sourceSlot, slot));} catch {}
      }
    }
    for (const {component, slot} of positions) {
      const model = catalog.models[component]?.glyph;
      const related = [...(derivedChildren.get(component) || [])];
      if (model?.type === 'derived_component') related.unshift(model.source);
      for (const part of related) {
        const sources = [...(occurrences.get(part) || [])];
        if (catalog.characters[part]) sources.unshift({char:part, slot:null});
        for (const source of sources) {
          if (source.char === target || (slot !== null && source.slot !== null && slot !== source.slot)) continue;
          if (!confirmedComponentSource(source.char)) continue;
          try {templates.push(componentFor(target,source.char,source.slot,slot));} catch {}
        }
      }
    }
    function addSplice(source,whole,slot,reverse) {
      const template=spliceTemplate(source,whole,slot,reverse);
      if(template)templates.push(template);
    }
    if(glyph?.type==='spliced_component')
      glyph.operandList.forEach((part,slot)=>addSplice(part,target,slot,false));
    for(const parent of splicedParents.get(target)||[])addSplice(parent.char,parent.char,parent.slot,true);
    return templates;
  }
  function applyReviewGate(c) {
    if(!c.geometry)return;
    if (c.measurement_source === 'node' || c.geometry.measurement_source === 'node') {
      delete c.automatic_review;
      c.status = 'awaiting_geometry';
      return;
    }
    validateCoverage(c.geometry);
    let atoms=null;
    try{atoms=skeleton(c.char,catalog.models);}catch{}
    const inputs={char:c.char,glyph:c.glyph,sequence:entry(c.char).sequence,geometry:c.geometry,reasons:c.reasons,log:c.log,
      reference:referenceFor(c.char)?.medians,guide:c.guide,revision:c.revision,atoms,shoulder_checks:c.shoulder_checks};
    // 已登记逐笔先验（STROKE_PRIOR）：off 时与从前逐字段相同；report／enforce 时先算先验再套结论。索引只读现成的，缺失不在这里构建。
    // 约定检查（口日竖到顶到底、交叉块归竖）总是跑；先验按开关、索引缺失不算。什么都不命中时判定与从前逐字段相同。
    const mode=priorMode(),priors=mode==='off'?null:loadStrokePriors(dir,{root,rebuild:false});
    const outline=priors?read(path.join(root,'data','font-inputs',c.char.codePointAt(0).toString(16)+'.json'))?.path:null;
    c.automatic_review=judgeWithPrior(inputs,{mode,conventions:{catalog},...(priors&&outline?{prior:{char:c.char,glyph:c.glyph,sequence:inputs.sequence,catalog,outline,priors,guide:c.guide}}:{})});
    c.prior=c.automatic_review.prior??null;
    if(!c.automatic_review.conventions)delete c.conventions;else c.conventions=c.automatic_review.conventions;
    c.reasons=c.automatic_review.reasons;
    // 先验通过（enforce）时软原因仍在 reasons 里作出处，但不再要求人工：按判定结论定状态。
    const satisfied=mode==='enforce'&&c.prior?.verdict==='pass'&&c.automatic_review.verdict==='machine_pass';
    c.status=c.reasons.length&&!satisfied?'needs_review':'machine_pass';
  }
  function saveAutomatic(c) {
    if (c.status !== 'machine_pass' || !canApprove(c) || accepted(c)) return;
    const previous = read(files(c.char, 'reviews'));
    if (previous && ['needs_review', 'skipped', 'reviewed_pass'].includes(previous.decision)) {
      // 历史复判写入的待修（rejudged、未经人工确认）在候选重新生成并通过当前判据后允许再次自动落盘；人工决定仍受保护。
      if (!(previous.decision === 'needs_review' && previous.rejudged && previous.confirmed === false)) return;
    }
    write(path.join(dir, 'reviewed', c.char + '.json'), c.glyph);
    write(files(c.char, 'reviews'), {char: c.char, revision: c.revision, glyph_sha256: hash(JSON.stringify(c.glyph)), product_sha256: productSha256(c), decision: 'automatic_pass', confirmed: false, confirmed_warnings: [], reason: '自动检查完全通过', updated_at: new Date().toISOString(),
      // 对这张图仍有效的 AI 预审记录随写保留（自动落盘不是人的判断，不该抹掉另一条判断）。
      ...(aiPrescreenVerdict(c, previous) ? {ai_prescreen: previous.ai_prescreen} : {})});
  }
  const componentVersion = char => hash(JSON.stringify(automaticComponentsFor(char).map(t=>t.sha256)));
  function refreshComponentStatus(char, candidate) {
    if (!candidate || accepted(candidate) || fs.existsSync(path.join(dir,'bridges',`wenjin-${char.codePointAt(0).toString(16)}.json`))) return candidate;
    if (candidate.source?.component_templates !== componentVersion(char)) {
      candidate.status='stale';
      candidate.reasons=[...new Set([...candidate.reasons,'candidate_outdated'])];
    }
    return candidate;
  }
  function stored(char) {
    entry(char);
    const c = read(files(char, 'auto'));
    if (c && !accepted(c) && (c.source?.catalog_hash !== catalogHash || c.source?.algorithm_hash !== algorithmHash || (c.source?.left_ren_template ?? null) !== (leftRenFor(char)?.sha256 ?? null) || c.font_file && c.font_sha256 !== fontHashes[c.font_file] || c.reference?.sha256 && c.reference.sha256 !== referenceFor(char)?.sha256)) {
      c.status = 'stale'; c.reasons = [...new Set([...c.reasons, 'candidate_outdated'])];
    }
    if (c && !accepted(c) && hasMisassignedCrossing(c.glyph, catalog.characters[char]?.sequence)) {
      c.reasons = [...new Set([...c.reasons, 'crossing_misassigned'])];
      if (c.status === 'machine_pass') c.status = 'needs_review';
      const review=read(files(char,'reviews'));
      // 仅撤回与当前产物同版本的旧自动验收（一次性强制重建）；重建后仍误判的稳定为 needs_review，避免无限重建循环。
      if(review?.decision==='automatic_pass'&&!review.confirmed&&review.revision===c.revision&&
          !fs.existsSync(path.join(dir,'bridges',`wenjin-${char.codePointAt(0).toString(16)}.json`))){
        c.status='stale';
        c.reasons=[...new Set([...c.reasons,'candidate_outdated'])];
      }
    }
    return c;
  }
  function summary(char) {
    const c = stored(char);
    const saved = read(files(char, 'reviews'));
    const approval = accepted(c);
    const invalidAutomatic=saved?.decision==='automatic_pass'&&!saved.confirmed&&c?.reasons.some(r=>['stroke_playback_review','crossing_misassigned'].includes(r))
      &&!(c.automatic_review?.prior?.verdict==='pass'&&c.status==='machine_pass');
    // needs_review／skipped 是人工决定，与候选版本无关：重建后仍需展示，避免被当成“检查通过”。
    const review = approval || (!invalidAutomatic&&saved && (['needs_review', 'skipped'].includes(saved.decision) || (c && c.status !== 'stale' && saved.revision === c.revision)) ? saved : null);
    return {status: c?.status || 'not_generated', review: review?.decision || 'pending', accepted: !!approval, confirmed: !!review?.confirmed, reviewable: !approval && review?.decision !== 'needs_review' && review?.decision !== 'skipped' && canApprove(c), reason: review?.reason || '', reasons: c?.reasons || [], rejudged: review?.rejudged === true,
      // 历史记录原样给页面只读展示（区分机器复判与人工意见）；不批量改写旧文案。
      previous: saved ? {decision: saved.decision, reason: saved.reason || '', rejudged: saved.rejudged === true, revision: saved.revision, updated_at: saved.updated_at} : null};
  }
  function checked(metrics, candidate) {
    const n = candidate.glyph.strokes.length;
    if (!metrics || !Array.isArray(metrics.strokes) || metrics.strokes.length !== n) throw Error('几何检查结果不完整');
    for (const key of ['ink_px', 'missing_px', 'overflow_px']) if (!Number.isInteger(metrics[key]) || metrics[key] < 0 || metrics[key] > 1024 * 1024) throw Error('几何指标无效');
    if (metrics.ink_px === 0) throw Error('原字形为空');
    if (metrics.missing_px > metrics.ink_px || metrics.ink_px + metrics.overflow_px > 1024 * 1024) throw Error('合成指标不一致');
    for (const key of ['empty_strokes', 'fragmented_strokes']) if (!Array.isArray(metrics[key]) || metrics[key].some(i => !Number.isInteger(i) || i < 1 || i > n)) throw Error('笔画检查无效');
    for (const [i, s] of metrics.strokes.entries()) {
      for (const k of ['area_px', 'components_4', 'median_points_outside', 'median_points']) if (!Number.isInteger(s[k]) || s[k] < 0 || s[k] > 1024 * 1024) throw Error('逐笔指标无效');
      // small_components 由 measure 给出；旧脚本手写的指标可缺省（按 0 计）。
      if (s.small_components !== undefined && (!Number.isInteger(s.small_components) || s.small_components < 0 || s.small_components > s.components_4)) throw Error('逐笔指标无效');
      if (s.stroke !== i + 1 || s.median_points !== (candidate.glyph.medians[i]?.length || 0) || s.median_points_outside > s.median_points) throw Error('指标与候选笔画不一致');
    }
    // 碎片口径与审查页 geometry.js 一致：单笔须有两个及以上面积 ≥20 px 的连通分量，噪声岛（small_components）不计。
    if (JSON.stringify(metrics.empty_strokes) !== JSON.stringify(metrics.strokes.filter(s => s.area_px === 0).map(s => s.stroke)) || JSON.stringify(metrics.fragmented_strokes) !== JSON.stringify(metrics.strokes.filter(s => s.components_4 - (s.small_components ?? 0) > 1).map(s => s.stroke))) throw Error('碎片或空笔画指标不一致');
    const reasons = [];
    if (metrics.missing_px > 3 || metrics.overflow_px > 3) reasons.push('composite_difference');
    if (metrics.empty_strokes.length) reasons.push('empty_strokes');
    if (metrics.fragmented_strokes.length) reasons.push('fragmented_strokes');
    if (metrics.strokes.some(s => s.median_points_outside)) reasons.push('median_points_outside');
    return reasons;
  }
  return {applyReviewGate,confirmedBi, componentFor, automaticComponentsFor, componentVersion, refreshComponentStatus, previousComponentFor, confirmedLeftRen, leftRenFor, referenceFor, entry, inputFor, accepted, saveAutomatic, stored, summary, checked};
}
