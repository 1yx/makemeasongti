// 已登记逐笔先验（stroke-prior-verification）：从已验收产物收割与其他部件无接笔的部件实例，建索引；
// 按部件把实例配准到候选字，逐笔核对墨迹归属并给出通过／不符（笔号＋缺段）／证据不足。
// 本模块与 acceptance-with-prior.mjs 都不在算法哈希清单里（app/server/context.mjs）：启用或调整先验不让候选过期。
// 索引只存引用与哈希（部件名、来源字、笔画序号、包围盒、产物哈希），轮廓与中线用时从冻结产物 data/reviewed 读取。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {rasterize, pathToSegments} from '../../scripts/technical-validation/raster-node.mjs';
import {bounds} from './bridges/shared.mjs';

export const PRIOR_CRITERION_VERSION = 'prior-2026-12-05.1';
export const INDEX_FILE = 'priors/stroke-priors.json';
export const META_FILE = 'priors/stroke-priors.meta.json';
export const DEFAULT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
// 阈值与搜索范围全是参数：结论里记参数哈希，调阈值不改代码哈希以外的任何东西。
export const DEFAULT_PARAMS = Object.freeze({
  prefilter: 6,            // 按包围盒长宽比预选的实例数
  coarse: 256, fine: 512,  // 搜索与逐笔度量的栅格边长
  tolerance: 4,            // 粗栅格配准的容差（像素，256 栅格下约 16 个字形单位，与逐笔度量的容差同量级）
  margin: 4,               // 逐笔度量里离本笔墨迹多远才算缺段或多出（fine 栅格像素）
  refineShift: 12,         // 逐笔对齐在中点对齐之后再细调的范围（fine 栅格像素，步长 3）
  medianFloor: 300,       // 中线偏差归一用的长度下限（字形单位）：短笔按这个长度算
  medianOffsetSuspect: 0.10, medianOffsetHigh: 0.18, // 候选中线与对齐后参考中线的平均偏差（按参考中线长归一）的可疑档与高置信档
  lengthRatioLow: 0.7, lengthRatioHigh: 1.4,          // 候选中线长／参考中线长的可疑范围
  radiusMax: 40,           // 站点半径上限（fine 栅格像素，约 80 个字形单位）
  shift: 12, shiftStep: 6, // 搜索平移范围与步长（字形单位）
  scales: [0.97, 1, 1.03], // 搜索缩放因子（x、y 各取一次）
  qualityMin: 0.80,        // 配准质量（实例并集与原生墨迹的 IoU）下限，低于它不支撑结论
  stations: 40,            // 沿实例中线的站点数
  radiusMin: 3,            // 站点半径下限（fine 栅格像素）
  coverMin: 0.5,           // 站点覆盖比例低于它记未覆盖
  missingHigh: 0.25, missingSuspect: 0.15, destMin: 0.6,
  foreignHigh: 0.2, foreignSuspect: 0.1,
});
const CONTACT_SIZE = 256, MIN_CONTACT = 4;
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const codePoint = char => char.codePointAt(0).toString(16);
const readJson = file => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
const round = v => Math.round(v * 1000) / 1000;
const byKey = object => Object.fromEntries(Object.keys(object).sort().map(key => [key, object[key]]));
const reviewedFile = (dataDir, char) => path.join(dataDir, 'reviewed', char + '.json');
const reviewFile = (dataDir, char) => path.join(dataDir, 'reviews', codePoint(char) + '.json');

export function paramsSha256(params = DEFAULT_PARAMS) {
  return sha256(JSON.stringify({...DEFAULT_PARAMS, ...params}));
}

// 开关：off 不算先验；report 算并把结论写在候选上，不改判定；enforce 另按结论改判定（见 acceptance-with-prior.mjs）。
export function priorMode(env = process.env) {
  // 默认 off：评估达标前不改任何判定；report 收集结论；enforce 才按结论改判。
  const mode = env.STROKE_PRIOR ?? 'off';
  if (!['off', 'report', 'enforce'].includes(mode)) throw Error('STROKE_PRIOR 只能是 off／report／enforce');
  return mode;
}

// 部件树：compound／spliced 取 operandList，derived／identity 取 source；节点带 parent，叶子与自身的笔画由 sequence 的叶名指定。
export function componentTree(name, models, ancestors = new Set()) {
  if (ancestors.has(name)) return null;
  const glyph = models[name]?.glyph;
  if (!glyph) return null;
  const node = {name, type: glyph.type, children: [], parent: null};
  const operands = glyph.type === 'compound' || glyph.type === 'spliced_component' ? glyph.operandList || []
    : (glyph.type === 'derived_component' || glyph.type === 'identity') && glyph.source ? [glyph.source] : [];
  node.operator = glyph.operator ?? glyph.type;
  operands.forEach((operand, slot) => {
    // 环检测只看祖先链：从 的两个 人 是两个节点，不能按名字去重。
    const child = componentTree(operand, models, new Set([...ancestors, name]));
    if (child) { child.parent = node; child.slot = slot; node.children.push(child); }
  });
  return node;
}

// 节点的上下文：自下而上记 (父节点的结构算子, 在父节点里的序号)，直到根。同部件在同样的结构位置上形态最接近（可 右下的口）。
export function nodeContext(node) {
  const path = [];
  for (let current = node; current.parent; current = current.parent) path.push(current.parent.operator + current.slot);
  return path;
}

// 上下文相近度：自下而上逐项相同的最长前缀长度。
function contextMatch(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

// 一个部件实例自带几笔：模型里非 reference 的笔画数（派生部件继承来的笔画算在来源名下）。对不上时按 1 笔计。
export function ownStrokeCount(name, models) {
  const glyph = models[name]?.glyph;
  const strokes = glyph?.strokes;
  if (!Array.isArray(strokes)) return 1;
  return Math.max(1, strokes.filter(stroke => stroke?.feature !== 'reference').length);
}

// 每笔归属到树上的节点：sequence 每项为 [笔名, 叶部件名, 部件内序号]；同一叶名出现多次（林 的两个 木）时，序号回落（新实例从它自己的首笔序号重新开始，
// 派生部件的首笔序号不一定为 0，如 子 的横是 2）即新实例的第 1 笔。返回 DFS 顺序的全部节点、逐笔节点（对不上为 null）与是否全部对上。
export function strokeNodes(sequence, tree, models = {}) {
  const nodes = [];
  (function walk(node) { nodes.push(node); for (const child of node.children) walk(child); })(tree);
  const byName = new Map();
  for (const node of nodes) { if (!byName.has(node.name)) byName.set(node.name, []); byName.get(node.name).push(node); }
  // 实例按笔画数切分：叶部件 L 的第 i 笔（按出现次序）属于第 floor(i／L 自带笔数) 个实例。
  const seenCount = new Map();
  const strokeNode = sequence.map(([, leaf]) => {
    const i = seenCount.get(leaf) ?? 0;
    seenCount.set(leaf, i + 1);
    return byName.get(leaf)?.[Math.floor(i / ownStrokeCount(leaf, models))] ?? null;
  });
  return {nodes, strokeNode, ok: strokeNode.every(Boolean)};
}

function ancestorsOf(node) {
  const set = new Set();
  for (let current = node; current; current = current.parent) set.add(current);
  return set;
}

// 逐笔栅格上不同笔相邻像素 ≥ MIN_CONTACT 记一处接笔（同评审时的口径）。
function junctionPairs(label, size) {
  const counts = new Map();
  const bump = (a, b) => { const key = a < b ? a * 4096 + b : b * 4096 + a; counts.set(key, (counts.get(key) || 0) + 1); };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const position = y * size + x, a = label[position];
    if (a < 0) continue;
    if (x + 1 < size) { const b = label[position + 1]; if (b >= 0 && b !== a) bump(a, b); }
    if (y + 1 < size) { const b = label[position + size]; if (b >= 0 && b !== a) bump(a, b); }
  }
  return new Set([...counts].filter(([, count]) => count >= MIN_CONTACT).map(([key]) => key));
}

