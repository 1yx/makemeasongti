// 统一服务端：React 前端 + 全部 API。路由层，逻辑在 app/lib/ 模块。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {generate} from '../lib/production-core.mjs';
import {canApprove} from '../lib/review-policy.mjs';
import {buildReviewRecord} from './review-record.mjs';
import {applyPixelPatches} from '../../scripts/technical-validation/pixel-patches.mjs';
import {bridgeToward, extract, endpointsFor, validateBridges, mergePieces, crossingBridge, splitPathAtPoint, lineContourCrossings, applyExtraEndpoints} from '../lib/bridge-core.mjs';
import {validateManual} from '../lib/manual-core.mjs';
import {createContext} from './context.mjs';
import {createCandidates} from './candidates.mjs';
import {loadStrokePriors, priorMode} from '../lib/stroke-prior.mjs';
import {createBridgeStore} from './bridge-store.mjs';
import {measureCandidate, measurementDiff} from './measure.mjs';
import {repairFragmentedStrokes} from '../lib/bridges/fragment-repair.mjs';
import {repairCompositeMissing} from '../lib/bridges/composite-repair.mjs';
import {pullOutsideMedianPoints} from '../lib/bridges/median-outside.mjs';
import {outlineMedianForStroke, witnessBandsFor} from '../lib/bridges/outline-median.mjs';
import {tracerRelative} from './candidate-directions.mjs';
import {createTransferSample,sampleChars} from './transfer-sample.mjs';
import {createStatusIndex} from './status-index.mjs';
import {createQuickReview} from './quick-review.mjs';
import {createMedianLab} from './median-lab.mjs';
import {createHandMedianWriteback} from './hand-median-writeback.mjs';
import {createStrokeTrends} from './stroke-trends.mjs';
import {createMedianRefresh} from './median-refresh.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = process.env.DATA_DIR || path.join(root, 'data');
const port = Number(process.env.PORT || 4410);
const hash = s => crypto.createHash('sha256').update(s).digest('hex');

const ctx = createContext(root, dir);
const cand = createCandidates(ctx, {generate, canApprove});
// 页面叠加用的区域鼓包带与热区：候选只存判定结果（stroke_witness），读取时从缓存的剖面附上；开关关闭不附
const withBands = c => (!c?.glyph?.strokes?.length || process.env.OUTLINE_MEDIANS === 'off') ? c : {...c, witness_bands: witnessBandsFor(c.glyph.strokes, c.glyph.medians, cand.entry(c.char).sequence)};
const transferSample = createTransferSample(ctx,cand);
const bridge = createBridgeStore(ctx, {generate, extract, endpointsFor, validateBridges, mergePieces});
// 中线按轮廓量的按需刷新（OpenSpec recompute-medians-from-outline D21）：审查页加载一个字时先把它的中线换成新画的（已验收产物三份记录一起换、未验收候选只换候选），
// 候选记规则指纹，刷新过且规则没变的不再重算；出错不挡页面（沿用旧中线）
const medianRefresh = createMedianRefresh({ctx, candidates: cand, bridge, root});
const index = createStatusIndex(ctx, {stored: cand.stored, summary: cand.summary, confirmedLeftRen: cand.confirmedLeftRen, canApprove});
const quickReview = createQuickReview({dir, catalog: ctx.catalog, read: ctx.read, write: ctx.write, hash});
// 中线画板：取候选该笔的轮廓、笔名与产物中线，按轮廓量算中线与参考层（OpenSpec recompute-medians-from-outline）；
// 保存的手画中线由 handWriteback 写回候选与草稿（design D26），审查页随之跟进
const medianLab = createMedianLab({catalog: ctx.catalog, candidates: cand, dataDir: dir});
const handWriteback = createHandMedianWriteback({ctx, bridge});
// 笔名走势：只读离线生成的走势索引（缺失或规则过期时报 stale），合并与拆开写 stroke-trends/merges.json（OpenSpec stroke-name-trends）
const strokeTrends = createStrokeTrends({dataDir: dir, root});

// ---- 静态文件 ----
const dist = path.join(root, 'app/web/dist');
const mime = new Map([['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'], ['.mjs', 'text/javascript; charset=utf-8'], ['.css', 'text/css; charset=utf-8'], ['.json', 'application/json; charset=utf-8'], ['.png', 'image/png'], ['.svg', 'image/svg+xml'], ['.ico', 'image/x-icon'], ['.map', 'application/json'], ['.woff2', 'font/woff2']]);
const send = (res, v, status = 200) => {res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}); res.end(JSON.stringify(v));};
const serveFile = (res, file) => {try {const b = fs.readFileSync(file); res.writeHead(200, {'Content-Type': mime.get(path.extname(file)) || 'application/octet-stream', 'Cache-Control': 'no-store'}); res.end(b);} catch {send(res, {error: 'Not found'}, 404);}};

// ---- 描字校验 ----
function traceValidate(data) {
  if (!data || typeof data !== 'object') throw Error('未知字符');
  cand.entry(data.char);
  const {medians} = data;
  if (!Array.isArray(medians) || medians.length > 100) throw Error('轨迹格式错误');
  for (const stroke of medians) {
    if (!Array.isArray(stroke) || stroke.length < 2 || stroke.length > 20000) throw Error('每笔至少两个点');
    for (const point of stroke) if (!Array.isArray(point) || point.length !== 2 || point.some(x => typeof x !== 'number' || !Number.isFinite(x) || x < -2048 || x > 2048)) throw Error('坐标错误');
  }
  const strokes = data.strokes || [];
  if (!Array.isArray(strokes) || strokes.length > 100 || strokes.some(p => typeof p !== 'string' || p.length > 2000000)) throw Error('轮廓格式错误');
  if (!['draft', 'reviewed'].includes(data.status)) throw Error('状态错误');
  if (data.status === 'reviewed') {
    const count = cand.entry(data.char).count;
    if (medians.length !== count || strokes.length !== count || strokes.some(p => !p.trim()) || data.human_confirmed !== true) throw Error('确认完成前须逐笔生成并核对完整字形');
  }
  return true;
}

