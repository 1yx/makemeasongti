// makemeasongti 统一服务端：React 前端 + 全部 API（生产／修桥／人工修复／描字）。
// 吸收原 production-server.mjs、bridge-server.mjs 与 server.py，
// 单端口默认 4410；核心算法模块已移至 app/lib/（算法哈希改以本文件计）。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile, execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {generate} from './lib/production-core.mjs';
import {canApprove} from './lib/review-policy.mjs';
import {extract, endpointsFor, validateBridges, mergePieces} from './lib/bridge-core.mjs';
import {validateManual} from './lib/manual-core.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = process.env.DATA_DIR || path.join(root, 'data');
const port = Number(process.env.PORT || 4410);
const python = process.env.FONT_PYTHON || 'python3.9';
const run = promisify(execFile);
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const read = p => fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
const write = (p, value) => {fs.mkdirSync(path.dirname(p), {recursive: true}); const temp = p + '.tmp'; fs.writeFileSync(temp, JSON.stringify(value, null, 2)); fs.renameSync(temp, p);};

const catalogPath = path.join(root, 'data/catalog.json');
if (!fs.existsSync(catalogPath)) execFileSync(python, [path.join(root, 'scripts/production/prepare.py')], {stdio: 'inherit'});
const catalog = read(catalogPath);
const catalogHash = hash(fs.readFileSync(catalogPath));
const biTargets = read(path.join(root, 'scripts/radical-transfer-validation/inputs.json')).targets.map(r => r.char);
const biTargetSet = new Set(biTargets);
if (catalog.schema !== 2) throw Error('目录格式已更新，请运行 scripts/production/prepare.py');
const template = read(path.join(root, 'data/components/必.json'));
if (!template || template.source.template_sha256 !== hash(fs.readFileSync(path.join(root, 'data/reviewed/珌.json'))))
  throw Error('部件模板未准备或来源已变化，请重新检查 scripts/production/prepare.py');
if (catalog.source.sha256 !== hash(fs.readFileSync(path.join(root, 'vendor/hanzi-chai-repertoire/repertoire.json.deflate'))))
  throw Error('字库快照已变化，请重新运行 scripts/production/prepare.py');
// 算法哈希只覆盖真正影响生成内容的模块；服务端（本文件）是编排层，
// 其变更不改变候选内容（React 迁移时的全量重驱动已验证数字一致），
// 因此不列入。此后服务端功能迭代不再使未验收候选过期。
const bridgeModules = fs.readdirSync(path.join(root, 'app/lib/bridges'))
  .filter(f => f.endsWith('.mjs')).sort()
  .map(f => path.join(root, 'app/lib/bridges', f));
const algorithmHash = hash([
  path.join(root, 'app/lib/production-core.mjs'), path.join(root, 'app/lib/review-policy.mjs'), path.join(root, 'app/lib/bridge-core.mjs'),
  ...bridgeModules,
  path.join(root, 'scripts/technical-validation/geometry.js'), path.join(root, 'scripts/production/prepare.py'),
  path.join(root, 'scripts/upstream-vector-validation/tool.mjs'), path.join(root, 'scripts/radical-transfer-validation/run.mjs'),
].map(p => fs.readFileSync(p)).join('\n'));
const fontHashes = Object.fromEntries(fs.readdirSync(path.join(root, 'vendor/wenjin/ttf')).filter(p => p.endsWith('.ttf'))
  .map(p => [p, hash(fs.readFileSync(path.join(root, 'vendor/wenjin/ttf', p)))]));