// 收割：只用 GSC 字里验收记录与产物哈希一致的已验收产物。节点不被任何接笔跨过（接笔两侧的笔不同时落在节点内外）才登记。
export function buildStrokePriorsIndex({root = DEFAULT_ROOT, dataDir = path.join(root, 'data')} = {}) {
  // 目录先看数据目录自己（隔离测试把小目录放这里），没有再取仓库的 data/catalog.json（服务的 DATA_DIR 只放产物与记录）；产物与验收记录一律取 dataDir。
  const catalog = readJson(path.join(dataDir, 'catalog.json')) ?? readJson(path.join(root, 'data', 'catalog.json'));
  if (!catalog?.characters || !catalog?.models) throw Error('目录缺失，无法收割部件实例');
  const reviewedDir = path.join(dataDir, 'reviewed');
  const files = fs.existsSync(reviewedDir) ? fs.readdirSync(reviewedDir).filter(name => name.endsWith('.json')).sort() : [];
  const components = new Map(), products = {};
  const stats = {reviewed: files.length, used: 0, skippedReview: 0, skippedCount: 0, skippedMap: 0};
  for (const name of files) {
    const glyph = readJson(path.join(reviewedDir, name));
    const char = glyph?.char, entry = char ? catalog.characters[char] : null;
    if (!entry || ![1, 2, 3].includes(entry.tier)) continue;
    const count = glyph.strokes?.length;
    if (!(count >= 1) || glyph.medians?.length !== count || entry.sequence?.length !== count || glyph.strokes.some(s => typeof s !== 'string')) { stats.skippedCount++; continue; }
    const product = sha256(JSON.stringify(glyph));
    const review = readJson(reviewFile(dataDir, char));
    if (!review || !['reviewed_pass', 'automatic_pass'].includes(review.decision) || review.glyph_sha256 !== product) { stats.skippedReview++; continue; }
    const tree = componentTree(char, catalog.models);
    const located = tree ? strokeNodes(entry.sequence, tree, catalog.models) : null;
    if (!located?.ok) { stats.skippedMap++; continue; }
    const label = new Int16Array(CONTACT_SIZE * CONTACT_SIZE).fill(-1);
    for (let i = 0; i < count; i++) {
      const mask = rasterize([glyph.strokes[i]], CONTACT_SIZE);
      for (let p = 0; p < mask.length; p++) if (mask[p] && label[p] < 0) label[p] = i;
    }
    const indexOf = new Map(located.nodes.map((node, i) => [node, i]));
    const ancestors = located.nodes.map(node => ancestorsOf(node));
    const straddled = new Set();
    for (const key of junctionPairs(label, CONTACT_SIZE)) {
      const [a, b] = [Math.floor(key / 4096), key % 4096];
      const left = ancestors[indexOf.get(located.strokeNode[a])], right = ancestors[indexOf.get(located.strokeNode[b])];
      for (const node of left) if (!right.has(node)) straddled.add(node);
      for (const node of right) if (!left.has(node)) straddled.add(node);
    }
    products[char] = product;
    located.nodes.forEach((node, i) => {
      if (straddled.has(node)) return;
      const strokes = [], box = [Infinity, Infinity, -Infinity, -Infinity];
      located.strokeNode.forEach((owner, stroke) => {
        if (!owner || !ancestors[indexOf.get(owner)].has(node)) return;
        strokes.push(stroke);
        for (const [x0, y0, x1, y1] of pathToSegments(glyph.strokes[stroke])) {
          box[0] = Math.min(box[0], x0, x1); box[1] = Math.min(box[1], y0, y1);
          box[2] = Math.max(box[2], x0, x1); box[3] = Math.max(box[3], y0, y1);
        }
      });
      if (!strokes.length) return;
      if (!components.has(node.name)) components.set(node.name, []);
      components.get(node.name).push({char, strokes, bbox: box.map(round), context: nodeContext(node).join('|')});
    });
    stats.used++;
  }
  for (const list of components.values()) list.sort((a, b) => (a.char < b.char ? -1 : a.char > b.char ? 1 : 0));
  const index = {schema: 1, products: byKey(products), components: byKey(Object.fromEntries(components))};
  const text = JSON.stringify(index);
  const instances = Object.values(index.components).reduce((sum, list) => sum + list.length, 0);
  const meta = {schema: 1, built_at: new Date().toISOString(), index_sha256: sha256(text), chars: Object.keys(index.products).length,
    components: Object.keys(index.components).length, instances, ...stats};
  return {index, meta, text};
}

export function writeStrokePriors(dataDir, built) {
  const dir = path.join(dataDir, 'priors');
  fs.mkdirSync(dir, {recursive: true});
  for (const [name, text] of [[INDEX_FILE, built.text], [META_FILE, JSON.stringify(built.meta, null, 2)]]) {
    const target = path.join(dataDir, name), temporary = target + '.' + process.pid + '.tmp';
    fs.writeFileSync(temporary, text);
    fs.renameSync(temporary, target);
  }
}

// 已验收产物里有没有比索引更新的（新验收的字）：有则索引过期，需要重建才能把新实例收进来。
function indexStale(dataDir, meta) {
  if (!meta?.built_at) return true;
  const built = Date.parse(meta.built_at);
  const reviewedDir = path.join(dataDir, 'reviewed');
  if (!fs.existsSync(reviewedDir)) return false;
  for (const name of fs.readdirSync(reviewedDir)) {
    if (!name.endsWith('.json')) continue;
    if (fs.statSync(path.join(reviewedDir, name)).mtimeMs > built + 1000) return true;
  }
  return false;
}

const cache = new Map();