const server = http.createServer(async (req, res) => {
 try {
  const url = new URL(req.url, 'http://localhost');
  const {read, write, files, traceFile, catalog, catalogHash, algorithmHash, biTargets, biTargetSet, revisionFor} = ctx;

  // ---- GET ----
  if (req.method === 'GET') {
    if (url.pathname === '/' || url.pathname.startsWith('/assets/')) {
      const target = url.pathname === '/' ? path.join(dist, 'index.html') : path.join(dist, url.pathname);
      if (target.startsWith(dist) && fs.existsSync(target) && fs.statSync(target).isFile()) {serveFile(res, target); return;}
      if (url.pathname === '/') {serveFile(res, path.join(dist, 'index.html')); return;}
      send(res, {error: 'Not found'}, 404); return;
    }
    if (url.pathname === '/geometry.js') {serveFile(res, path.join(root, 'scripts/technical-validation/geometry.js')); return;}
    // 自动抹平的请求体构造器：审查页（@scripts 别名）与 smooth-boundary.mjs（页面内 import）共用同一文件。
    if (url.pathname === '/automatic-repair.js') {serveFile(res, path.join(root, 'scripts/technical-validation/automatic-repair.js')); return;}
    if (url.pathname === '/pixel-patches.mjs') {serveFile(res, path.join(root, 'scripts/technical-validation/pixel-patches.mjs')); return;}
    if (url.pathname === '/review-policy.mjs') {serveFile(res, path.join(root, 'app/lib/review-policy.mjs')); return;}
    if (url.pathname.startsWith('/scripts/') || url.pathname.startsWith('/lib/')) {
      const target = path.join(root, url.pathname);
      if (target.startsWith(root) && fs.existsSync(target) && fs.statSync(target).isFile() && !target.includes('..')) {serveFile(res, target); return;}
      send(res, {error: 'Not found'}, 404); return;
    }
    if (url.pathname === '/api/transfer-sample') {send(res,await transferSample.list(url.searchParams.get('round'))); return;}
    if (url.pathname === '/api/catalog') {
      const q = url.searchParams.get('q') || '', component = url.searchParams.get('component') || '', filter = url.searchParams.get('status') || '', batch = url.searchParams.get('batch') || '', charsParam = url.searchParams.get('chars') || '';
      if (batch && batch !== 'bi31') throw Error('未知回归组');
      const idx = index.loadStatusIndex();
      const operator = url.searchParams.get('operator');
      const slot = url.searchParams.get('slot');
      const sampleQueue = !charsParam && operator === '⿰' && slot === null && !component;
      const positional = !charsParam && !sampleQueue && (operator !== null || slot !== null);
      const samples = sampleQueue ? sampleChars(url.searchParams.get('round')) : null;
      const charsList = charsParam ? [...new Set([...charsParam])].filter(ch => charsParam.includes(ch)) : null;
      // 字表里不在目录里的字（不在 GSC 8105，也没生成过）跳过并在响应里列出来，不让一个字拖垮整张字表（彮、蒑 混进复看字表时整页报「候选字清单无效」）
      const unknownChars = charsList ? charsList.filter(ch => !catalog.characters[ch]) : [];
      if (charsList) for (const ch of unknownChars) charsList.splice(charsList.indexOf(ch), 1);
      if (charsList && (!charsList.length || charsList.length > 500)) throw Error('候选字清单无效');
      if (positional && (!component || !operator || slot === null || !/^\d+$/.test(slot))) throw Error('部件位置参数无效');
      const matchesComponent = e => {
        if (!positional) return !component || e.components.includes(component);
        const glyph = catalog.models[e.char]?.glyph;
        return glyph?.operator === operator && glyph.operandList?.[Number(slot)] === component;
      };
      const list = (charsList ? charsList.map(char => catalog.characters[char]) : samples ? samples.map(char => catalog.characters[char]) : Object.values(catalog.characters)).filter(e => (e.tier || component || batch || charsList) && (!batch || biTargetSet.has(e.char)) && (!q || q.includes(e.char) || e.char.includes(q) || e.components.some(c => catalog.models[c]?.name?.includes(q))) && matchesComponent(e));
      if (batch) list.sort((a, b) => biTargets.indexOf(a.char) - biTargets.indexOf(b.char));
      const rows = list.map(e => {
        const row = idx.rows[e.char] || {};
        return {char: e.char, tier: e.tier, count: e.count, status: row.s || 'not_generated', review: row.v || 'pending', accepted: !!row.a, confirmed: !!row.c,
          reviewable: !row.a && !['needs_review', 'skipped'].includes(row.v || 'pending') && !!row.ok, reasons: row.r || [], ai: row.ai || null};
      }).filter(e => !filter || e.status === filter || filter === 'needs_review' && e.review === 'needs_review' || filter === 'reviewable' && e.reviewable);
      const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
      send(res, {source: catalog.source, gsc_count: catalog.gsc_count, total: rows.length, rows: rows.slice(offset, offset + 20), counts: idx.counts, ...(unknownChars.length ? {unknown: unknownChars} : {})}); return;
    }
    if (url.pathname === '/api/quick-review') {send(res, quickReview.list()); return;}
    if (url.pathname === '/api/median-preview') {send(res, medianLab.preview(url.searchParams)); return;}
    if (url.pathname === '/api/stroke-trends') {send(res, strokeTrends.get()); return;}
    if (url.pathname.startsWith(quickReview.prefix)) {quickReview.serve(url.pathname.slice(quickReview.prefix.length), req, res); return;}
    if (url.pathname === '/api/component-template') {
      const source = url.searchParams.get('char');
      if (!/^[01]$/.test(url.searchParams.get('slot') || '')) throw Error('部件位置参数无效');
      const template = cand.componentFor(source, source, Number(url.searchParams.get('slot')));
      send(res, {char: template.char ?? '亿'}); return;
    }
    if (url.pathname === '/api/character') {
      const char = url.searchParams.get('char'), e = cand.entry(char);
      // medianRefresh 随响应带给页面：保留（kept）／不能刷新（skipped，如部件模板的来源）／出错时页面给一句说明
      const refreshed=process.env.OUTLINE_MEDIANS==='off'||process.env.MEDIAN_REFRESH==='off'?null:medianRefresh.ensureFresh(char);
      if(refreshed&&!['current','skipped','error'].includes(refreshed.status))index.updateStatusIndex(char);
      const candidate=cand.refreshComponentStatus(char,cand.stored(char));
      send(res, {entry: e, models: Object.fromEntries(e.dependencies.map(c => [c, catalog.models[c]])), fallbacks: Object.fromEntries(e.dependencies.filter(c => catalog.fallbacks[c]).map(c => [c, catalog.fallbacks[c]])), ...cand.summary(char),medianRefresh:refreshed,candidate:withBands(candidate)}); return;
    }
    if (url.pathname === '/api/state') {
      const id = url.searchParams.get('id') || '', code = id.startsWith('production-') ? id.slice(11) : '';
      const char = code ? String.fromCodePoint(parseInt(code, 16)) : '';
      const input = bridge.bridgeInput(cand.entry(char).char);
      if (!input) throw Error('请先在审查页生成该字候选');
      send(res, bridge.bridgeState(input, bridge.bridgeRead(input))); return;
    }
    if (url.pathname === '/api/manual') {
      const char = cand.entry(url.searchParams.get('char')).char, input = bridge.bridgeInput(char);
      if (!input) throw Error('请先生成该字候选');
      const p = path.join(dir, 'manual', char.codePointAt(0).toString(16) + '.json');
      const record = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
      if (record && record.hash !== input.hash) throw Error('人工记录与当前轮廓不一致');
      send(res, {id: input.id, manual: record}); return;
    }
    if (url.pathname === '/api/trace/queue') {
      const rows = [];
      for (const [char, e] of Object.entries(catalog.characters)) {
        if (!e.tier) continue;
        const record = read(traceFile(char));
        rows.push({char, tier: e.tier, count: e.count, missing: !fs.existsSync(path.join(root, 'vendor/makemeahanzi-medians', char + '.json')), status: record?.status || 'new'});
      }
      send(res, rows); return;
    }
    if (url.pathname === '/api/trace/glyph') {
      const char = url.searchParams.get('char'), e = cand.entry(char);
      const input = await cand.inputFor(char);
      const record = read(traceFile(char));
      // 自动候选的现有中线：同字体坐标且已含人工修正，供描字页预填；无效或不足两点的笔画不填。
      const candidate_medians = (read(files(char, 'auto'))?.glyph?.medians || [])
        .filter(m => Array.isArray(m) && m.length >= 2 && m.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)));
      send(res, {char, count: e.count, sequence: e.code, outline: input.path, medians: cand.referenceFor(char)?.medians || [], candidate_medians, record}); return;
    }
    send(res, {error: 'Not found'}, 404); return;
  }

  // ---- POST ----
  if (req.method === 'POST') {
    if (new URL(req.headers.origin || 'http://invalid').host !== req.headers.host) {send(res, {error: '请求来源无效'}, 403); return;}
    const chunks = []; let size = 0;
    for await (const chunk of req) {size += chunk.length; if (size > 16 * 1024 * 1024) throw Error('请求过大'); chunks.push(chunk);}
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));

    if (url.pathname === '/api/transfer-sample') {send(res,transferSample.save(body)); return;}
    if (url.pathname === '/api/generate') {
      const e = cand.entry(body.char), char = e.char, saved = cand.stored(char);
      // 已验收字不重建：没有草稿时 force 无效，原样返回（带 keptAccepted），防止页面误触「强制重新生成」把验收记录弄成版本不一致；有草稿或 retry=true 才重建。
      // 有草稿（人工在修）或 retry=true 时仍按草稿／深度路径重建。
      const hasDraft=fs.existsSync(path.join(dir,'bridges',`wenjin-${char.codePointAt(0).toString(16)}.json`));
      if (cand.accepted(saved) && body.retry !== true && !hasDraft) {send(res, {...saved, accepted: true, ...(body.force === true ? {keptAccepted: true} : {})}); return;}
      if(body.previousRevision!==undefined&&body.previousRevision!==saved?.revision)throw Error('候选已更新，请重新加载');
      const leftRen = cand.leftRenFor(char);
      const component = body.componentSource === undefined
        ? cand.previousComponentFor(char, saved?.component_template) ?? leftRen
        : cand.componentFor(char, body.componentSource, body.componentSlot, body.targetSlot);
      let input, candidate;
      try {
        input = await cand.inputFor(char);
        const draft = read(path.join(dir, 'bridges', `wenjin-${char.codePointAt(0).toString(16)}.json`));
        if (body.previousRevision!==undefined&&draft) {send(res,saved);return;}
        if (body.componentSource !== undefined && draft) {send(res, {char, skipped: 'manual_draft'}); return;}
        if (Array.isArray(draft?.extra_endpoints) && draft.extra_endpoints.length) input = applyExtraEndpoints(input, draft.extra_endpoints);
        // 人工退回（已确认的 needs_review）后重建一律走深度路径：默认路径的对应常在深度＋语义恢复下才正确（副 的田部）。
        const returned=!draft&&read(files(char,'reviews'))?.decision==='needs_review'&&read(files(char,'reviews'))?.confirmed===true;
        // 路径选择只看稳定输入：显式 retry、人工退回、草稿。不读已存候选的 deep_recovery／几何／原因——那会让「过期重建」按上一次的产物选路径，
        // 同一算法下重建在默认与深度两种产物间往返（炘 郓 馉，OpenSpec stabilize-glyph-regeneration）。升级所需的信息来自本次生成的同次栅格测量：
        // 页面／drive 先测，再带 retry（深度）、verifyTails（尾部校验）重新请求；同一次决策只沿默认→深度→尾部校验单向前进。
        if(!draft&&(body.retry===true||returned))
          input={...input,deep_recovery:true};
        // 未验收字默认启用语义恢复：此前只在人工退回后才启用，首次候选恒为默认路径，人工得先退回再强制重生成才能看到修正版（决 纳 深 等）。
        if(!draft&&input.deep_recovery&&!cand.accepted(saved))
          input={...input,semantic_recovery:true};
        // Sliver screening is an approximation. If the screened candidate has
        // already failed the real raster check, try the other original cuts.
        if(input.deep_recovery&&body.verifyTails===true)
          input={...input,raster_verify_tails:true};
        const templates = body.componentSource === undefined && !draft
          ? [component, ...cand.automaticComponentsFor(char)].filter(Boolean) : component;
        candidate = generate(input, e, catalog.models, draft, cand.confirmedBi(), cand.referenceFor(char), templates);
        if(draft?.extra_endpoints?.length)candidate.extra_endpoints=draft.extra_endpoints;
        if (body.componentSource !== undefined && !candidate.component_template) {send(res, {char, skipped: 'no_match'}); return;}
      } catch (error) {
        candidate = {char, expected_count: e.count, path: input?.path || '', hash: input?.hash || null, glyph: {char, strokes: [], medians: []}, bridges: [], order: [], reversed: [], review: 'pending', status: 'failed', reasons: ['generation_failed'], error: (error?.message) || String(error).slice(0, 300)};
      }
      candidate.source = {catalog: catalog.source, catalog_hash: catalogHash, algorithm_hash: algorithmHash, left_ren_template: leftRen?.sha256 ?? null};
      candidate.source.component_templates=cand.componentVersion(char);
      candidate.revision = revisionFor(candidate, input?.font_sha256);
      const previous = cand.stored(char);
      if (previous?.revision === candidate.revision && previous.geometry && candidate.status !== 'failed') {
        candidate.geometry = previous.geometry;
        candidate.measurement_source = previous.measurement_source ?? previous.geometry.measurement_source ?? 'browser';
        candidate.reasons = [...new Set([...candidate.reasons, ...cand.checked(previous.geometry, candidate)])];
        candidate.status = candidate.reasons.length ? 'needs_review' : 'machine_pass';
      }
      cand.applyReviewGate(candidate);
      write(files(char, 'auto'), candidate);
      cand.saveAutomatic(candidate);
      index.updateStatusIndex(char);
      send(res, withBands(candidate)); return;
    }
    if (url.pathname === '/api/trace/save') {
      traceValidate(body);
      write(traceFile(body.char), {char: body.char, medians: body.medians, strokes: body.strokes || [], metrics: body.metrics || null, status: body.status, human_confirmed: !!body.human_confirmed, note: String(body.note || '').slice(0, 2000), updated_at: new Date().toISOString()});
      send(res, {saved: body.char, status: body.status}); return;
    }
    if (url.pathname === '/api/manual') {
      const code = (body.id || '').startsWith('production-') ? body.id.slice(11) : '';
      const input = bridge.bridgeInput(cand.entry(String.fromCodePoint(parseInt(code, 16))).char);
      if (!input) throw Error('未知字形');
      const record = {id: input.id, char: input.char, font: input.font, hash: input.hash, strokes: body.strokes, medians: body.medians, note: String(body.note || ''), updated_at: new Date().toISOString()};
      validateManual(record, input);
      write(path.join(dir, 'manual', input.char.codePointAt(0).toString(16) + '.json'), record);
      send(res, record); return;
    }
    if (url.pathname === '/api/quick-review') {send(res, quickReview.record(body)); return;}
    if (url.pathname === '/api/median-save') {
      // 保存：写人工标准之后把这一笔写回候选（已验收的连产物）、钉进草稿；写回失败不挡保存，原因随响应带给页面
      const saved = body.remove ? medianLab.remove(body) : medianLab.save(body);
      let writeback;
      try { writeback = body.remove ? handWriteback.remove(saved.char, saved.stroke) : handWriteback.apply(saved.char, saved.stroke, saved.points); }
      catch (error) { writeback = {applied: false, reason: error?.message || String(error)}; }
      if (writeback.applied) index.updateStatusIndex(saved.char);
      send(res, {...saved, writeback}); return;
    }
    if (url.pathname === '/api/median-looked') {send(res, body.remove ? medianLab.unlook(body) : medianLab.look(body)); return;}
    if (url.pathname === '/api/stroke-trends/merge') {send(res, strokeTrends.merge(body)); return;}
    if (url.pathname === '/api/stroke-trends/unmerge') {send(res, strokeTrends.unmerge(body)); return;}
    if (url.pathname === '/api/prior/recheck') {
      // 对已有几何检查结果、未过期的候选重跑判定（含已登记逐笔先验），不触发生成：通过的按规则自动落盘，其余更新状态与原因。
      // 每次最多 50 字；人工决定与已验收产物照旧受保护。
      if (typeof body.chars !== 'string') throw Error('需要 chars 字串');
      const chars = [...new Set(body.chars)];
      if (!chars.length || chars.length > 50) throw Error('每次 1～50 字');
      const results = [];
      for (const char of chars) {
        cand.entry(char);
        const c = cand.stored(char);
        if (!c || ['stale', 'failed', 'awaiting_geometry'].includes(c.status) || !c.geometry || cand.accepted(c)) {results.push({char, skipped: c ? c.status : 'not_generated'}); continue;}
        cand.applyReviewGate(c);
        write(files(char, 'auto'), c);
        cand.saveAutomatic(c);
        index.updateStatusIndex(char);
        results.push({char, status: c.status, prior: c.prior?.verdict ?? null, review: cand.summary(char).review, strokes: c.prior?.strokes?.filter(s => s.verdict !== 'ok').map(s => ({stroke: s.stroke, verdict: s.verdict})) ?? []});
      }
      send(res, {mode: priorMode(), index: loadStrokePriors(dir, {root, rebuild: false})?.sha256 ?? null, results}); return;
    }

    // 以下路由绑定当前候选版本
    const char = cand.entry(body.char || String.fromCodePoint(parseInt((body.id || '').replace('production-', ''), 16) || NaN)).char;
    const candidate = cand.stored(char);
    if (!candidate || (body.revision !== undefined && body.revision !== candidate.revision)) throw Error('候选已变化，请重新加载后检查');
    if (candidate.status === 'stale' && url.pathname !== '/api/edit') throw Error('候选来源或算法已变化，请重新生成');

    if (url.pathname === '/api/repair') {
      if (!candidate.geometry || candidate.raw?.length !== cand.entry(char).count || !candidate.bridges.length) throw Error('当前候选无法通过恢复原生切口补齐，请先修桥');
      const result = extract({...candidate, preserve_bridges: candidate.bridges}, candidate.bridges);
      const pixel_patches = (body.patches || []).map(patch=>({...patch,stroke:candidate.order[patch.stroke]}));
      if(pixel_patches.length && candidate.geometry.missing_px+candidate.geometry.overflow_px>64)throw Error('差异超出边缘修正范围');
      result.strokes=applyPixelPatches(pixel_patches.length?result.raw:result.strokes,pixel_patches);
      const originalMedians=candidate.glyph.medians;
      const medians=body.medians??originalMedians;
      if(!Array.isArray(medians)||medians.length!==originalMedians.length||medians.some((line,i)=>
        !Array.isArray(line)||line.length!==originalMedians[i]?.length||line.some((point,j)=>{
          const old=originalMedians[i][j];
          return !Array.isArray(point)||point.length!==2||!point.every(Number.isFinite)||
            (j===0||j===line.length-1?Math.hypot(point[0]-old[0],point[1]-old[1])>5:point.some((v,d)=>v!==old[d]));
        })))throw Error('仅可微调中线端点');
      const median_endpoints=medians.flatMap((line,i)=>[0,line.length-1].flatMap(j=>
        line[j].some((v,d)=>v!==originalMedians[i][j][d])?[{stroke:i,point:j,xy:line[j]}]:[]));
      const savedEndpoints=bridge.bridgeRead(candidate)?.median_endpoints??[];
      const endpointUpdates=new Map([...savedEndpoints,...median_endpoints].map(p=>[p.stroke+':'+p.point,p]));
      const next = {...candidate, ...result, cut_style: 'straight', preserve_bridges: candidate.bridges, glyph: {char, strokes: candidate.order.map(i => result.strokes[i]), medians}};
      // The repair re-extracts outlines. Keep the editor's region-indexed
      // medians in sync with the ordered lines that were actually measured.
      next.medians = [...next.medians];
      candidate.order.forEach((region, slot) => {
        next.medians[region] = candidate.reversed[region] ? [...medians[slot]].reverse() : medians[slot];
      });
      next.pixel_patches=pixel_patches;
      next.median_endpoints=[...endpointUpdates.values()];
      // 恢复原生切口换了轮廓：中线按轮廓量（OpenSpec recompute-medians-from-outline）时中线由轮廓决定，须跟着重算（草稿整笔覆盖或手定端点的笔不动，
      // 含本次微调的端点）；旧中线的追踪算法对切法不敏感，从前沿用。区域方向标记随新中线的方向重算。
      let mediansRecomputed=false;
      if(process.env.OUTLINE_MEDIANS!=='off'){
        const repairDraft=bridge.bridgeRead(candidate),reference=cand.referenceFor(char)?.medians;
        const manual=i=>!!(repairDraft?.median_overrides?.[i]||(repairDraft?.median_endpoints??[]).some(p=>p.stroke===i)||median_endpoints.some(p=>p.stroke===i));
        next.glyph.medians=next.glyph.medians.map((m,i)=>{if(!m||manual(i))return m;const r=outlineMedianForStroke(next.glyph.strokes[i],cand.entry(char).sequence[i]?.[0],m);return r.line??m;});
        // 区域方向标记是修桥区的约定：相对重新提取的追踪中线（result.medians），不能按已是书写方向的产物中线算，否则修桥区播放会倒过来
        candidate.order.forEach((region,slot)=>{if(!manual(slot))next.reversed[region]=tracerRelative(cand.entry(char).sequence[slot]?.[0],result.medians[region],reference?.[slot]??next.glyph.medians[slot]);next.medians[region]=next.reversed[region]?[...next.glyph.medians[slot]].reverse():next.glyph.medians[slot];});
        // 换了中线，页面带来的指标里与中线有关的项（逐笔点数、越界点数、uncovered）不再对应：按进程内测量补齐（页面下次打开会再测一遍），
        // 其余指标仍以页面为准
        const nodeMetrics=measureCandidate(next);
        body.metrics={...body.metrics,median_uncovered_px:nodeMetrics.median_uncovered_px,strokes:body.metrics.strokes.map((s,i)=>({...s,median_points:nodeMetrics.strokes[i].median_points,median_points_outside:nodeMetrics.strokes[i].median_points_outside}))};
        mediansRecomputed=true;
      }
      const flags = cand.checked(body.metrics, next), before = candidate.geometry;
      const improved=body.metrics.missing_px+body.metrics.overflow_px<before.missing_px+before.overflow_px||
        body.metrics.fragmented_strokes.length<before.fragmented_strokes.length||
        body.metrics.strokes.some((s,i)=>s.median_points_outside<before.strokes[i].median_points_outside);
      if (flags.length || body.metrics.missing_px > before.missing_px || body.metrics.overflow_px > before.overflow_px || !improved)
        throw Error('恢复原生切口未通过检查或没有改善，原候选已保留');
      next.geometry = {...body.metrics, measurement_source:'browser', ...(mediansRecomputed?{median_metrics:'node'}:{})};
      next.measurement_source = 'browser';
      delete next.measurement_diff;
      next.reasons = candidate.reasons.filter(r => !['composite_difference', 'empty_strokes', 'fragmented_strokes', 'median_points_outside'].includes(r));
      next.status = next.reasons.length ? 'needs_review' : 'machine_pass';
      next.repair = {method: pixel_patches.length?'pixel_boundary_correction':'preserve_native_cuts', previous_revision: candidate.revision, before: {missing_px: before.missing_px, overflow_px: before.overflow_px,fragmented_strokes:before.fragmented_strokes}};
      // 自动修正（审查页／批量脚本的 automaticRepairBody）属于生成出来的候选：记下绑定的基准与来源指纹，基准或来源一变候选就过期重算，不落草稿。
      if (body.automaticTransfer || body.automaticBoundary) next.repair.automatic = {kind: body.automaticTransfer ? 'transfer' : 'boundary', source_fingerprint: candidate.source?.component_templates ?? null};
      next.revision = revisionFor(next);
      // Automatic transfer repairs belong to the generated candidate. Creating
      // a manual draft here would block future updates from the source.
      if(body.automaticTransfer && !candidate.component_templates?.length)throw Error('当前候选没有部件迁移来源');
      // 手动修桥的草稿专属字段（整笔中线覆盖）与 bridgeWrite 一样从旧草稿带过来；此路径不改笔序，按原槽位保留。
      const repairDraft=bridge.bridgeRead(candidate),median_overrides=repairDraft?.median_overrides;
      if(!body.automaticTransfer && !body.automaticBoundary)write(path.join(dir, 'bridges', `wenjin-${char.codePointAt(0).toString(16)}.json`), {char, font: next.font, hash: next.hash, recover_junctions: next.recover_junctions, bridges: next.bridges, preserve_bridges: next.preserve_bridges, cap_precision: next.cap_precision, cut_style: next.cut_style, auto_recovery: false, order: next.order, reversed: next.reversed, reference: next.reference, pixel_patches, extra_endpoints: repairDraft?.extra_endpoints, ...(median_overrides ? {median_overrides} : {}), median_endpoints:[...endpointUpdates.values()], repair: next.repair, updated_at: new Date().toISOString()});
      cand.applyReviewGate(next);
      write(files(char, 'auto'), next);
      cand.saveAutomatic(next);
      index.updateStatusIndex(char);
      send(res, next); return;
    }
    if (url.pathname === '/api/check' || url.pathname === '/api/measure') {
      if (candidate.status === 'failed') throw Error('请先完成生成');
      const nodeOnly = url.pathname === '/api/measure';
      // Legacy page checks have geometry but no source marker.
      const source = candidate.measurement_source ?? candidate.geometry?.measurement_source;
      if (nodeOnly && candidate.geometry && source !== 'node') {
        send(res, withBands(candidate));
        return;
      }
      const nodeMetrics = measureCandidate(candidate);
      if (nodeOnly && !nodeMetrics) throw Error('当前候选无法测量');
      body.metrics = nodeOnly ? nodeMetrics : {...body.metrics, measurement_source:'browser'};
      let flags = cand.checked(body.metrics, candidate);
      const diff = nodeOnly ? null : measurementDiff(body.metrics, nodeMetrics);
      if (diff) candidate.measurement_diff = {...diff, at:new Date().toISOString()};
      else delete candidate.measurement_diff;
      const checkedRevision = candidate.revision;
      // Both topology repairs return the ordered glyph and the metrics for that exact product.
      if (candidate.raw?.length === cand.entry(char).count && candidate.method !== 'saved_bridges') {
        let fix, record;
        if (flags.includes('fragmented_strokes')) {
          fix = repairFragmentedStrokes(candidate, candidate, body.metrics);
          record = 'fragment_repair';
        }
        if (!fix?.metrics && flags.includes('composite_difference') && body.metrics.missing_px >= 20) {
          fix = repairCompositeMissing(candidate, candidate, body.metrics);
          record = 'composite_repair';
        }
        if (fix?.metrics && fix.metrics.missing_px <= 3 && fix.metrics.overflow_px <= 3) {
          Object.assign(candidate, fix.result, {bridges:fix.bridges, order:fix.order, reversed:fix.reversed,
            glyph:fix.glyph, pixel_patches:[]});
          delete candidate.median_endpoints;
          candidate[record] = {removed:fix.removed, added:fix.added, restored_curve:fix.restored_curve,
            attempts:fix.attempts, before:{missing_px:body.metrics.missing_px, fragmented_strokes:body.metrics.fragmented_strokes},
            after:{missing_px:fix.metrics.missing_px, overflow_px:fix.metrics.overflow_px},
            source:nodeOnly ? 'node' : 'after_browser_check'};
          candidate.revision = revisionFor(candidate);
          body.metrics = {...fix.metrics, measurement_source:'node'};
          flags = cand.checked(body.metrics,candidate);
        }
      }
      // 仍越界的中线采样点（OpenSpec repair-residual-outside-medians）：孤立越界点沿相邻采样点方向收到已填像素（判据与测量同口径），
      // 其余点不动；修后用进程内测量复核（越界归零、缺失／溢出不变差），记 median_pull。连续越界（整段离开本笔）不拉，保留阻断交人。
      if (flags.includes('median_points_outside') && candidate.glyph.medians.every(Boolean)) {
        const pulled = pullOutsideMedianPoints(candidate.glyph.strokes, candidate.glyph.medians);
        if (pulled.resolved) {
          const next = {...candidate, glyph: {...candidate.glyph, medians: pulled.medians}, medians: candidate.medians.map((_, region) => {const slot = candidate.order.indexOf(region);return slot < 0 ? candidate.medians[region] : candidate.reversed[region] ? [...pulled.medians[slot]].reverse() : pulled.medians[slot];})};
          const measured = measureCandidate(next);
          if (measured && measured.strokes.every(s => s.median_points_outside === 0) && measured.missing_px <= body.metrics.missing_px && measured.overflow_px <= Math.max(3, body.metrics.overflow_px)) {
            next.median_pull = pulled.pulled; next.revision = revisionFor(next);
            Object.assign(candidate, next); body.metrics = measured; flags = cand.checked(measured, candidate);
          }
        }
      }
      candidate.geometry = body.metrics;
      candidate.measurement_source = nodeOnly || candidate.revision !== checkedRevision ? 'node' : 'browser';
      if (candidate.revision !== checkedRevision) delete candidate.measurement_diff;
      candidate.geometry_policy = {size: 1024, missing_max: 3, overflow_max: 3, scope: 'calibrated'};
      const gf = ['composite_difference', 'empty_strokes', 'fragmented_strokes', 'median_points_outside'];
      candidate.reasons = [...new Set([...candidate.reasons.filter(r => !gf.includes(r)), ...flags])];
      candidate.status = candidate.reasons.length ? 'needs_review' : 'machine_pass';
      cand.applyReviewGate(candidate);
      write(files(char, 'auto'), candidate);
      cand.saveAutomatic(candidate);
      index.updateStatusIndex(char);
      send(res, withBands(candidate)); return;
    }
    if (url.pathname === '/api/review') {
      if (!['reviewed_pass', 'needs_review', 'skipped'].includes(body.decision)) throw Error('审查状态无效');
      const existingReview = read(files(char, 'reviews'));
      if (body.decision === 'reviewed_pass' && body.confirmed === true && existingReview?.decision === 'automatic_pass' && cand.accepted(candidate) && canApprove(candidate)) {
        const confirmed_ = {...existingReview, confirmed: true, confirmed_warnings: candidate.reasons, updated_at: new Date().toISOString()};
        write(files(char, 'reviews'), confirmed_);
        index.updateStatusIndex(char);
        send(res, confirmed_); return;
      }
      if (body.decision === 'reviewed_pass' && (!canApprove(candidate) || body.confirmed !== true)) throw Error('须先通过检查并确认完整逐笔播放');
      if (body.decision !== 'reviewed_pass' && (typeof body.reason !== 'string' || !body.reason.trim())) throw Error('请记录修复或跳过原因');
      const review = buildReviewRecord({char, candidate, body, existingReview, glyphSha256: hash(JSON.stringify(candidate.glyph))});
      write(files(char, 'reviews'), review);
      if (body.decision === 'reviewed_pass') {
        const dest = path.join(dir, 'reviewed', char + '.json');
        if (JSON.stringify(read(dest)) !== JSON.stringify(candidate.glyph)) write(dest, candidate.glyph);
      }
      index.updateStatusIndex(char);
      send(res, review); return;
    }
    if (url.pathname === '/api/edit') {
      const code = (body.id || '').startsWith('production-') ? body.id.slice(11) : '';
      const input = bridge.bridgeInput(cand.entry(String.fromCodePoint(parseInt(code, 16))).char);
      if (!input) throw Error('未知字形');
      validateBridges(body.bridges, bridge.endpoints.get(input.id).endpoints);
      const previous = bridge.bridgeState(input, bridge.bridgeRead(input));
      let saved = body;
      // 投影建桥：选中端点向正上／正下／正左／正右最近的切分桥连一座桥，只切开所选区域（project_up／project_down／project_left／project_right）
      if (['project_up', 'project_down', 'project_left', 'project_right'].includes(body.action)) {
        const direction = body.action.slice('project_'.length);
        if(JSON.stringify(body.bridges)!==JSON.stringify(previous.bridges))throw Error('切分桥已变化，请重新加载');
        const source=previous.endpoints.find(e=>String(e.point)===String(body.point))?.point;
        if(!source)throw Error('请选择一个已有端点');
        const hit=bridgeToward(source,previous.bridges,direction);
        const existing=previous.endpoints.find(e=>Math.hypot(e.point[0]-hit.point[0],e.point[1]-hit.point[1])<0.001);
        const cut=[source,existing?.point??hit.point];
        if(previous.bridges.some(b=>b.every(p=>cut.some(q=>String(p)===String(q)))))throw Error('这条桥已经存在');
        const junction={...hit,projection:direction};
        const nextInput=existing?input:{...input,bridgeJunctions:[...(input.bridgeJunctions??[]),junction]};
        const result=bridge.bridgeState(nextInput,{...body,bridges:[...previous.bridges,cut],
          preserve_bridges:[...previous.preserve_bridges,cut],order:undefined,reversed:undefined,
          auto_recovery:false,extra_endpoints:existing?previous.extra_endpoints:[...previous.extra_endpoints,junction]},
          endpointsFor(nextInput), previous);
        if(result.raw.length!==previous.raw.length+1||result.log.some(l=>l.cls==='error'))throw Error('投影桥无法单独切开所选区域');
        bridge.bridgeWrite(input,result);
        bridge.logEdit(input,body,previous,result);
        send(res,result);return;
      }
      if (body.action === 'add_endpoint') {
        // 两构造线的交点：优先贴到某条线与轮廓的穿交点，否则投影到最近轮廓点。
        const point = body.point, lines = body.lines;
        if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite) ||
            !Array.isArray(lines) || lines.length !== 4 || !lines.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)))
          throw Error('构造线参数无效');
        const [a,b,c,d]=lines;
        const u=[b[0]-a[0],b[1]-a[1]], v=[d[0]-c[0],d[1]-c[1]];
        const cross=(p,q)=>p[0]*q[1]-p[1]*q[0];
        const denominator=cross(u,v);
        if(!denominator)throw Error('两条构造线平行，无交点');
        const t=cross([c[0]-a[0],c[1]-a[1]],v)/denominator;
        const intersection=a.map((value,i)=>value+t*u[i]);
        if(!intersection.every(Number.isFinite))throw Error('构造线参数无效');
        if(bridge.endpoints.get(input.id).endpoints.some(e=>Math.hypot(e.point[0]-intersection[0],e.point[1]-intersection[1])<0.5))
          throw Error('交点已有端点');
        const support=previous.bridges.find(([p,q])=>{
          const axis=[q[0]-p[0],q[1]-p[1]], delta=[intersection[0]-p[0],intersection[1]-p[1]];
          return Math.abs(cross(axis,delta))/Math.hypot(...axis)<0.001 &&
            delta[0]*(intersection[0]-q[0])+delta[1]*(intersection[1]-q[1])<0;
        });
        let target = intersection;
        let best = null;
        for (const [a, b] of [[lines[0], lines[1]], [lines[2], lines[3]]]) {
          for (const crossing of lineContourCrossings(input.path, a, b)) {
            const d = Math.hypot(crossing.p[0] - intersection[0], crossing.p[1] - intersection[1]);
            if (d <= 40 && (!best || d < best.d)) best = {d, p: crossing.p};
          }
        }
        if (best) target = best.p;
        const split = support ? {point: intersection, distance: 0} : splitPathAtPoint(input.path, target);
        if (!split || split.distance > 48) throw Error('交点距轮廓过远或过于既有端点，无法新增');
        const extra = [...(previous.extra_endpoints || []), support ? {point: split.point, bridge: support} : split.point];
        write(path.join(dir, 'bridges', `wenjin-${code}.json`), {...bridge.bridgeRead(input), extra_endpoints: extra, updated_at: new Date().toISOString()});
        const freshInput = bridge.bridgeInput(cand.entry(String.fromCodePoint(parseInt(code, 16))).char);
        send(res, bridge.bridgeState(freshInput, bridge.bridgeRead(freshInput))); return;
      }
      if (body.action === 'add_bridge') {
        const key = b => b.map(p => p.join(',')).sort().join('|');
        const old = previous.bridges;
        const keys = new Set(old.map(key));
        const added = body.bridges.filter(b => !keys.has(key(b)));
        if (added.length !== 1 || body.bridges.length !== old.length + 1 || !old.every(b=>body.bridges.some(next=>key(next)===key(b)))) throw Error('切分桥已变化，请重新加载后添加');
        const clashes = old.filter(b => crossingBridge(added[0], [b]));
        const usable = cuts => {
          try {
            const result = extract({...input, cut_style: 'straight'}, cuts);
            return result.raw.length && result.medians.every(Boolean) &&
              !result.log.some(item => item.cls === 'error');
          } catch { return false; }
        };
        let bridges = body.bridges;
        if (clashes.length && !usable(bridges)) {
          // A crossing can be valid once the upper edge closes the junction,
          // as in 木. Derive that edge from the active right-hand cut.
          const closures = clashes.flatMap(clash => {
            const axis = b => Math.abs(b[0][0]-b[1][0]) >= Math.abs(b[0][1]-b[1][1]);
            if (axis(clash) === axis(added[0])) return [];
            const [horizontal, vertical] = axis(clash) ? [clash, added[0]] : [added[0], clash];
            const right = [...horizontal].sort((a,b) => b[0]-a[0])[0];
            const upper = [...vertical].sort((a,b) => b[1]-a[1])[0];
            return old.filter(axisCut => !axis(axisCut) && axisCut.some(p => p.join(',') === right.join(',')))
              .map(axisCut => axisCut.find(p => p.join(',') !== right.join(',')))
              .filter(p => p[0]>upper[0] && p[1]>right[1] && Math.abs(p[1]-upper[1])<=8)
              .map(p => [upper,p]);
          });
          const options = [...new Map(closures.map(b=>[key(b),b])).values()]
            .filter(b=>!bridges.some(c=>key(c)===key(b))&&!crossingBridge(b,bridges)&&usable([...bridges,b]));
          if (options.length === 1) {
            bridges = [...bridges, options[0]];
          } else {
            throw Error('这组相交桥还缺少可配对的切口，请先补齐交叉处的其他桥');
          }
        }
        const active = new Set(bridges.map(key));
        const preserved = (body.preserve_bridges || []).filter(b => active.has(key(b)));
        const preserveKeys=new Set(preserved.map(key));
        saved = {...body, bridges, preserve_bridges: [...preserved,...bridges.filter(b=>!keys.has(key(b))&&!preserveKeys.has(key(b)))]};
      }
      if (body.action === 'merge') {
        try {
          const merged = mergePieces(input, body.bridges, body.selected);
          saved = {bridges: merged.bridges, preserve_bridges: body.preserve_bridges, cap_precision: body.cap_precision, cut_style: body.cut_style, auto_recovery: body.auto_recovery};
        } catch (e) {
          if (e.code === 'MERGE_UNAVAILABLE') {send(res, {ok: false, code: e.code, error: e.message}, 200); return;}
          throw e;
        }
      }
      // 「恢复自动桥」：无论有没有手改（笔序／方向／中线覆盖／像素补丁），一律删掉草稿，页面随即重建时走部件模板路径
      // （有草稿时模板不参与、由草稿定桥）。被丢弃的草稿整份追加到 wenjin-<hex>-discarded.jsonl，需要时可找回。
      if (body.action === 'restore_auto') {
        const draftFile = path.join(dir, 'bridges', `wenjin-${code}.json`);
        if (fs.existsSync(draftFile)) {
          // 以草稿文件本身为准（bridgeRead 在候选不过期时返回的是候选，不含中线覆盖等草稿字段）。
          let discarded=previous;try{discarded=JSON.parse(fs.readFileSync(draftFile,'utf8'));}catch{}
          fs.appendFileSync(path.join(dir, 'bridges', `wenjin-${code}-discarded.jsonl`), JSON.stringify({ts: new Date().toISOString(), action: 'restore_auto', draft: discarded}) + '\n');
          fs.unlinkSync(draftFile);
        }
        bridge.logEdit(input, {...body, action: 'restore_auto_draft_removed'}, previous, previous);
        const fresh = bridge.bridgeInput(input.char);
        send(res, bridge.bridgeState(fresh, bridge.bridgeRead(fresh))); return;
      }
      // 改桥后页面不带笔序／方向（或带的还是上一状态的）：bridgeState 按区域身份把 previous 的对应带到新切分，未变区域保留、变过的区域默认对应并在 result.remap 里列出。
      // 页面上录过笔顺（reorder，带来的笔序与改动前不同）是人工的决定：记进草稿的 order_manual，名形不符也不替它换对位（只靠可疑笔进复看）；
      // 「恢复提取的笔顺」清掉。要在重算状态之前定下来——状态里就按这个记号决定换不换
      const manualOrder = Array.isArray(saved?.order) && Array.isArray(previous.order) ? JSON.stringify(saved.order) !== JSON.stringify(previous.order) || previous.order_manual === true : body.action === 'restore_order' ? false : previous.order_manual === true;
      const result = bridge.bridgeState(input, {...saved, extra_endpoints: previous.extra_endpoints, reference: previous.reference || null, ...(manualOrder ? {order_manual: true} : {})}, undefined, previous);
      if (manualOrder) result.order_manual = true;
      // 页面上明确翻转过的方向是人工的决定：核对把它取回了也不算，记进 direction_manual（以后加载、按草稿生成都不动它）；
      // 刷新产物时仍按 7.3 ② 以规则为准、进复看。带的方向与改动前一样的不算翻转，核对取回的旧标记照常生效
      if (Array.isArray(saved?.reversed) && Array.isArray(previous.reversed)) {
        const manual = new Set([...(previous.direction_manual ?? []), ...(saved.direction_manual ?? [])]);
        saved.reversed.forEach((mark, region) => { if (mark !== previous.reversed[region] && mark !== result.reversed[region]) manual.add(region); });
        if (manual.size) {
          result.direction_manual = [...manual].sort((a, b) => a - b);
          for (const region of result.direction_manual) result.reversed[region] = saved.reversed[region];
          result.direction_fixed = result.direction_fixed.filter(slot => !manual.has(result.order[slot - 1]));
        }
      }
      bridge.bridgeWrite(input, result);
      bridge.logEdit(input, body, previous, result);
      send(res, result); return;
    }
    send(res, {error: 'Not found'}, 404); return;
  }
  send(res, {error: 'Not found'}, 404);
 } catch (e) { send(res, {error: e.message || '操作失败'}, 400); }
});
server.listen(port, '0.0.0.0', () => {
  console.log(`makemeasongti 统一服务：http://localhost:${port}（iPad 同网络可用本机局域网 IP）`);
  // 链接式工作区里候选目录指向主工作区时说一声，免得以为在用本工作区那份
  if (ctx.candidateDir !== path.join(dir, 'auto')) console.log(`候选目录共用主工作区的：${ctx.candidateDir}`);
});