const files = (char, folder) => path.join(dir, folder, char.codePointAt(0).toString(16) + '.json');
const traceFile = char => path.join(dir, 'manual', `${char}.json`);
const revisionFor = (c, font = c.font_sha256) => hash(JSON.stringify({catalogHash, algorithmHash, template: template.source.template_sha256, font, reference: c.reference, bridges: c.bridges, order: c.order, reversed: c.reversed, glyph: c.glyph, error: c.error}));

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
const loading = new Map();
async function inputFor(char) {
  entry(char);
  if (!loading.has(char)) loading.set(char, (async () => {
    const cache = read(path.join(root, 'data/font-inputs', char.codePointAt(0).toString(16) + '.json'));
    if (cache && cache.path && fontHashes[cache.font_file] === cache.font_sha256) return {...cache, expected_count: entry(char).count};
    const result = await run(python, [path.join(root, 'scripts/production/prepare.py'), '--char', char], {maxBuffer: 2 * 1024 * 1024});
    return {...JSON.parse(result.stdout), expected_count: entry(char).count};
  })().catch(e => {loading.delete(char); throw e;}));
  return loading.get(char);
}
function accepted(c) {
  if (!c) return null;
  const review = read(files(c.char, 'reviews'));
  const glyph = read(path.join(dir, 'reviewed', c.char + '.json'));
  if (review?.glyph_sha256 && review.glyph_sha256 !== hash(JSON.stringify(c.glyph))) return null;
  return review && ['reviewed_pass', 'automatic_pass'].includes(review.decision) && glyph && JSON.stringify(glyph) === JSON.stringify(c.glyph) ? review : null;
}
function saveAutomatic(c) {
  if (c.status !== 'machine_pass' || !canApprove(c) || accepted(c)) return;
  const previous = read(files(c.char, 'reviews'));
  if (previous && ['needs_review', 'skipped', 'reviewed_pass'].includes(previous.decision)) return;
  write(path.join(dir, 'reviewed', c.char + '.json'), c.glyph);
  write(files(c.char, 'reviews'), {char: c.char, revision: c.revision, glyph_sha256: hash(JSON.stringify(c.glyph)), decision: 'automatic_pass', confirmed: false, confirmed_warnings: [], reason: '自动检查完全通过', updated_at: new Date().toISOString()});
}
function stored(char) {
  entry(char);
  const c = read(files(char, 'auto'));
  if (c && !accepted(c) && (c.source?.catalog_hash !== catalogHash || c.source?.algorithm_hash !== algorithmHash || c.font_file && c.font_sha256 !== fontHashes[c.font_file] || c.reference?.sha256 && c.reference.sha256 !== referenceFor(char)?.sha256)) {
    c.status = 'stale'; c.reasons = [...new Set([...c.reasons, 'candidate_outdated'])];
  }
  return c;
}
function summary(char) {
  const c = stored(char);
  const saved = read(files(char, 'reviews'));
  const approval = accepted(c);
  const review = approval || (saved && c && c.status !== 'stale' && saved.revision === c.revision ? saved : null);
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

// ---- 修桥（bridge）状态：来自原 bridge-server，仅生产字 ----
const endpoints = new Map();
function bridgeInput(char) {
  const code = char.codePointAt(0).toString(16);
  const file = path.join(root, 'data/font-inputs', code + '.json');
  if (!fs.existsSync(file)) return null;
  const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!catalog.characters[char] || cached.char !== char) return null;
  const input = {...cached, id: 'production-' + code, expected_count: catalog.characters[char].count};
  if (!endpoints.has(input.id)) endpoints.set(input.id, endpointsFor(input));
  return input;
}
function bridgeState(input, saved) {
  const bridges = saved?.bridges || endpoints.get(input.id).bridges;
  validateBridges(bridges, endpoints.get(input.id).endpoints);
  const cap_precision = saved?.cap_precision || 'native';
  if (!['native', 'legacy_integer'].includes(cap_precision)) throw Error('笔端精度设置无效');
  const cut_style = saved?.cut_style || 'straight';
  if (!['straight', 'rounded'].includes(cut_style)) throw Error('切口样式无效');
  const auto_recovery = saved?.auto_recovery ?? true;
  if (typeof auto_recovery !== 'boolean') throw Error('自动切分设置无效');
  const key = b => b.map(p => p.join(',')).sort().join('|');
  const preserved = cut_style === 'straight' ? bridges : (saved?.preserve_bridges || []);
  validateBridges(preserved, endpoints.get(input.id).endpoints);
  const active = new Set(bridges.map(key));
  const preserve_bridges = preserved.filter(b => active.has(key(b)));
  const result = extract({...input, cap_precision, cut_style, preserve_bridges}, bridges);
  const n = result.raw.length;
  const entry_ = catalog.characters[input.char];
  const defaults = entry_ && n === entry_.count && (!saved?.order || !saved.reversed)
    ? generate(input, entry_, catalog.models, {hash: input.hash, bridges, preserve_bridges, cap_precision, cut_style, auto_recovery: false}) : null;
  const order = saved?.order ?? defaults?.order ?? Array.from({length: n}, (_, i) => i);
  const reversed = saved?.reversed ?? defaults?.reversed ?? Array(n).fill(false);
  if (order.length !== n || new Set(order).size !== n || order.some(i => !Number.isInteger(i) || i < 0 || i >= n) || reversed.length !== n || reversed.some(x => typeof x !== 'boolean')) throw Error('笔顺或方向数据无效');
  return {...input, ...result, bridges, preserve_bridges, auto_recovery, order, reversed, reference: saved?.reference || null,
    endpoints: endpoints.get(input.id).endpoints.map(e => ({point: e.point, corner: e.corner})), review: 'pending', automatic_bridges: endpoints.get(input.id).bridges};
}
const bridgeDraft = input => path.join(dir, 'bridges', `wenjin-${input.char.codePointAt(0).toString(16)}.json`);
function bridgeRead(input) {
  const p = bridgeDraft(input);
  const record = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
  if (record && record.hash !== input.hash) throw Error('字形来源已变化，请先备份旧草稿');
  const candidateFile = files(input.char, 'auto');
  const candidate = fs.existsSync(candidateFile) ? JSON.parse(fs.readFileSync(candidateFile, 'utf8')) : null;
  if (candidate?.hash === input.hash && candidate.status !== 'failed' && (!record || candidate.method === 'median_guided_bridge' && 'recovery_from_draft' in candidate && candidate.recovery_from_draft === (record.updated_at || null))) return candidate;
  return record;
}
function bridgeWrite(input, s) {
  fs.mkdirSync(path.dirname(bridgeDraft(input)), {recursive: true});
  const p = bridgeDraft(input), temp = p + '.tmp';
  fs.writeFileSync(temp, JSON.stringify({id: input.id, char: input.char, font: input.font, hash: input.hash, bridges: s.bridges, preserve_bridges: s.preserve_bridges, cap_precision: s.cap_precision, cut_style: s.cut_style, auto_recovery: s.auto_recovery, order: s.order, reversed: s.reversed, reference: s.reference, updated_at: new Date().toISOString()}, null, 2));
  fs.renameSync(temp, p);
}