// 读索引。rebuild 为假时只读现成的：缺失、meta 哈希对不上或没装载过都返回 null，绝不构建（判定路径用，免得把构建拖进页面请求）。
// rebuild 为真时缺失、哈希不符或有更新的已验收产物就先经脚本重建再读。
export function loadStrokePriors(dataDir, {root = DEFAULT_ROOT, rebuild = false} = {}) {
  const file = path.join(dataDir, INDEX_FILE), metaFile = path.join(dataDir, META_FILE);
  const stamp = () => [file, metaFile].map(name => { try { const s = fs.statSync(name); return s.mtimeMs + ':' + s.size; } catch { return 'missing'; } }).join('|');
  const key = stamp();
  const hit = cache.get(dataDir);
  if (!rebuild && hit && hit.key === key) return hit.value;
  // 完好＝索引文件在，且 meta 记的哈希等于文件现行内容的哈希；重建后重新读 meta 再判。
  const intact = () => {
    if (!fs.existsSync(file)) return null;
    const current = readJson(metaFile);
    return current && current.index_sha256 === sha256(fs.readFileSync(file)) ? current : null;
  };
  if (rebuild && (!intact() || indexStale(dataDir, readJson(metaFile)))) {
    const result = spawnSync(process.execPath, [path.join(root, 'scripts/production/build-stroke-priors.mjs'), '--root', root, '--data', dataDir, '--quiet'], {stdio: ['ignore', 'ignore', 'inherit']});
    if (result.status) throw Error('先验索引构建失败');
  }
  const meta = intact();
  if (!meta) return null;
  const value = {index: JSON.parse(fs.readFileSync(file, 'utf8')), sha256: meta.index_sha256, meta, dataDir};
  cache.set(dataDir, {key: stamp(), value});
  return value;
}

// 某一笔的证据节点：自身节点或最近的、索引里有实例的祖先（好 的横归 子，不归没有实例的 了）。没有则为 null。
export function evidenceNode(strokeNode, components) {
  for (let node = strokeNode; node; node = node.parent) if (components[node.name]?.length) return node;
  return null;
}

const SOFT = ['uncertain_stroke_correspondence', 'stroke_playback_review'];

// 覆盖率报告：索引对全字表部件需求的覆盖，以及对当前仅软原因积压的可核对比例（止损点看后者）。
// 另列「没有其他可疑」的积压字数：先验只解除软原因，可疑笔、规则命中与加粗中线超限仍要人工或别的证据。
export function coverageReport({root = DEFAULT_ROOT, dataDir = path.join(root, 'data'), priors = loadStrokePriors(dataDir, {root})} = {}) {
  if (!priors) return {text: '没有可用的先验索引，先运行 node scripts/production/build-stroke-priors.mjs\n', stopLoss: true, numbers: null};
  const catalog = readJson(path.join(dataDir, 'catalog.json')) ?? readJson(path.join(root, 'data', 'catalog.json'));
  const components = priors.index.components;
  const rows = (readJson(path.join(dataDir, 'auto-status.json'))?.rows) || {};
  const need = {chars: 0, names: new Set(), namesCovered: new Set(), nodes: 0, nodesCovered: 0, strokes: 0, strokesCovered: 0};
  const backlog = {soft: 0, coverable: 0, clean: 0, pool: 0, byTier: {}, missing: new Map()};
  const coverableChars = [], poolChars = [];
  for (const [char, entry] of Object.entries(catalog.characters)) {
    if (![1, 2, 3].includes(entry.tier)) continue;
    const located = strokeNodes(entry.sequence, componentTree(char, catalog.models), catalog.models);
    if (!located.ok) continue;
    need.chars++;
    let all = true;
    located.strokeNode.forEach(node => {
      const evidence = evidenceNode(node, components);
      need.strokes++;
      if (evidence) need.strokesCovered++; else { all = false; backlog.missing.set(node.name, (backlog.missing.get(node.name) || 0) + 1); }
    });
    for (const node of located.nodes.slice(1)) { need.nodes++; need.names.add(node.name); if (components[node.name]?.length) { need.nodesCovered++; need.namesCovered.add(node.name); } }
    const row = rows[char] || {};
    if (row.a && ['automatic_pass', 'reviewed_pass'].includes(row.v)) continue;
    const candidate = readJson(path.join(dataDir, 'auto', codePoint(char) + '.json'));
    const reasons = (candidate?.reasons || []).filter(reason => reason !== 'candidate_outdated');
    if (!reasons.length || !reasons.every(reason => SOFT.includes(reason))) continue;
    backlog.soft++;
    const tier = backlog.byTier[entry.tier] ||= {soft: 0, coverable: 0, clean: 0, pool: 0};
    tier.soft++;
    if (!all) continue;
    backlog.coverable++; tier.coverable++; coverableChars.push(char);
    const review = candidate.automatic_review;
    const clean = !!review && !(review.suspect_strokes || []).length && !(review.stroke_checks || []).length
      && !(review.uncovered != null && review.limit != null && review.uncovered > review.limit) && !(review.missing_evidence || []).length;
    if (clean) { backlog.clean++; tier.clean++; backlog.pool++; tier.pool++; poolChars.push(char); }
  }
  // 没有证据的笔按它自己的节点名计，看缺的是哪些部件。
  const missingTop = [...backlog.missing].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([name, count]) => `${name} ${count}`).join('、');
  const pct = (a, b) => b ? (100 * a / b).toFixed(1) + '%' : '-';
  const ratio = backlog.soft ? backlog.coverable / backlog.soft : 0;
  const stopLoss = ratio < 0.4;
  const text = [
    '# 先验覆盖率（止损点）', '',
    `索引：${Object.keys(components).length} 个部件、${priors.meta.instances} 个实例，来自 ${priors.meta.chars} 个已验收字；哈希 \`${priors.sha256.slice(0, 12)}\`。`, '',
    '## 对全字表的部件需求', '',
    `| 口径 | 覆盖／需求 | 占比 |`, `|---|---|---|`,
    `| 部件名（不含整字根） | ${need.namesCovered.size}／${need.names.size} | ${pct(need.namesCovered.size, need.names.size)} |`,
    `| 字×部件出现 | ${need.nodesCovered}／${need.nodes} | ${pct(need.nodesCovered, need.nodes)} |`,
    `| 笔画（最近的有实例祖先） | ${need.strokesCovered}／${need.strokes} | ${pct(need.strokesCovered, need.strokes)} |`, '',
    '## 对当前仅软原因的积压', '',
    '| 层级 | 仅软原因 | 全部笔画可核对 | 其中无其他可疑 |', '|---|---|---|---|',
    ...[1, 2, 3].map(tier => { const t = backlog.byTier[tier] || {soft: 0, coverable: 0, clean: 0}; return `| ${tier} | ${t.soft} | ${t.coverable} | ${t.clean} |`; }),
    `| 合计 | ${backlog.soft} | ${backlog.coverable}（${pct(backlog.coverable, backlog.soft)}） | ${backlog.pool}（${pct(backlog.pool, backlog.soft)}） |`, '',
    `止损线：可核对比例 ≥40%。${stopLoss ? '**未达标，止损：停止后续任务组，改走自举或另议。**' : '达标，继续。'}`, '',
    '「无其他可疑」＝判定里没有可疑笔、规则命中、加粗中线超限或缺证据。先验通过只解除软原因时，自动放行的上限是这一列。', '',
    `缺实例最多的部件（按无证据笔数）：${missingTop}。`, '',
  ].join('\n');
  return {text, stopLoss, numbers: {need: {names: need.names.size, namesCovered: need.namesCovered.size, nodes: need.nodes, nodesCovered: need.nodesCovered, strokes: need.strokes, strokesCovered: need.strokesCovered}, backlog: {soft: backlog.soft, coverable: backlog.coverable, clean: backlog.clean, pool: backlog.pool, byTier: backlog.byTier}, coverableChars, poolChars}};
}

