// 以修桥区同一套逻辑（bridgeInput／bridgeState／bridgeWrite）改草稿：加桥、删桥、改笔序或方向，并先在内存里核对区域数与逐笔结果。
//   node scripts/candidate-inspection/draft.mjs 字 [--show [x0,x1,y0,y1]] [--add "x1,y1-x2,y2;…"] [--remove "x1,y1-x2,y2;…"] [--order 3,1,2,…] [--reversed 1,0,1,…] [--median 笔号:x1,y1;x2,y2;…] [--apply]
// 不带 --apply 只预览（打印新区域数、各笔有向中线与读字结论）；--apply 写入 data/bridges/wenjin-<hex>.json（等同在页面上保存），随后页面打开时按草稿重建候选。
// 坐标必须落在端点列表上（角端点或已构造端点），--show 列出某范围内的端点。
// --median 整笔覆盖某笔的中线（按笔序方向给点，须全部在该笔轮廓内），写入草稿的 median_overrides。
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {root, ctx, candidates, parseArgs, API} from './lib.mjs';
import {createBridgeStore} from '../../app/server/bridge-store.mjs';
import {mediansFor} from '../../app/lib/bridge-core.mjs';
import {extract, endpointsFor, validateBridges} from '../../app/lib/bridge-core.mjs';
import {generate} from '../../app/lib/production-core.mjs';
import {mergePieces} from '../../app/lib/bridge-core.mjs';

const argv0 = process.argv.slice(2), argv = [...argv0], showIndex = argv0.indexOf('--show');
if (showIndex >= 0 && argv0[showIndex + 1] && !argv0[showIndex + 1].startsWith('--')) { argv[showIndex] = '--show=' + argv0[showIndex + 1]; argv.splice(showIndex + 1, 1); }
// --median 可重复给出，先全部收起来再解析其余参数。
const medianSpecs = [];
for (let i = argv.length - 1; i >= 0; i--) if (argv[i] === '--median') { medianSpecs.unshift(argv[i + 1]); argv.splice(i, 2); }
const {chars, options} = parseArgs(argv, {flagOptions: ['--show', '--apply'], valueOptions: ['--add', '--remove', '--order', '--reversed', '--show', '--median']});
if (chars.length !== 1) throw Error('用法：node scripts/candidate-inspection/draft.mjs 字 [--show [范围]] [--add …] [--remove …] [--order …] [--reversed …] [--apply]');
const char = chars[0];
const store = createBridgeStore(ctx, {generate, extract, endpointsFor, validateBridges, mergePieces});
const input = store.bridgeInput(char);
if (!input) throw Error('没有字形输入');
// 有草稿时以草稿文件为准（bridgeRead 在候选不过期时会返回候选，其笔序／方向数组与草稿的来源不同）。
const draftFile = path.join(root, 'data/bridges', `wenjin-${char.codePointAt(0).toString(16)}.json`);
// 无草稿时以落盘候选为基准（它的桥集、笔序、方向），而不是 bridgeRead 的回退（候选过期时回退到原生桥）。
const candidateFile = path.join(root, 'data/auto', `${char.codePointAt(0).toString(16)}.json`);
const saved = fs.existsSync(draftFile) ? JSON.parse(fs.readFileSync(draftFile, 'utf8')) : fs.existsSync(candidateFile) ? {...JSON.parse(fs.readFileSync(candidateFile, 'utf8')), hash: input.hash} : store.bridgeRead(input);
const key = b => b.map(p => p.map(v => typeof v === 'number' ? +v.toFixed(3) : v).join(',')).sort().join('|');