// ---- 描字（trace）：来自原 server.py ----
function traceValidate(data) {
  if (!data || typeof data !== 'object') throw Error('未知字符');
  entry(data.char);
  const medians = data.medians;
  if (!Array.isArray(medians) || medians.length > 100) throw Error('轨迹格式错误');
  for (const stroke of medians) {
    if (!Array.isArray(stroke) || stroke.length < 2 || stroke.length > 20000) throw Error('每笔至少两个点');
    for (const point of stroke)
      if (!Array.isArray(point) || point.length !== 2 || point.some(x => typeof x !== 'number' || !Number.isFinite(x) || x < -2048 || x > 2048)) throw Error('坐标错误');
  }
  const strokes = data.strokes || [];
  if (!Array.isArray(strokes) || strokes.length > 100 || strokes.some(p => typeof p !== 'string' || p.length > 2000000)) throw Error('轮廓格式错误');
  if (!['draft', 'reviewed'].includes(data.status)) throw Error('状态错误');
  if (data.status === 'reviewed') {
    const count = entry(data.char).count;
    if (medians.length !== count || strokes.length !== count || strokes.some(p => !p.trim()) || data.human_confirmed !== true) throw Error('确认完成前须逐笔生成并核对完整字形');
  }
  return true;
}

// ---- 静态资源：React 构建产物 + 共用模块 + 只读仓库文件 ----
const dist = path.join(root, 'app/web/dist');
const mime = new Map([['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'], ['.mjs', 'text/javascript; charset=utf-8'], ['.css', 'text/css; charset=utf-8'], ['.json', 'application/json; charset=utf-8'], ['.png', 'image/png'], ['.svg', 'image/svg+xml'], ['.ico', 'image/x-icon'], ['.map', 'application/json'], ['.woff2', 'font/woff2']]);
const serveFile = (res, file) => {
  try {
    const body = fs.readFileSync(file);
    res.writeHead(200, {'Content-Type': mime.get(path.extname(file)) || 'application/octet-stream', 'Cache-Control': 'no-store'});
    res.end(body);
  } catch { send(res, {error: 'Not found'}, 404); }
};
function send(res, value, status = 200) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  res.end(JSON.stringify(value));
}