// ---------- 配准与逐笔核对 ----------

const GLYPH_TOP = 900;
const glyphX = (px, size) => (px + 0.5) * 1024 / size;
const glyphY = (py, size) => GLYPH_TOP - (py + 0.5) * 1024 / size;
const pixelX = (x, size) => Math.floor(x * size / 1024);
const pixelY = (y, size) => Math.floor((GLYPH_TOP - y) * size / 1024);
const ratioOf = box => (box[2] - box[0]) / Math.max(1e-6, box[3] - box[1]);

function outlineBounds(paths) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const path of paths) for (const [x0, y0, x1, y1] of pathToSegments(path)) {
    box[0] = Math.min(box[0], x0, x1); box[1] = Math.min(box[1], y0, y1);
    box[2] = Math.max(box[2], x0, x1); box[3] = Math.max(box[3], y0, y1);
  }
  return box.every(Number.isFinite) ? box : null;
}

// 路径按折线链变换（曲线已由 pathToSegments 展成线段），输出可直接栅格化的 M…L…Z 路径串。变换为 x′＝tx＋sx·x，y′＝ty＋sy·y。
function transformPath(path, t) {
  const lines = [];
  let current = null;
  for (const [x0, y0, x1, y1] of pathToSegments(path)) {
    if (!current || Math.abs(current.at(-1)[0] - x0) > 1e-6 || Math.abs(current.at(-1)[1] - y0) > 1e-6) { current = [[x0, y0]]; lines.push(current); }
    current.push([x1, y1]);
  }
  return lines.map(line => 'M ' + line.map(([x, y]) => `${round(t.tx + t.sx * x)} ${round(t.ty + t.sy * y)}`).join(' L ') + ' Z').join(' ');
}

// 包围盒对齐：from 框线性映到 to 框，x、y 独立缩放加平移。
function bboxTransform(from, to) {
  const sx = (to[2] - to[0]) / Math.max(1e-6, from[2] - from[0]), sy = (to[3] - to[1]) / Math.max(1e-6, from[3] - from[1]);
  return {sx, sy, tx: to[0] - sx * from[0], ty: to[1] - sy * from[1]};
}

