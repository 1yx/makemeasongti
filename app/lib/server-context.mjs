// 服务端共享上下文：启动时初始化一次，被所有 API 模块使用。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile, execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {generate} from './production-core.mjs';
import {canApprove} from './review-policy.mjs';
import {extract, endpointsFor, validateBridges, mergePieces} from './bridge-core.mjs';
import {validateManual} from './manual-core.mjs';

export function createContext(root, dir) {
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

  const bridgeModules = fs.readdirSync(path.join(root, 'app/lib/bridges')).filter(f => f.endsWith('.mjs')).sort()
    .map(f => path.join(root, 'app/lib/bridges', f));
  const algorithmHash = hash([
    path.join(root, 'app/lib/production-core.mjs'), path.join(root, 'app/lib/review-policy.mjs'),
    path.join(root, 'app/lib/bridge-core.mjs'), ...bridgeModules,
    path.join(root, 'scripts/technical-validation/geometry.js'), path.join(root, 'scripts/production/prepare.py'),
    path.join(root, 'scripts/upstream-vector-validation/tool.mjs'), path.join(root, 'scripts/radical-transfer-validation/run.mjs'),
  ].map(p => fs.readFileSync(p)).join('\n'));

  const fontHashes = Object.fromEntries(fs.readdirSync(path.join(root, 'vendor/wenjin/ttf')).filter(p => p.endsWith('.ttf'))
    .map(p => [p, hash(fs.readFileSync(path.join(root, 'vendor/wenjin/ttf', p)))]));
  const files = (char, folder) => path.join(dir, folder, char.codePointAt(0).toString(16) + '.json');
  const traceFile = char => path.join(dir, 'manual', `${char}.json`);
  const revisionFor = (c, font = c.font_sha256) => hash(JSON.stringify({catalogHash, algorithmHash, template: template.source.template_sha256, font, reference: c.reference, bridges: c.bridges, order: c.order, reversed: c.reversed, glyph: c.glyph, error: c.error}));

  return {root, dir, python, run, hash, read, write, catalog, catalogHash, biTargets, biTargetSet,
    template, algorithmHash, fontHashes, files, traceFile, revisionFor,
    generate, canApprove, extract, endpointsFor, validateBridges, mergePieces, validateManual};
}
