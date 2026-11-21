// 候选管理：referenceFor / entry / inputFor / accepted / saveAutomatic / stored / summary / checked。
import fs from 'node:fs';
import path from 'node:path';
import {hasMisassignedCrossing} from '../lib/bridges/crossing-ownership.mjs';
import {loadFonts, extractGlyph} from '../lib/font-extract.mjs';
import {skeleton} from '../lib/production-core.mjs';
import {hasLeftRen, leftRenTemplate, componentBridgeTemplate} from '../lib/bridges/left-ren-template.mjs';

export function createCandidates(ctx, {generate, canApprove}) {
  const {root, dir, hash, read, write, files, catalog, catalogHash, algorithmHash, fontHashes, template} = ctx;
  const loading = new Map();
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
    if (review?.decision === 'automatic_pass' && !review.confirmed &&
        hasMisassignedCrossing(c.glyph, catalog.characters[c.char]?.sequence)) return null;
    return review && ['reviewed_pass', 'automatic_pass'].includes(review.decision) && glyph && JSON.stringify(glyph) === JSON.stringify(c.glyph) ? review : null;
  }
  function confirmedComponentSource(char) {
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
  function componentFor(target, source, slot, targetSlot = slot) {
    entry(source);
    const from = catalog.models[source]?.glyph, to = catalog.models[target]?.glyph;
    const local = (glyph, index) => glyph?.operator === '⿰' && [0, 1].includes(index) && glyph.operandList?.[index];
    const component = slot === null ? source : local(from, slot);
    if (!component || (slot === null && targetSlot === null) ||
        (targetSlot === null ? target : local(to, targetSlot)) !== component) throw Error('部件或位置不匹配');
    const defaultRen = slot === 0 && targetSlot === 0 && component === '亻' ? confirmedLeftRen() : null;
    if (defaultRen) return defaultRen;
    const candidate = confirmedComponentSource(source);
    if (candidate) {
      const slots = skeleton(source, catalog.models).flatMap((atom, i) =>
        slot === null || atom.path.includes(`${source}[${slot}]`) ? [i] : []);
      const template = componentBridgeTemplate(candidate, slot, slots);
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
    const positions = glyph?.operator === '⿰'
      ? glyph.operandList.map((component, slot) => ({component, slot}))
      : [{component: target, slot: null}];
    const templates = [];
    for (const {component, slot} of positions) {
      const sources = slot === null ? [] : [{char: component, sourceSlot: null}];
      for (const char of catalog.inverted[component] || []) {
        if (char === target) continue;
        const model = catalog.models[char]?.glyph;
        if (model?.operator !== '⿰') continue;
        for (const [sourceSlot, part] of model.operandList.entries()) {
          if (part === component && (slot === null || sourceSlot === slot)) sources.push({char, sourceSlot});
        }
      }
      for (const {char, sourceSlot} of sources) {
        if (!confirmedComponentSource(char)) continue;
        try {templates.push(componentFor(target, char, sourceSlot, slot));} catch {}
      }
    }
    if (glyph?.type === 'derived_component') {
      const source = confirmedComponentSource(glyph.source);
      const references = glyph.strokes.flatMap((stroke, target) =>
        stroke.feature === 'reference' ? [{target, source: stroke.index}] : []);
      if (source && references.length && references.every(ref => source.glyph.medians[ref.source]?.length >= 2)) {
        const template = {char: glyph.source, component: glyph.source, slot: null, sourceSlot: null,
          references, medians: source.glyph.medians,
          // A subset cannot safely inherit bridges shared with unreferenced strokes.
          bridges: new Set(references.map(ref => ref.source)).size === source.glyph.medians.length ? source.bridges : []};
        templates.push({...template, sha256: hash(JSON.stringify([source.revision, template]))});
      }
    }
    return templates;
  }
  function saveAutomatic(c) {
    if (c.status !== 'machine_pass' || !canApprove(c) || accepted(c)) return;
    const previous = read(files(c.char, 'reviews'));
    if (previous && ['needs_review', 'skipped', 'reviewed_pass'].includes(previous.decision)) return;
    write(path.join(dir, 'reviewed', c.char + '.json'), c.glyph);
    write(files(c.char, 'reviews'), {char: c.char, revision: c.revision, glyph_sha256: hash(JSON.stringify(c.glyph)), decision: 'automatic_pass', confirmed: false, confirmed_warnings: [], reason: '自动检查完全通过', updated_at: new Date().toISOString()});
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
      if(review?.decision==='automatic_pass'&&!review.confirmed&&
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
    const invalidAutomatic=saved?.decision==='automatic_pass'&&!saved.confirmed&&c?.reasons.includes('crossing_misassigned');
    // needs_review／skipped 是人工决定，与候选版本无关：重建后仍需展示，避免被当成“检查通过”。
    const review = approval || (!invalidAutomatic&&saved && (['needs_review', 'skipped'].includes(saved.decision) || (c && c.status !== 'stale' && saved.revision === c.revision)) ? saved : null);
    return {status: c?.status || 'not_generated', review: review?.decision || 'pending', accepted: !!approval, confirmed: !!review?.confirmed, reviewable: !approval && review?.decision !== 'needs_review' && review?.decision !== 'skipped' && canApprove(c), reason: review?.reason || '', reasons: c?.reasons || []};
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
      if (s.stroke !== i + 1 || s.median_points !== (candidate.glyph.medians[i]?.length || 0) || s.median_points_outside > s.median_points) throw Error('指标与候选笔画不一致');
    }
    if (JSON.stringify(metrics.empty_strokes) !== JSON.stringify(metrics.strokes.filter(s => s.area_px === 0).map(s => s.stroke)) || JSON.stringify(metrics.fragmented_strokes) !== JSON.stringify(metrics.strokes.filter(s => s.components_4 > 1).map(s => s.stroke))) throw Error('碎片或空笔画指标不一致');
    const reasons = [];
    if (metrics.missing_px > 3 || metrics.overflow_px > 3) reasons.push('composite_difference');
    if (metrics.empty_strokes.length) reasons.push('empty_strokes');
    if (metrics.fragmented_strokes.length) reasons.push('fragmented_strokes');
    if (metrics.strokes.some(s => s.median_points_outside)) reasons.push('median_points_outside');
    return reasons;
  }
  return {confirmedBi, componentFor, automaticComponentsFor, componentVersion, refreshComponentStatus, previousComponentFor, confirmedLeftRen, leftRenFor, referenceFor, entry, inputFor, accepted, saveAutomatic, stored, summary, checked};
}