// 方形膨胀（半边长 r）：只处理掩码包围盒外扩 r 的范围。
function maskBounds(mask, size) {
  let x0 = size, y0 = size, x1 = -1, y1 = -1;
  for (let p = 0; p < mask.length; p++) if (mask[p]) { const x = p % size, y = (p / size) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : [x0, y0, x1, y1];
}

function dilate(mask, size, radius) {
  if (!(radius > 0)) return mask;
  const box = maskBounds(mask, size);
  if (!box) return mask;
  const r = Math.min(96, Math.round(radius)), rx0 = Math.max(0, box[0] - r), rx1 = Math.min(size - 1, box[2] + r), ry0 = Math.max(0, box[1] - r), ry1 = Math.min(size - 1, box[3] + r);
  const pass = new Uint8Array(size * size), out = new Uint8Array(size * size);
  for (let y = ry0; y <= ry1; y++) for (let x = rx0; x <= rx1; x++) {
    const row = y * size;
    for (let d = -r; d <= r; d++) { const xx = x + d; if (xx >= 0 && xx < size && mask[row + xx]) { pass[row + x] = 1; break; } }
  }
  for (let y = ry0; y <= ry1; y++) for (let x = rx0; x <= rx1; x++) {
    for (let d = -r; d <= r; d++) { const yy = y + d; if (yy >= 0 && yy < size && pass[yy * size + x]) { out[y * size + x] = 1; break; } }
  }
  return out;
}

// 粗栅格上的配准得分（对细笔画稳健）：实例像素落进原生墨迹容差内的比例 cover。
// 不看「区域内墨迹被实例盖住多少」：包围结构的部件框里本来就是别的部件的墨迹。实例先在自身坐标系膨胀 tolerance 像素，随变换一起采样。
function coarseScore(sample, size, ink, inkDilated, rx0, rx1, ry0, ry1, t) {
  let cover = 0, total = 0;
  for (let py = ry0; py <= ry1; py++) {
    const row = Math.floor((GLYPH_TOP - (glyphY(py, size) - t.ty) / t.sy) * size / 1024);
    const base = row * size, inside = row >= 0 && row < size;
    for (let px = rx0; px <= rx1; px++) {
      let m = 0, md = 0;
      if (inside) {
        const col = Math.floor(((glyphX(px, size) - t.tx) / t.sx) * size / 1024);
        if (col >= 0 && col < size) m = sample(base, col);
      }
      if (m) { total++; if (inkDilated[py * size + px]) cover++; }
    }
  }
  return total ? cover / total : 0;
}

// 在初值附近搜索：平移 ±shift、缩放取 scales（绕部件中心），取得分最大者。区域＝目标框（有骨架框时并入）外扩 shift。
function searchRegion(box, extra, size, params) {
  const [x0, y0, x1, y1] = box, [ex0, ey0, ex1, ey1] = extra ?? box;
  return [Math.max(0, pixelX(Math.min(x0, ex0) - params.shift, size)), Math.min(size - 1, Math.ceil((Math.max(x1, ex1) + params.shift) * size / 1024) - 1),
    Math.max(0, pixelY(Math.max(y1, ey1) + params.shift, size)), Math.min(size - 1, Math.ceil((GLYPH_TOP - (Math.min(y0, ey0) - params.shift)) * size / 1024) - 1)];
}

function searchCoarse(mask, size, ink, inkDilated, box, extra, initial, params) {
  const shifts = [];
  for (let d = -params.shift; d <= params.shift; d += params.shiftStep) shifts.push(d);
  const read = (base, col) => mask[base + col];
  const [rx0, rx1, ry0, ry1] = searchRegion(box, extra, size, params);
  const [x0, y0, x1, y1] = box;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let best = null;
  for (const fx of params.scales) for (const fy of params.scales) for (const dx of shifts) for (const dy of shifts) {
    const t = {sx: fx * initial.sx, sy: fy * initial.sy, tx: cx + fx * (initial.tx - cx) + dx, ty: cy + fy * (initial.ty - cy) + dy};
    const score = coarseScore(read, size, ink, inkDilated, rx0, rx1, ry0, ry1, t);
    if (!best || score > best.score) best = {score, t};
  }
  return best;
}

// 实例产物：从冻结产物读取并核对索引记的哈希，对不上（索引过期）就不用这个实例。
function instanceGlyph(dataDir, char, products, cache) {
  if (cache.has(char)) return cache.get(char);
  const glyph = readJson(reviewedFile(dataDir, char));
  const usable = glyph && products[char] === sha256(JSON.stringify(glyph)) ? glyph : null;
  cache.set(char, usable);
  return usable;
}

// 中线按弧长均匀取 n 个站点。
function stations(points, n) {
  const cumulative = [0];
  for (let i = 1; i < points.length; i++) cumulative.push(cumulative.at(-1) + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const length = cumulative.at(-1), out = [];
  if (!(length > 0)) return Array.from({length: n}, () => [...points[0]]);
  for (let k = 0, j = 1; k < n; k++) {
    const d = length * k / (n - 1);
    while (j < cumulative.length - 1 && cumulative[j] < d) j++;
    const span = cumulative[j] - cumulative[j - 1], t = span ? (d - cumulative[j - 1]) / span : 0;
    out.push([points[j - 1][0] + t * (points[j][0] - points[j - 1][0]), points[j - 1][1] + t * (points[j][1] - points[j - 1][1])]);
  }
  return out;
}

const discs = new Map();
function disc(radius) {
  const r = Math.min(64, Math.max(1, Math.round(radius)));
  if (!discs.has(r)) {
    const offsets = [];
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r) offsets.push([dx, dy]);
    discs.set(r, offsets);
  }
  return discs.get(r);
}

// 圆盘内同时满足各掩码条件的像素计数：count(reference ∧ filter ∧ [candidate])。
function discCount(centre, offsets, size, reference, filter, candidate) {
  let total = 0, covered = 0;
  const [cx, cy] = centre;
  for (const [dx, dy] of offsets) {
    const x = cx + dx, y = cy + dy;
    if (x < 0 || y < 0 || x >= size || y >= size) continue;
    const q = y * size + x;
    if (!reference[q] || (filter && !filter[q])) continue;
    total++;
    if (!candidate || candidate[q]) covered++;
  }
  return [total, covered];
}

// 沿实例中线的覆盖曲线：每站以半径 r 的圆盘内参考笔像素，落在候选本笔容差内的比例；返回曲线与覆盖不足的最长连续区段 [起, 止)。
function coverageProfile(reference, near, centres, radius, size, params, zone) {
  const offsets = disc(radius), profile = [];
  for (const [cx, cy] of centres) {
    if (zone && cx >= 0 && cy >= 0 && cx < size && cy < size && zone[cy * size + cx]) { profile.push(null); continue; }
    const [total, covered] = discCount([cx, cy], offsets, size, reference, null, near);
    profile.push(total < 4 ? null : covered / total);
  }
  // 最长连续低覆盖区段：接点区的站点（null）不打断区段——整笔都没了时缺段应报满，而不是被接点切成两截取其一。
  let best = [0, 0], start = -1, last = -1;
  for (let i = 0; i <= profile.length; i++) {
    const value = i < profile.length ? profile[i] : null;
    const low = value !== null && value < params.coverMin;
    if (low) { if (start < 0) start = i; last = i; }
    if (value !== null && !low && start >= 0) { if (last + 1 - start > best[1] - best[0]) best = [start, last + 1]; start = -1; }
  }
  if (start >= 0 && last + 1 - start > best[1] - best[0]) best = [start, last + 1];
  return {profile, run: best};
}

// 缺段内离候选本笔容差仍有距离的参考像素，落在了候选的哪一笔里（逐笔标签图）。
function destination(reference, near, centres, radius, size, run, labels) {
  const offsets = disc(radius), counts = new Map();
  let total = 0;
  for (let s = run[0]; s < run[1]; s++) {
    const [cx, cy] = centres[s];
    for (const [dx, dy] of offsets) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const q = y * size + x;
      // 去向统计不看接点区：缺段已经成立，它的墨迹落在哪一笔就是哪一笔（整笔并进邻笔时邻笔恰是沿长边相接的那一笔）。
      if (!reference[q] || near[q]) continue;
      total++;
      const label = labels[q];
      counts.set(label, (counts.get(label) || 0) + 1);
    }
  }
  let best = 0;
  for (const [label, count] of counts) if (label > 0 && count > (counts.get(best) || 0)) best = label;
  return {total, stroke: best || null, share: total && best ? counts.get(best) / total : 0};
}

// 候选第 k 笔多出、落在实例别的笔里且在接点区之外的墨迹：占本笔面积的比例，与沿那笔中线的区段。
function foreignInk(candidate, references, centresOf, radiusOf, size, own, params, zone) {
  let best = null, area = 0;
  for (let q = 0; q < candidate.length; q++) if (candidate[q]) area++;
  references.forEach((reference, k2) => {
    if (k2 === own) return;
    let overlap = 0;
    for (let q = 0; q < candidate.length; q++) if (candidate[q] && reference[q] && !(zone && zone[q])) overlap++;
    if (!overlap) return;
    const ratio = overlap / Math.max(1, area);
    if (best && ratio <= best.ratio) return;
    const offsets = disc(radiusOf[k2]), centres = centresOf[k2];
    let from = -1, to = -1;
    centres.forEach(([cx, cy], s) => {
      if (zone && cx >= 0 && cy >= 0 && cx < size && cy < size && zone[cy * size + cx]) return;
      let total = 0, covered = 0;
      for (const [dx, dy] of offsets) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const q = y * size + x;
        if (!reference[q] || (zone && zone[q])) continue;
        total++;
        if (candidate[q]) covered++;
      }
      if (total >= 4 && covered / total >= params.coverMin) { if (from < 0) from = s; to = s + 1; }
    });
    best = {ratio, index: k2, from, to};
  });
  return best;
}

// 掩码整体平移（像素），越界部分丢弃。
function shiftMask(mask, size, dx, dy) {
  if (!dx && !dy) return mask;
  const out = new Uint8Array(mask.length);
  for (let y = Math.max(0, dy); y < Math.min(size, size + dy); y++) {
    const from = (y - dy) * size + Math.max(0, dx), to = y * size + Math.max(0, dx), count = size - Math.abs(dx);
    out.set(mask.subarray(from, from + count), to);
  }
  return out;
}

const polylineLength = points => points.slice(1).reduce((sum, p, j) => sum + Math.hypot(p[0] - points[j][0], p[1] - points[j][1]), 0);

