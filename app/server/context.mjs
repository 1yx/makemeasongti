// 共享初始化：启动一次，所有 API 模块共用。
// 候选目录（data/auto）：候选是流水线的工作状态、不入库（除少数钉住的样例），几个工作区共用一份——链接式的工作区（git worktree）用自己那份 data/ 时缺省指向
// 主工作区的 data/auto；另指了数据目录（DATA_DIR、测试的临时目录）时候选随数据目录；CANDIDATE_DIR 可以显式指定（OpenSpec folded-stroke-median-sampling D12）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {candidateDirFor} from '../lib/candidate-dir.mjs';

export {candidateDirFor};

export function createContext(root, dir) {
  const candidateDir = candidateDirFor(root, dir);
  const hash = s => crypto.createHash('sha256').update(s).digest('hex');
  const read = p => fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
  const write = (p, v) => {fs.mkdirSync(path.dirname(p), {recursive: true}); const t = p + '.tmp'; fs.writeFileSync(t, JSON.stringify(v, null, 2)); fs.renameSync(t, p);};

  const catalogPath = path.join(root, 'data/catalog.json');
  if (!fs.existsSync(catalogPath)) {
    const r = spawnSync(process.execPath, [path.join(root, 'scripts/production/prepare.mjs')], {stdio: 'inherit'});
    if (r.status) throw Error('catalog 构建失败');
  }
  const catalog = read(catalogPath);
  const catalogHash = hash(fs.readFileSync(catalogPath));
  const biTargets = read(path.join(root, 'scripts/radical-transfer-validation/inputs.json')).targets.map(r => r.char);
  const biTargetSet = new Set(biTargets);
  if (catalog.schema !== 2) throw Error('目录格式已更新，请运行 scripts/production/prepare.mjs');
  const template = read(path.join(root, 'data/components/必.json'));
  if (!template || template.source.template_sha256 !== hash(fs.readFileSync(path.join(root, 'data/reviewed/珌.json'))))
    throw Error('部件模板未准备或来源已变化');
  if (catalog.source.sha256 !== hash(fs.readFileSync(path.join(root, 'vendor/hanzi-chai-repertoire/repertoire.json.deflate'))))
    throw Error('字库快照已变化');

  const bridgeModules = fs.readdirSync(path.join(root, 'app/lib/bridges')).filter(f => f.endsWith('.mjs')).sort()
    .map(f => path.join(root, 'app/lib/bridges', f));
  const algorithmHash = hash([
    path.join(root, 'app/lib/production-core.mjs'), path.join(root, 'app/lib/review-policy.mjs'),
    path.join(root, 'app/lib/bridge-core.mjs'), ...bridgeModules,
    path.join(root, 'scripts/technical-validation/geometry.js'), path.join(root, 'scripts/technical-validation/raster-node.mjs'),
    path.join(root, 'scripts/technical-validation/pixel-patches.mjs'),
    path.join(root, 'scripts/production/prepare.mjs'), path.join(root, 'app/lib/repertoire.mjs'),
    path.join(root, 'app/lib/font-extract.mjs'),
    path.join(root, 'scripts/upstream-vector-validation/tool.mjs'), path.join(root, 'scripts/radical-transfer-validation/run.mjs'),
  ].map(p => fs.readFileSync(p)).join('\n'));
  const fontHashes = Object.fromEntries(fs.readdirSync(path.join(root, 'vendor/wenjin/ttf')).filter(p => p.endsWith('.ttf'))
    .map(p => [p, hash(fs.readFileSync(path.join(root, 'vendor/wenjin/ttf', p)))]));

  const files = (char, folder) => path.join(folder === 'auto' ? candidateDir : path.join(dir, folder), char.codePointAt(0).toString(16) + '.json');
  const traceFile = char => path.join(dir, 'manual', `${char}.json`);
  const revisionFor = (c, font = c.font_sha256) => hash(JSON.stringify({catalogHash, algorithmHash, template: template.source.template_sha256, font, reference: c.reference, leftRen: c.source?.left_ren_template || undefined, componentTemplate: c.component_template?.sha256, bridges: c.bridges, order: c.order, reversed: c.reversed, glyph: c.glyph, error: c.error}));

  return {root, dir, hash, read, write, catalog, catalogHash, biTargets, biTargetSet,
    template, algorithmHash, fontHashes, files, candidateDir, traceFile, revisionFor};
}