// ---- 状态索引（方案 A：随写更新的派生视图，事实源仍是原始 JSON 文件）----
// /api/catalog 只读 data/auto-status.json（每字 ~200B）而不是 8,131 个完整候选；
// 四个写路径（generate/check/repair/review）同步维护对应行。scripts/production/
// status.mjs 可随时从原始文件重建；外部重写后服务端按 mtime 自动重载。
const statusIndexPath = path.join(dir, 'auto-status.json');
let statusIndex = null, statusIndexMtime = 0;
function rowFor(char) {
  const s = summary(char);
  const c = stored(char);
  return {
    s: s.status, r: c?.reasons || [], v: s.review, a: s.accepted, c: s.confirmed, ok: canApprove(c),
    n: c?.glyph?.strokes?.length ?? null, e: c?.expected_count ?? null,
    m: c?.geometry ? [c.geometry.missing_px, c.geometry.overflow_px] : null,
    meth: c?.method || null,
  };
}
function countsOf(rows) {
  const statuses = {}, reviews = {};
  let accepted = 0;
  for (const row of Object.values(rows)) {
    statuses[row.s] = (statuses[row.s] || 0) + 1;
    reviews[row.v] = (reviews[row.v] || 0) + 1;
    if (row.a) accepted++;
  }
  return {statuses, reviews, accepted};
}
function writeStatusIndex(rows) {
  statusIndex = {schema: 2, algorithm_hash: algorithmHash, catalog_hash: catalogHash, generated_at: new Date().toISOString(), counts: countsOf(rows), rows};
  write(statusIndexPath, statusIndex);
  statusIndexMtime = fs.statSync(statusIndexPath).mtimeMs;
}
function loadStatusIndex(force = false) {
  if (!force && statusIndex) {
    try { if (fs.statSync(statusIndexPath).mtimeMs === statusIndexMtime) return statusIndex; } catch {}
  }
  const raw = read(statusIndexPath);
  if (raw && raw.schema === 2 && raw.algorithm_hash === algorithmHash && raw.catalog_hash === catalogHash) {
    statusIndex = raw; statusIndexMtime = fs.statSync(statusIndexPath).mtimeMs; return statusIndex;
  }
  // 索引缺失或落后于当前算法/字库版本：从原始文件重建（事实源优先，约 20–40s）。
  const rows = {};
  for (const char of Object.keys(catalog.characters)) {
    if (fs.existsSync(files(char, 'auto'))) rows[char] = rowFor(char);
  }
  writeStatusIndex(rows);
  return statusIndex;
}
function updateStatusIndex(char) {
  const index = loadStatusIndex();
  const rows = {...index.rows};
  rows[char] = rowFor(char);
  writeStatusIndex(rows);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET') {
      // React SPA（hash 路由，全部回退到 index.html）
      if (url.pathname === '/' || url.pathname.startsWith('/assets/')) {
        const target = url.pathname === '/' ? path.join(dist, 'index.html') : path.join(dist, url.pathname);
        if (target.startsWith(dist) && fs.existsSync(target) && fs.statSync(target).isFile()) { serveFile(res, target); return; }
        if (url.pathname === '/') { serveFile(res, path.join(dist, 'index.html')); return; }
        send(res, {error: 'Not found'}, 404); return;
      }
      // 共用模块（批量驱动与浏览器回归仍在使用）
      if (url.pathname === '/geometry.js') { serveFile(res, path.join(root, 'scripts/technical-validation/geometry.js')); return; }
      if (url.pathname === '/review-policy.mjs') { serveFile(res, path.join(root, 'app/lib/review-policy.mjs')); return; }
      if (url.pathname.startsWith('/scripts/') || url.pathname.startsWith('/lib/')) {
        const target = path.join(root, url.pathname);
        if (target.startsWith(root) && fs.existsSync(target) && fs.statSync(target).isFile() && !target.includes('..')) { serveFile(res, target); return; }
        send(res, {error: 'Not found'}, 404); return;
      }
      if (url.pathname === '/api/catalog') {
        const q = url.searchParams.get('q') || '', component = url.searchParams.get('component') || '', filter = url.searchParams.get('status') || '', batch = url.searchParams.get('batch') || '';
        if (batch && batch !== 'bi31') throw Error('未知回归组');
        const index = loadStatusIndex();
        const candidates = Object.values(catalog.characters).filter(e => (e.tier || component || batch) && (!batch || biTargetSet.has(e.char)) && (!q || q.includes(e.char) || e.char.includes(q) || e.components.some(c => catalog.models[c]?.name?.includes(q))) && (!component || e.components.includes(component)));
        if (batch) candidates.sort((a, b) => biTargets.indexOf(a.char) - biTargets.indexOf(b.char));
        const rows = candidates.map(e => {
          const row = index.rows[e.char] || {};
          return {char: e.char, tier: e.tier, count: e.count,
            status: row.s || 'not_generated', review: row.v || 'pending', accepted: !!row.a, confirmed: !!row.c,
            reviewable: !row.a && !['needs_review', 'skipped'].includes(row.v || 'pending') && !!row.ok,
            reasons: row.r || []};
        })
          .filter(e => !filter || e.status === filter || filter === 'needs_review' && e.review === 'needs_review' || filter === 'reviewable' && e.reviewable);
        const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
        send(res, {source: catalog.source, gsc_count: catalog.gsc_count, total: rows.length, rows: rows.slice(offset, offset + 20), counts: index.counts}); return;
      }
      if (url.pathname === '/api/character') {
        const char = url.searchParams.get('char');
        const e = entry(char);
        send(res, {entry: e, models: Object.fromEntries(e.dependencies.map(c => [c, catalog.models[c]])), fallbacks: Object.fromEntries(e.dependencies.filter(c => catalog.fallbacks[c]).map(c => [c, catalog.fallbacks[c]])), candidate: stored(char), ...summary(char)}); return;
      }
      if (url.pathname === '/api/state') {
        const id = url.searchParams.get('id') || '';
        const code = id.startsWith('production-') ? id.slice(11) : '';
        const char = code ? String.fromCodePoint(parseInt(code, 16)) : '';
        const input = bridgeInput(entry(char).char);
        if (!input) throw Error('请先在审查页生成该字候选');
        send(res, bridgeState(input, bridgeRead(input))); return;
      }
      if (url.pathname === '/api/manual') {
        const char = entry(url.searchParams.get('char')).char;
        const input = bridgeInput(char);
        if (!input) throw Error('请先生成该字候选');
        const p = path.join(dir, 'manual', char.codePointAt(0).toString(16) + '.json');
        const record = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
        if (record && record.hash !== input.hash) throw Error('人工记录与当前轮廓不一致，请重新确认后保存');
        send(res, {id: input.id, manual: record}); return;
      }
      if (url.pathname === '/api/trace/queue') {
        const rows = [];
        for (const [char, e] of Object.entries(catalog.characters)) {
          if (!e.tier) continue;  // 描字队列面向 GSC 目标字
          const record = read(traceFile(char));
          rows.push({char, tier: e.tier, count: e.count, missing: !fs.existsSync(path.join(root, 'vendor/makemeahanzi-medians', char + '.json')), status: record?.status || 'new'});
        }
        send(res, rows); return;
      }
      if (url.pathname === '/api/trace/glyph') {
        const char = url.searchParams.get('char');
        const e = entry(char);
        const input = await inputFor(char);
        const record = read(traceFile(char));
        send(res, {char, count: e.count, sequence: e.code, outline: input.path,
          medians: referenceFor(char)?.medians || [], record}); return;
      }
      send(res, {error: 'Not found'}, 404); return;
    }
    if (req.method === 'POST') {
      if (new URL(req.headers.origin || 'http://invalid').host !== req.headers.host) { send(res, {error: '请求来源无效'}, 403); return; }
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 16 * 1024 * 1024) throw Error('请求过大'); chunks.push(chunk); }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (url.pathname === '/api/generate') {
        const e = entry(body.char); const char = e.char;
        const saved = stored(char);
        if (accepted(saved) && body.force !== true) { send(res, {...saved, accepted: true}); return; }
        let input, candidate;
        try {
          input = await inputFor(char);
          const draft = read(path.join(dir, 'bridges', `wenjin-${char.codePointAt(0).toString(16)}.json`));
          candidate = generate(input, e, catalog.models, draft, template, referenceFor(char));
        } catch (error) {
          candidate = {char, expected_count: e.count, path: input?.path || '', hash: input?.hash || null, glyph: {char, strokes: [], medians: []}, bridges: [], order: [], reversed: [], review: 'pending', status: 'failed', reasons: ['generation_failed'], error: (error && error.message) || String(error).slice(0, 300)};
        }
        candidate.source = {catalog: catalog.source, catalog_hash: catalogHash, algorithm_hash: algorithmHash};
        candidate.revision = revisionFor(candidate, input?.font_sha256);
        const previous = stored(char);
        if (previous?.revision === candidate.revision && previous.geometry && candidate.status !== 'failed') {
          candidate.geometry = previous.geometry;
          candidate.reasons = [...new Set([...candidate.reasons, ...checked(previous.geometry, candidate)])];
          candidate.status = candidate.reasons.length ? 'needs_review' : 'machine_pass';
        }
        write(files(char, 'auto'), candidate);
        saveAutomatic(candidate);
        updateStatusIndex(char);
        send(res, candidate); return;
      }
      if (url.pathname === '/api/trace/save') {
        traceValidate(body);
        write(traceFile(body.char), {char: body.char, medians: body.medians, strokes: body.strokes || [], metrics: body.metrics || null, status: body.status, human_confirmed: !!body.human_confirmed, note: String(body.note || '').slice(0, 2000), updated_at: new Date().toISOString()});
        send(res, {saved: body.char, status: body.status}); return;
      }
      if (url.pathname === '/api/manual') {
        const code = (body.id || '').startsWith('production-') ? body.id.slice(11) : '';
        const input = bridgeInput(entry(String.fromCodePoint(parseInt(code, 16))).char);
        if (!input) throw Error('未知字形');
        const record = {id: input.id, char: input.char, font: input.font, hash: input.hash, strokes: body.strokes, medians: body.medians, note: String(body.note || ''), updated_at: new Date().toISOString()};
        validateManual(record, input);
        write(path.join(dir, 'manual', input.char.codePointAt(0).toString(16) + '.json'), record);
        send(res, record); return;
      }
      // 以下路由绑定当前候选版本
      const char = entry(body.char || String.fromCodePoint(parseInt((body.id || '').replace('production-', ''), 16) || NaN)).char;
      const candidate = stored(char);
      if (!candidate || (body.revision !== undefined && body.revision !== candidate.revision)) throw Error('候选已变化，请重新加载后检查');
      if (candidate.status === 'stale' && url.pathname !== '/api/edit') throw Error('候选来源或算法已变化，请重新生成');
      if (url.pathname === '/api/repair') {
        if (!candidate.geometry || candidate.raw?.length !== entry(char).count || !candidate.bridges.length) throw Error('当前候选无法通过恢复原生切口补齐，请先修桥');
        const result = extract({...candidate, preserve_bridges: candidate.bridges}, candidate.bridges);
        const next = {...candidate, ...result, cut_style: 'straight', preserve_bridges: candidate.bridges, glyph: {char, strokes: candidate.order.map(i => result.strokes[i]), medians: candidate.glyph.medians}};
        const flags = checked(body.metrics, next);
        const before = candidate.geometry;
        if (flags.length || body.metrics.missing_px > before.missing_px || body.metrics.overflow_px > before.overflow_px || body.metrics.missing_px + body.metrics.overflow_px >= before.missing_px + before.overflow_px)
          throw Error('恢复原生切口未通过检查或没有改善，原候选已保留');
        next.geometry = body.metrics;
        next.reasons = candidate.reasons.filter(r => !['composite_difference', 'empty_strokes', 'fragmented_strokes', 'median_points_outside'].includes(r));
        next.status = next.reasons.length ? 'needs_review' : 'machine_pass';
        next.repair = {method: 'preserve_native_cuts', previous_revision: candidate.revision, before: {missing_px: before.missing_px, overflow_px: before.overflow_px}};
        next.revision = revisionFor(next);
        write(path.join(dir, 'bridges', `wenjin-${char.codePointAt(0).toString(16)}.json`), {char, font: next.font, hash: next.hash, bridges: next.bridges, preserve_bridges: next.preserve_bridges, cap_precision: next.cap_precision, cut_style: next.cut_style, auto_recovery: false, order: next.order, reversed: next.reversed, reference: next.reference, repair: next.repair, updated_at: new Date().toISOString()});
        write(files(char, 'auto'), next);
        saveAutomatic(next);
        updateStatusIndex(char);
        send(res, next); return;
      }
      if (url.pathname === '/api/check') {
        if (candidate.status === 'failed') throw Error('请先完成生成');
        const flags = checked(body.metrics, candidate);
        candidate.geometry = body.metrics;
        candidate.geometry_policy = {size: 1024, missing_max: 3, overflow_max: 3, scope: 'calibrated'};
        const geometryFlags = ['composite_difference', 'empty_strokes', 'fragmented_strokes', 'median_points_outside'];
        candidate.reasons = [...new Set([...candidate.reasons.filter(r => !geometryFlags.includes(r)), ...flags])];
        candidate.status = candidate.reasons.length ? 'needs_review' : 'machine_pass';
        write(files(char, 'auto'), candidate);
        saveAutomatic(candidate);
        updateStatusIndex(char);
        send(res, candidate); return;
      }
      if (url.pathname === '/api/review') {
        if (!['reviewed_pass', 'needs_review', 'skipped'].includes(body.decision)) throw Error('审查状态无效');
        const existingReview = read(files(char, 'reviews'));
        // 已自动验收的字被人工追认：保持 decision=automatic_pass，仅更新 confirmed
        if (body.decision === 'reviewed_pass' && body.confirmed === true && existingReview?.decision === 'automatic_pass' && accepted(candidate) && canApprove(candidate)) {
          const confirmed_ = {...existingReview, confirmed: true, confirmed_warnings: candidate.reasons, updated_at: new Date().toISOString()};
          write(files(char, 'reviews'), confirmed_);
          updateStatusIndex(char);
          send(res, confirmed_); return;
        }
        if (body.decision === 'reviewed_pass' && (!canApprove(candidate) || body.confirmed !== true)) throw Error('须先通过检查并确认完整逐笔播放');
        if (body.decision !== 'reviewed_pass' && (typeof body.reason !== 'string' || !body.reason.trim())) throw Error('请记录修复或跳过原因');
        const review = {char, glyph_sha256: hash(JSON.stringify(candidate.glyph)), confirmed_warnings: body.decision === 'reviewed_pass' ? candidate.reasons : [], revision: candidate.revision, decision: body.decision, reason: String(body.reason || '').slice(0, 2000), confirmed: body.confirmed === true, updated_at: new Date().toISOString()};
        write(files(char, 'reviews'), review);
        if (body.decision === 'reviewed_pass') {
          const destination = path.join(dir, 'reviewed', char + '.json');
          if (JSON.stringify(read(destination)) !== JSON.stringify(candidate.glyph)) write(destination, candidate.glyph);
        }
        updateStatusIndex(char);
        send(res, review); return;
      }
      if (url.pathname === '/api/edit') {
        const code = (body.id || '').startsWith('production-') ? body.id.slice(11) : '';
        const input = bridgeInput(entry(String.fromCodePoint(parseInt(code, 16))).char);
        if (!input) throw Error('未知字形');
        validateBridges(body.bridges, endpoints.get(input.id).endpoints);
        let saved = body;
        if (body.action === 'add_bridge') {
          const key = b => b.map(p => p.join(',')).sort().join('|');
          const old = bridgeRead(input)?.bridges || endpoints.get(input.id).bridges;
          const keys = new Set(old.map(key));
          const added = body.bridges.filter(b => !keys.has(key(b)));
          if (added.length !== 1 || body.bridges.length !== old.length + 1) throw Error('切分桥已变化，请重新加载后添加');
          const preserve_bridges = body.preserve_bridges || [];
          saved = {...body, preserve_bridges: preserve_bridges.some(b => key(b) === key(added[0])) ? preserve_bridges : [...preserve_bridges, added[0]]};
        }
        if (body.action === 'merge') {
          try {
            const merged = mergePieces(input, body.bridges, body.selected);
            saved = {bridges: merged.bridges, preserve_bridges: body.preserve_bridges, cap_precision: body.cap_precision, cut_style: body.cut_style, auto_recovery: body.auto_recovery};
          } catch (e) {
            if (e.code === 'MERGE_UNAVAILABLE') { send(res, {ok: false, code: e.code, error: e.message}, 200); return; }
            throw e;
          }
        }
        const prevBridges = bridgeRead(input) || {};  // 先读旧值
        const result = bridgeState(input, {...saved, reference: prevBridges.reference || null});
        bridgeWrite(input, result);
        // 操作日志
        const key = b => b.map(p => p.join(',')).sort().join('|');
        const prevKeys = new Set((prevBridges.bridges || []).map(key));
        const nextKeys = new Set(body.bridges.map(key));
        const added = body.bridges.filter(b => !prevKeys.has(key(b)));
        const removed = (prevBridges.bridges || []).filter(b => !nextKeys.has(key(b)));
        const logEntry = {
          ts: new Date().toISOString(),
          char: input.char,
          action: body.action || 'edit',
          added: added.map(b => b.map(p => p.map(x => +x.toFixed(2)))),
          removed: removed.map(b => b.map(p => p.map(x => +x.toFixed(2)))),
          order_changed: body.order !== undefined,
          reversed_changed: body.reversed !== undefined,
          selected: body.selected || null,
          bridge_count: body.bridges.length,
        };
        const logFile = path.join(dir, 'bridges', `wenjin-${input.char.codePointAt(0).toString(16)}-log.jsonl`);
        fs.appendFileSync(logFile, JSON.stringify(logEntry) + '\n');
        send(res, result); return;
      }
      send(res, {error: 'Not found'}, 404); return;
    }
    send(res, {error: 'Not found'}, 404);
  } catch (e) { send(res, {error: e.message || '操作失败'}, 400); }
});
server.listen(port, '0.0.0.0', () => console.log(`makemeasongti 统一服务：http://localhost:${port}（iPad 同网络可用本机局域网 IP）`));