// 逐笔对齐。同一部件在不同字里比例会变（底部的 女 比独体的 女 扁，虫 的口比 翀 的口低），整部件的仿射对不齐每一笔：
// 先把参考笔的中线中点平移到候选笔的中线中点（不依赖搜索范围），再在 ±refineShift 像素（步长 3）内细调，取「参考落进候选容差的比例」
// 与「候选落进参考容差的比例」里较小者的最大值，平移越大略扣分。平移不改变笔形：半截或对调的笔仍对不齐。
// 掩码的墨迹重心（像素坐标）。
function centroid(mask, size) {
  let x = 0, y = 0, n = 0;
  for (let p = 0; p < mask.length; p++) if (mask[p]) { x += p % size; y += (p / size) | 0; n++; }
  return n ? [x / n, y / n] : null;
}

function alignStroke(reference, nearReference, referenceMedian, candidate, near, candidateMedian, size, params) {
  // 基准平移取两笔墨迹重心之差：重心只看墨迹，不看中线怎么描（人工描的中线起止点各有习惯，中点会差出一大截）。
  const centreA = centroid(reference, size), centreB = centroid(candidate, size);
  const base = centreA && centreB ? [Math.round(centreB[0] - centreA[0]), Math.round(centreB[1] - centreA[1])] : [0, 0];
  const boxA = maskBounds(reference, size), boxB = maskBounds(candidate, size);
  if (!boxA || !boxB) return {dx: base[0], dy: base[1], score: 0};
  const rx0 = Math.max(0, Math.min(boxA[0] + base[0], boxB[0]) - params.refineShift), rx1 = Math.min(size - 1, Math.max(boxA[2] + base[0], boxB[2]) + params.refineShift);
  const ry0 = Math.max(0, Math.min(boxA[1] + base[1], boxB[1]) - params.refineShift), ry1 = Math.min(size - 1, Math.max(boxA[3] + base[1], boxB[3]) + params.refineShift);
  const sample = (mask, x, y) => x >= 0 && y >= 0 && x < size && y < size ? mask[y * size + x] : 0;
  let best = {score: -1, dx: 0, dy: 0};
  for (let dy = -params.refineShift; dy <= params.refineShift; dy += 3) for (let dx = -params.refineShift; dx <= params.refineShift; dx += 3) {
    const ox = base[0] + dx, oy = base[1] + dy;
    let total = 0, cover = 0, cTotal = 0, fill = 0;
    for (let y = ry0; y <= ry1; y++) for (let x = rx0; x <= rx1; x++) {
      const q = y * size + x;
      if (sample(reference, x - ox, y - oy)) { total++; if (near[q]) cover++; }
      if (candidate[q]) { cTotal++; if (sample(nearReference, x - ox, y - oy)) fill++; }
    }
    const score = total && cTotal ? Math.min(cover / total, fill / cTotal) - 0.001 * (Math.abs(dx) + Math.abs(dy)) : 0;
    if (score > best.score) best = {score, dx, dy};
  }
  return {dx: base[0] + best.dx, dy: base[1] + best.dy, score: round(best.score)};
}

// 中线一致性：候选中线与对齐后的参考中线各取 n 个站点逐一比距离。偏差按 max(参考中线长, medianFloor) 归一——
// 点一类短笔的中线描法差异按自身长度算会显得很大。reversed＝首尾对调后明显更接近（运笔方向反了）；lengthRatio＝候选中线长／参考中线长。
function medianAgreement(referenceStations, candidateStations, params) {
  const n = referenceStations.length, length = polylineLength(referenceStations) || 1, scale = Math.max(length, params.medianFloor);
  const distance = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  let forward = 0, backward = 0, worst = 0;
  for (let i = 0; i < n; i++) {
    const f = distance(referenceStations[i], candidateStations[i]);
    forward += f; backward += distance(referenceStations[i], candidateStations[n - 1 - i]); if (f > worst) worst = f;
  }
  const reversed = backward < 0.7 * forward;
  return {reversed, offset: (reversed ? backward : forward) / n / scale, maxOffset: reversed ? null : worst / scale, lengthRatio: polylineLength(candidateStations) / length};
}