if (options.show !== undefined) {
  const box = options.show && options.show !== true ? options.show.split(',').map(Number) : null;
  const endpoints = store.endpoints.get(input.id).endpoints;
  const shown = endpoints.filter(e => !box || e.point[0] >= box[0] && e.point[0] <= box[1] && e.point[1] >= box[2] && e.point[1] <= box[3]);
  console.log(`端点 ${shown.length}（角端点标 C）：`);
  for (const e of shown) console.log(`  ${e.corner ? 'C' : ' '} ${e.point.map(v => +v.toFixed(1)).join(',')}  base36=${endpoints.filter(x => x.corner).indexOf(e).toString(36).toUpperCase()}`);
  const bridges = saved?.bridges ?? store.endpoints.get(input.id).bridges;
  console.log(`当前桥 ${bridges.length}：` + bridges.map(b => b.map(p => p.map(v => +v.toFixed(0)).join(',')).join('-')).join('  '));
  console.log(`当前状态：${saved?.order ? `笔序 ${JSON.stringify(saved.order)} 方向 ${JSON.stringify(saved.reversed.map?.(Number) ?? saved.reversed)}` : '笔序用默认'}；来源 ${saved?.method ? '候选 ' + saved.method : '草稿 ' + (saved?.updated_at ?? '无')}`);
}
// 桥写成 x1,y1-x2,y2，分隔用前面是数字、后面是数字的 '-'（坐标本身可为负）。
const parse = spec => (spec || '').split(';').filter(Boolean).map(s => s.split(/(?<=\d)-(?=\d)/).map(p => p.split(',').map(Number)));
const snapTo = p => {
  const near = store.endpoints.get(input.id).endpoints.map(e => ({e, d: Math.hypot(e.point[0] - p[0], e.point[1] - p[1])})).sort((a, b) => a.d - b.d)[0];
  if (near && near.d < 0.6) return near.e.point;
  throw Error(`端点不存在：${p.join(',')}（用 --show 查）`);
};
const add = parse(options.add).map(b => b.map(snapTo));
const remove = new Set(parse(options.remove).map(b => b.map(snapTo)).map(key));
let bridges = (saved?.bridges ?? store.endpoints.get(input.id).bridges).filter(b => !remove.has(key(b)));
bridges = [...bridges, ...add].filter((b, i, all) => all.findIndex(x => key(x) === key(b)) === i);
const overrides = Object.fromEntries(medianSpecs.map(spec => { const m = spec.match(/^(\d+):(.+)$/); if (!m) throw Error('--median 格式：笔号:x1,y1;x2,y2;…'); return [Number(m[1]) - 1, m[2].split(';').map(p => p.split(',').map(Number))]; }));
const changed = add.length || remove.size || options.order !== undefined || options.reversed !== undefined || Object.keys(overrides).length;
if (!changed) process.exit(0);
bridges = bridges.filter((b, i) => bridges.findIndex(x => key(x) === key(b)) === i);
const stateInput = {...input, ...(saved?.recover_junctions ? {recover_junctions: true} : {})};
const stateOptions = (keepOrder) => ({...saved, bridges, order: options.order ? options.order.split(',').map(Number) : keepOrder ? saved?.order : undefined, reversed: options.reversed ? options.reversed.split(',').map(Number).map(Boolean) : keepOrder ? saved?.reversed : undefined, auto_recovery: false});
// 区域数变化时原笔序／方向不再适用，改为自动对应（除非用户显式给了 --order／--reversed）。
let state;
try { state = store.bridgeState(stateInput, stateOptions(true)); }
catch (error) {
    if (!error.message.includes('笔顺') || options.order || options.reversed) throw error;
  const trial = extract({...stateInput, preserve_bridges: bridges}, bridges);
  if (trial.raw.length !== candidates.entry(char).count) {
    console.log(`新切分：桥 ${bridges.length}，区域 ${trial.raw.length}／${candidates.entry(char).count} 笔 ✗ 笔数不符；log ${trial.log.map(l => l.cls).join(',') || '无'}`);
    trial.raw.forEach((path, i) => { const m = trial.medians[i]; console.log(`  区${i}  ${m ? m[0].map(Math.round) + '→' + m.at(-1).map(Math.round) : '无中线'}`); });
    process.exit(0);
  }
  state = store.bridgeState(stateInput, stateOptions(false));
}
const entry = candidates.entry(char);
console.log(`\n新切分：桥 ${bridges.length}，区域 ${state.raw.length}／${entry.count} 笔${state.raw.length === entry.count ? '' : ' ✗ 笔数不符'}；log ${state.log.map(l => l.cls + (l.message || l.reason ? ":" + (l.message || l.reason) : "")).join("，") || "无"}`);
state.raw.forEach((p, i) => {
  const slot = state.order.indexOf(i), m = state.medians[i];
  const name = slot >= 0 && slot < entry.count ? entry.sequence[slot][0] : '?';
  const directed = m && state.reversed[i] ? [...m].reverse() : m;
  console.log(`  区${i} → 笔${slot + 1}${name}  ${directed ? directed[0].map(Math.round) + '→' + directed.at(-1).map(Math.round) : '无中线'}`);
});
const file = path.join(root, 'data/bridges', `wenjin-${char.codePointAt(0).toString(16)}.json`);
if (state.raw.length === entry.count && options.apply) {
  store.bridgeWrite(input, state);
  // bridgeWrite 已把旧草稿的中线覆盖按新笔序带过来，这里只叠加本次给的。
  if (Object.keys(overrides).length) {
    const written = JSON.parse(fs.readFileSync(draftFile, 'utf8'));
    fs.writeFileSync(draftFile, JSON.stringify({...written, median_overrides: {...(written.median_overrides ?? {}), ...overrides}}, null, 2));
  }
  console.log(`已写入草稿 ${file}`);
} else if (options.apply) console.log('笔数不符，未写入');
else console.log('预览完毕（加 --apply 写入草稿）');