// 核对一个部件组：预选实例（不用目标字自己的）、配准、逐笔度量。strokeList 为候选里属于该节点子树的笔画序号（升序），与实例的笔画按次序对应。
function verifyGroup({node, strokeList, char, glyph, sequence, guide, ink, inkDilated, components, dataDir, products, params, labels, candidateMasks}) {
  const insufficient = reason => ({component: node.name, strokes: strokeList.map(i => i + 1), quality: 0, trusted: false, reason,
    rows: strokeList.map(i => ({stroke: i + 1, component: node.name, verdict: 'insufficient'}))});
  const strokesOf = strokeList.map(i => glyph.strokes[i]);
  const targetBox = outlineBounds(strokesOf);
  if (!targetBox) return insufficient('候选轮廓为空');
  const guideBox = guide?.length === glyph.strokes.length && strokeList.every(i => guide[i]?.length >= 2) ? bounds(strokeList.flatMap(i => guide[i])) : null;
  // 预选先看结构位置（同部件在同样的结构位置上形态最接近），再看长宽比与尺寸（宋体笔画粗细不随部件缩放，尺寸相近笔重才对得上）。
  const context = nodeContext(node);
  const targetRatio = ratioOf(targetBox), width = targetBox[2] - targetBox[0], height = targetBox[3] - targetBox[1];
  const usable = (components[node.name] || []).filter(instance => instance.char !== char && instance.strokes.length === strokeList.length);
  if (!usable.length) return insufficient('索引里没有本字以外、笔画数一致的实例');
  const similarity = instance => Math.abs(Math.log(ratioOf(instance.bbox) / targetRatio)) + 0.5 * (Math.abs(Math.log((instance.bbox[2] - instance.bbox[0]) / width)) + Math.abs(Math.log((instance.bbox[3] - instance.bbox[1]) / height)));
  const rank = instance => -contextMatch(context, (instance.context || '').split('|').filter(Boolean)) + 0.25 * similarity(instance);
  usable.sort((a, b) => rank(a) - rank(b));
  const size = params.coarse, cache = new Map();
  let best = null, tried = 0;
  // 按相近度从近到远试实例，够好就停；骨架引导的初值只在包围盒初值都不够好时再试。
  for (const instance of usable.slice(0, params.prefilter)) {
    const product = instanceGlyph(dataDir, instance.char, products, cache);
    if (!product) continue;
    const mask = rasterize(instance.strokes.map(i => product.strokes[i]), size);
    const found = searchCoarse(mask, size, ink, inkDilated, targetBox, null, bboxTransform(instance.bbox, targetBox), params);
    tried++;
    if (found && found.score > (best?.quality ?? -1)) best = {quality: found.score, t: found.t, instance, product, source: 'bbox', mask};
    if (best.quality >= params.qualityMin + 0.05) break;
  }
  if (best && best.quality < params.qualityMin && guideBox) {
    const found = searchCoarse(best.mask, size, ink, inkDilated, targetBox, guideBox, bboxTransform(best.instance.bbox, guideBox), params);
    if (found && found.score > best.quality) best = {...best, quality: found.score, t: found.t, source: 'guide'};
  }
  if (!best) return insufficient(tried ? '没有可用的实例产物' : '没有笔画数一致的实例');
  const group = {component: node.name, depth: node.depth, strokes: strokeList.map(i => i + 1), instance: {char: best.instance.char, strokes: best.instance.strokes}, quality: round(best.quality), source: best.source};
  if (best.quality < params.qualityMin) return {...group, trusted: false, reason: '配准不可信', rows: strokeList.map(i => ({stroke: i + 1, component: node.name, verdict: 'insufficient'}))};
  const t = best.t, fine = params.fine, unit = 1024 / fine;
  const references = best.instance.strokes.map(i => rasterize([transformPath(best.product.strokes[i], t)], fine));
  const candidates = strokeList.map(i => candidateMasks(i));
  const area = mask => { let sum = 0; for (let q = 0; q < mask.length; q++) sum += mask[q]; return sum; };
  const referenceAreas = references.map(area), candidateAreas = candidates.map(area);
  const referenceStations = best.instance.strokes.map(i => stations(best.product.medians[i].map(([x, y]) => [t.tx + t.sx * x, t.ty + t.sy * y]), params.stations));
  const candidateStations = strokeList.map(i => stations(glyph.medians[i], params.stations));
  // 逐笔对齐与容差。站点半径＝参考笔的半笔宽；容差取参考、候选两笔半笔宽里的较大者（小口的竖到大口会变粗，粗细差不不算多出）。
  const prepared = strokeList.map((strokeIndex, k) => {
    const reference = references[k], candidate = candidates[k];
    const referenceLength = polylineLength(referenceStations[k]) / unit, candidateLength = polylineLength(candidateStations[k]) / unit;
    const radius = Math.min(params.radiusMax, Math.max(params.radiusMin, 0.5 * referenceAreas[k] / Math.max(1, referenceLength)));
    const candidateRadius = Math.min(params.radiusMax, Math.max(params.radiusMin, 0.5 * candidateAreas[k] / Math.max(1, candidateLength)));
    const margin = Math.max(params.margin, radius, candidateRadius);
    const nearReference = dilate(reference, fine, margin), near = dilate(candidate, fine, margin);
    const alignment = alignStroke(reference, nearReference, referenceStations[k], candidate, near, candidateStations[k], fine, params);
    const shift = [alignment.dx, alignment.dy];
    return {reference: shiftMask(reference, fine, shift[0], shift[1]), nearReference: shiftMask(nearReference, fine, shift[0], shift[1]), candidate, near, radius, margin, shift, alignment: alignment.score,
      stations: referenceStations[k].map(([x, y]) => [pixelX(x, fine) + shift[0], pixelY(y, fine) + shift[1]])};
  });
  // 接点区：本笔参考与别的参考笔相触处外扩（两笔半径之和＋容差）。切法在这里本就有余地（交叉块归谁、接口挪一个衬线），不算缺段也不算多出。
  // 两笔各自平移后可能被拉开，相触判定的容差取两笔平移量之差。
  const zoneInfo = prepared.map(() => []);
  const zones = prepared.map((own, k) => {
    let zone = null;
    prepared.forEach((other, k2) => {
      if (k2 === k) return;
      const tolerance = Math.hypot(own.shift[0] - other.shift[0], own.shift[1] - other.shift[1]) + 2;
      const touching = dilate(other.reference, fine, Math.min(48, tolerance)), touch = new Uint8Array(fine * fine);
      for (let q = 0; q < touch.length; q++) touch[q] = own.reference[q] && touching[q] ? 1 : 0;
      const grown = dilate(touch, fine, own.radius + other.radius + params.margin);
      zoneInfo[k].push({other: strokeList[k2] + 1, touch: touch.reduce((a, b) => a + b, 0), tolerance: round(tolerance)});
      if (!zone) zone = grown; else for (let q = 0; q < zone.length; q++) zone[q] |= grown[q];
    });
    return zone;
  });
  const rows = strokeList.map((strokeIndex, k) => {
    const {reference, nearReference, candidate, near, radius, margin, shift, alignment, stations: pixels} = prepared[k], zone = zones[k];
    const {profile, run} = coverageProfile(reference, near, pixels, radius, fine, params, zone);
    const missingRatio = (run[1] - run[0]) / params.stations;
    const foreign = foreignInk(candidate, prepared.map(p => p.reference), prepared.map(p => p.stations), prepared.map(p => p.radius), fine, k, params, zone);
    const median = medianAgreement(prepared[k].stations.map(([x, y]) => [x * unit, GLYPH_TOP - y * unit]), candidateStations[k], params);
    let missing = null, extra = null, verdict = 'ok';
    let destShare = 0;
    if (missingRatio >= params.missingSuspect) {
      const dest = destination(reference, near, pixels, radius, fine, run, labels());
      destShare = dest.share;
      missing = {from: round(run[0] / params.stations), to: round(run[1] / params.stations), ratio: round(missingRatio), to_stroke: dest.stroke, share: round(dest.share)};
      verdict = missingRatio >= params.missingHigh && dest.share >= params.destMin ? 'wrong' : 'suspect';
    }
    if (foreign && foreign.ratio >= params.foreignSuspect) {
      extra = {stroke: strokeList[foreign.index] + 1, ratio: round(foreign.ratio), from: foreign.from < 0 ? null : round(foreign.from / params.stations), to: foreign.to < 0 ? null : round(foreign.to / params.stations)};
      if (foreign.ratio >= params.foreignHigh) verdict = 'wrong';
      else if (verdict === 'ok') verdict = 'suspect';
    }
    // 中线：方向反了是错；平均偏差或长度比超出可疑档进可疑，超出高置信档判不符。
    const medianNote = {reversed: median.reversed, offset: round(median.offset), max_offset: round(median.maxOffset ?? 1), length_ratio: round(median.lengthRatio)};
    let medianIssue = null;
    const tooShort = median.lengthRatio < params.lengthRatioLow, tooLong = median.lengthRatio > params.lengthRatioHigh;
    if (median.reversed) { medianIssue = '方向相反'; verdict = 'wrong'; }
    else if (median.offset >= params.medianOffsetHigh || tooShort || tooLong) { medianIssue = tooShort ? `中线只有参考的 ${pct(median.lengthRatio)}` : tooLong ? `中线长达参考的 ${pct(median.lengthRatio)}` : `中线偏离 ${pct(median.offset)}`; verdict = 'wrong'; }
    else if (median.offset >= params.medianOffsetSuspect) { medianIssue = `中线偏离 ${pct(median.offset)}`; if (verdict === 'ok') verdict = 'suspect'; }
    return {stroke: strokeIndex + 1, feature: sequence[strokeIndex][0], component: node.name, verdict, missing, foreign: extra, shift, alignment, margin, median: {...medianNote, issue: medianIssue},
      raw: {missingRatio: round3(missingRatio), destShare: round3(destShare), foreignRatio: round3(foreign?.ratio ?? 0), offset: round3(median.offset), lengthRatio: round3(median.lengthRatio), reversed: median.reversed, quality: best.quality},
      zone: params.debug ? zoneInfo[k] : undefined, profile: profile.map(v => v === null ? null : Math.round(v * 100))};
  });
  return {...group, trusted: true, reason: null, transform: {sx: round(t.sx), sy: round(t.sy), tx: round(t.tx), ty: round(t.ty)}, rows};
}

// 核对一个候选。证据组＝树上有实例的每个节点（不含目标字自己的实例），核对它子树里的全部笔画；一笔同时被深浅几组覆盖时，
// 取配准得分最高（并列取更深）的可信组（实例更合、更具体）。全部笔画通过为 pass，有高置信不符为 fail，其余（可疑或证据不足）为 partial。
// outline 为目标字的原生轮廓路径（配准的目标墨迹），guide 为骨架引导的逐笔中线（缺时为 null），priors 为 loadStrokePriors 的结果。
export function verifyStrokePrior({char, glyph, sequence, catalog, outline, priors, guide = null, params: overrides = {}}) {
  const started = performance.now();
  const params = {...DEFAULT_PARAMS, ...overrides};
  if (!priors) return null;
  const components = priors.index.components;
  const tree = componentTree(char, catalog.models);
  const located = tree ? strokeNodes(sequence, tree, catalog.models) : null;
  const result = {criterion: PRIOR_CRITERION_VERSION, params_sha256: paramsSha256(overrides), index_sha256: priors.sha256, glyph_sha256: sha256(JSON.stringify(glyph)), char, verdict: 'partial', groups: [], strokes: [], notes: []};
  const finish = () => { result.msecs = Math.round(performance.now() - started); return result; };
  if (!located?.ok || glyph.strokes.length !== sequence.length || glyph.medians?.length !== sequence.length) {
    result.notes.push('部件对不上或笔数不符');
    result.strokes = glyph.strokes.map((_, i) => ({stroke: i + 1, feature: sequence[i]?.[0] ?? null, verdict: 'insufficient'}));
    return finish();
  }
  const depth = new Map(); located.nodes.forEach(node => { depth.set(node, node.parent ? depth.get(node.parent) + 1 : 0); node.depth = depth.get(node); });
  const under = located.nodes.map(node => located.strokeNode.map((owner, i) => owner === node || isDescendant(owner, node) ? i : -1).filter(i => i >= 0));
  // 原生轮廓的多条子路径须合成一条路径再 even-odd 填充，否则孔洞（口、日的内部）会被各自的子路径填满。
  const ink = rasterize([Array.isArray(outline) ? outline.join(' ') : outline], params.coarse);
  const inkDilated = dilate(ink, params.coarse, params.tolerance);
  const maskCache = new Map();
  // 空轮廓（合成测试或失败候选）给空掩码，栅格器不收空路径。
  const candidateMasks = i => { if (!maskCache.has(i)) maskCache.set(i, glyph.strokes[i] ? rasterize([glyph.strokes[i]], params.fine) : new Uint8Array(params.fine * params.fine)); return maskCache.get(i); };
  let labelMap = null;
  // 逐笔标签图只在需要判断去向时才建。
  const labels = () => {
    if (labelMap) return labelMap;
    labelMap = new Int16Array(params.fine * params.fine);
    glyph.strokes.forEach((_, i) => { const mask = candidateMasks(i); for (let q = 0; q < mask.length; q++) if (mask[q] && !labelMap[q]) labelMap[q] = i + 1; });
    return labelMap;
  };
  located.nodes.forEach((node, i) => {
    // 整字根（左右／上下结构的字本身）不作证据组：它最浅、最大，只重复 deeper 组的结论；单部件字的根照常核对。
    if (!under[i].length || (i === 0 && node.children.length) || !(components[node.name] || []).some(instance => instance.char !== char && instance.strokes.length === under[i].length)) return;
    const verified = verifyGroup({node, strokeList: under[i], char, glyph, sequence, guide, ink, inkDilated, components, dataDir: priors.dataDir, products: priors.index.products, params, labels, candidateMasks});
    result.groups.push({component: verified.component, depth: depth.get(node), strokes: verified.strokes, instance: verified.instance, quality: verified.quality, source: verified.source, trusted: verified.trusted, reason: verified.reason, transform: verified.transform ?? null});
    for (const row of verified.rows) result.strokes.push({...row, group: result.groups.length - 1});
  });
  // 没被任何组覆盖的笔：证据不足。
  located.strokeNode.forEach((node, i) => { if (!result.strokes.some(stroke => stroke.stroke === i + 1)) result.strokes.push({stroke: i + 1, feature: sequence[i][0], component: node.name, verdict: 'insufficient'}); });
  // 一笔取「可信且配准得分最高、并列取更深」一组的结论。
  result.strokes = sequence.map((_, i) => {
    const rows = result.strokes.filter(stroke => stroke.stroke === i + 1);
    const chosen = rows.filter(stroke => result.groups[stroke.group]?.trusted).sort((a, b) => result.groups[b.group].quality - result.groups[a.group].quality || result.groups[b.group].depth - result.groups[a.group].depth)[0];
    return chosen ?? {...rows[0], verdict: 'insufficient'};
  });
  const verdicts = new Set(result.strokes.map(stroke => stroke.verdict));
  result.verdict = verdicts.has('wrong') ? 'fail' : verdicts.size === 1 && verdicts.has('ok') ? 'pass' : 'partial';
  return finish();
}

function isDescendant(node, ancestor) {
  for (let current = node; current; current = current.parent) if (current === ancestor) return true;
  return false;
}

// 文字说明（审查页、读字脚本、判定说明共用）：不符与可疑的笔号、缺段与去向。
export function describeStrokePrior(prior) {
  if (!prior) return '';
  const label = {fail: '先验不符', partial: '先验证据不全', pass: '先验通过'};
  const parts = [];
  for (const stroke of prior.strokes) {
    if (stroke.verdict === 'ok' || stroke.verdict === 'insufficient') continue;
    const bits = [];
    if (stroke.missing) bits.push(`缺段 ${pct(stroke.missing.from)}–${pct(stroke.missing.to)}${stroke.missing.to_stroke ? `→第 ${stroke.missing.to_stroke} 笔` : ''}`);
    if (stroke.foreign) bits.push(`多出第 ${stroke.foreign.stroke} 笔的 ${pct(stroke.foreign.ratio)}`);
    if (stroke.median?.issue) bits.push(stroke.median.issue);
    parts.push(`第 ${stroke.stroke} 笔${bits.join('，')}`);
  }
  return `${label[prior.verdict]}${parts.length ? '：' + parts.join('；') : ''}`;
}
const pct = v => Math.round(v * 100) + '%';
const round3 = v => Math.round(v * 1000) / 1000;
