// 笔名走势索引的生成（app/lib/stroke-trends-index.mjs，OpenSpec stroke-name-trends design D4、D5、D9）：对 data/reviewed 的字逐笔按当前中线规则现场算新中线、
// 取走势签名，写成带规则指纹的索引；索引按笔名记每个签名的「字 + 笔号」，目录里的 33 个笔名全有一栏。按笔缓存（键＝规则指纹、轮廓路径、笔名、原中线长度），
// 同一批字跑两遍索引逐字节相同、第二遍全部命中缓存；--force 清空缓存重算。记录从仓库 data/ 读，索引与缓存写到临时目录，仓库数据不动。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {productFile} from './helpers/products.mjs';
import {trendsDataDir} from './helpers/trends-fixture.mjs';
import {INDEX_SCHEMA, BUILD_COMMAND, buildStrokeTrendsIndex, catalogStrokeNames, strokeCacheKey, trendRulesHash, changedProductsSince, updateStrokeTrendsIndex} from '../lib/stroke-trends-index.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const chars = Array.from('两习月木分各来未大元口国主编纵');
const at = '2026-12-11T00:00:00.000Z';
// 产物与记录来自共用的测试数据目录（两 被撤回重建后 data/reviewed 里没有它）
const fixtureDir = trendsDataDir(root);
const build = (outDir, extra = {}) => buildStrokeTrendsIndex({root, dataDir: fixtureDir, outDir, chars, at, ...extra});
const tmp = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

test('索引：同一批字跑两遍逐字节相同，第二遍全部命中缓存；笔名 33 个全有一栏，标 partial', () => {
  const dir = tmp('songti-trends-index-');
  const a = build(dir), first = fs.readFileSync(path.join(dir, 'index.json'), 'utf8');
  const b = build(dir);
  assert.equal(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'), first);
  assert.equal(a.cache.miss, a.strokes, '第一遍每笔都新算');
  assert.equal(b.cache.hit, a.strokes, '第二遍每笔都命中');
  assert.equal(b.cache.miss, 0);
  assert.ok(a.strokes > 70 && a.chars === chars.length);
  const index = JSON.parse(first);
  assert.equal(index.schema, INDEX_SCHEMA);
  assert.equal(index.rules, trendRulesHash(root));
  assert.match(index.rules, /^[0-9a-f]{12}\.[0-9a-f]{8}$/);
  assert.equal(index.at, at);
  assert.equal(index.partial, true);
  assert.equal(Object.keys(index.names).length, 33);
  assert.equal(index.names['横折折折'].total, 0, '没有已验收笔的笔名也有一栏');
  assert.deepEqual(index.names['横折折折'].sigs, {});
  assert.ok(index.names['横折钩'].sigs['直 > 直 > 钩'].some(([c, s]) => c === '两' && s === 3));
  assert.ok(index.names['横折钩'].sigs['直 > 直 > 钩'].every(([, s]) => Number.isInteger(s)), '每一笔记成 [字, 笔号]');
  // 每个笔名下：进了类的笔 + 算不出的笔 = total
  for (const [name, v] of Object.entries(index.names)) {
    const inClasses = Object.values(v.sigs).reduce((n, list) => n + list.length, 0);
    assert.equal(inClasses + v.failed.length, v.total, name);
  }
  assert.equal(a.failed, Object.values(index.names).reduce((n, v) => n + v.failed.length, 0));
  assert.equal(Object.keys(a.classes).length, 33);
  assert.equal(a.classChanges.length, 0, '第一次生成没有可比的旧索引');
  assert.equal(typeof BUILD_COMMAND, 'string');
  const lines = fs.readFileSync(path.join(dir, 'cache.jsonl'), 'utf8').split('\n').filter(Boolean);
  assert.ok(lines.length >= a.strokes, '缓存逐笔落盘');
  // 缓存里存量测结果（第二版），不存签名：每行要么带中线的点与各腿的精简形，要么带算不出的原因
  const rows = lines.map(l => JSON.parse(l));
  assert.ok(rows.every(e => e.v === 2 && typeof e.k === 'string' && (e.m ? Array.isArray(e.m.line) && e.m.line.length >= 2 && Array.isArray(e.m.legs) : typeof e.r === 'string')));
  const withLine = rows.find(e => e.m);
  assert.ok(withLine.m.legs.every(l => typeof l[0] === 'boolean' && typeof l[1] === 'boolean' && typeof l[2] === 'number' && (l[3] === null || (Array.isArray(l[3]) && l[3].length === 2))));
  assert.ok(!('s' in withLine), '不再存签名字符串');
  assert.ok(lines.every(l => !/"s":/.test(l)));
});

test('签名规则变了不用重量中线：缓存存的是量测结果，换个签名函数只是把每一笔重新归类', () => {
  const dir = tmp('songti-trends-index-sig-');
  const live = build(dir);
  assert.equal(live.cache.miss, live.strokes);
  const indexFile = path.join(dir, 'index.json'), first = fs.readFileSync(indexFile, 'utf8');
  const swapped = build(dir, {signature: () => ({sig: 'X'})});
  assert.equal(swapped.cache.hit, live.strokes, '全部命中，一笔都没重量');
  assert.equal(swapped.cache.miss, 0);
  const index = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
  for (const [name, v] of Object.entries(index.names)) {
    assert.deepEqual(Object.keys(v.sigs), v.sigs.X ? ['X'] : [], name);
  }
  assert.equal(index.names['横折钩'].sigs.X.length, 5);
  // 换回真正的签名函数、全部走缓存：结果与第一次（现场算的）逐字节相同，量测结果来回转不丢信息
  const cached = build(dir);
  assert.equal(cached.cache.hit, live.strokes);
  assert.equal(fs.readFileSync(indexFile, 'utf8'), first);
});

test('--force 清空缓存重算；规则指纹变了的索引报类数变化', () => {
  const dir = tmp('songti-trends-index-force-');
  const first = build(dir, {chars: Array.from('口国')});
  const again = build(dir, {chars: Array.from('口国'), force: true});
  assert.equal(again.cache.miss, first.strokes);
  assert.equal(again.cache.hit, 0);
  // 手改旧索引的类数，报告里记下变化
  const file = path.join(dir, 'index.json'), index = JSON.parse(fs.readFileSync(file, 'utf8'));
  index.names['横'].sigs['手改'] = [['口', 1]];
  fs.writeFileSync(file, JSON.stringify(index));
  const third = build(dir, {chars: Array.from('口国')});
  assert.ok(third.classChanges.includes('横 2 → 1'), third.classChanges.join(';'));
});

test('缓存键随规则指纹、轮廓路径、笔名、原中线长度变；笔名表按码点排序', () => {
  const old = [[0, 0], [100, 0]];
  const k = strokeCacheKey('r1', 'M0 0 L1 1', '横', old);
  assert.equal(k, strokeCacheKey('r1', 'M0 0 L1 1', '横', [[0, 0], [100.3, 0.2]]), '原中线长度取整');
  for (const [rules, p, name, o] of [['r2', 'M0 0 L1 1', '横', old], ['r1', 'M0 0 L1 2', '横', old], ['r1', 'M0 0 L1 1', '竖', old], ['r1', 'M0 0 L1 1', '横', [[0, 0], [101.6, 0]]]])
    assert.notEqual(k, strokeCacheKey(rules, p, name, o));
  const names = catalogStrokeNames({a: {sequence: [['竖'], ['横']]}, b: {sequence: [['点']]}});
  assert.deepEqual(names, ['竖', '点', '横'].sort((x, y) => x.codePointAt(0) - y.codePointAt(0)));
  assert.equal(catalogStrokeNames({}).length, 0);
});

test('构建脚本分片并行（--jobs）：字表切成连续的几片、各起一个子进程，并起来的索引与缓存同单片逐字逐字节相同（只有生成时间不同）；第二遍全部命中', () => {
  // 取已验收、不超过 6 笔的前 60 个字（约 300 笔）；每片至少 50 字，所以是 2 片。约 20 秒。
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json'), 'utf8')).characters;
  const reviewed = new Set(fs.readdirSync(path.join(root, 'data/reviewed')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)));
  const many = Object.keys(catalog).filter(c => reviewed.has(c) && catalog[c].count <= 6).sort((x, y) => x.codePointAt(0) - y.codePointAt(0) || 0).slice(0, 60);
  const a = tmp('trends-single-'), b = tmp('trends-parallel-');
  try {
    const single = buildStrokeTrendsIndex({root, outDir: a, chars: many, at});
    const list = path.join(b, 'chars.txt'), out = path.join(b, 'out'), reportFile = path.join(b, 'report.json');
    fs.writeFileSync(list, many.join(''));
    const script = path.join(root, 'scripts/production/build-stroke-trends.mjs');
    const run = () => spawnSync(process.execPath, [script, '--chars', '@' + list, '--out', out, '--jobs', '4', '--json', reportFile, '--quiet'], {cwd: root, encoding: 'utf8'});
    const first = run();
    assert.equal(first.status, 0, first.stderr);
    const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
    assert.equal(report.jobs, 2, '60 字、每片至少 50 字 → 2 片');
    assert.deepEqual([report.chars, report.strokes, report.failed, report.classes], [single.chars, single.strokes, single.failed, single.classes]);
    const ia = JSON.parse(fs.readFileSync(path.join(a, 'index.json'), 'utf8')), ib = JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8'));
    assert.notEqual(ia.at, ib.at);
    delete ia.at; delete ib.at;
    assert.deepEqual(ib, ia, '索引去掉生成时间后相同：签名的先后、算不出的笔的先后都一样');
    assert.equal(fs.readFileSync(path.join(a, 'cache.jsonl'), 'utf8'), fs.readFileSync(path.join(out, 'cache.jsonl'), 'utf8'), '缓存逐字节相同（一笔只写一次）');
    // 第二遍：各片从主缓存拷贝，全部命中，索引不变
    const second = run();
    assert.equal(second.status, 0, second.stderr);
    const again = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
    assert.deepEqual([again.cache.miss, again.cache.hit], [0, single.strokes]);
    const ic = JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8'));
    delete ic.at;
    assert.deepEqual(ic, ia);
    assert.equal(fs.readFileSync(path.join(out, 'cache.jsonl'), 'utf8'), fs.readFileSync(path.join(a, 'cache.jsonl'), 'utf8'), '命中的不重写');
  } finally { for (const d of [a, b]) fs.rmSync(d, {recursive: true, force: true}); }
});

test('产物比索引新时增量更新：改动的字按现在的产物重新归类，其余不动；全更新一遍与全量重建逐字节相同；产物没了的字只去掉旧记录', () => {
  const dir = tmp('trends-incr-');
  try {
    // 数据目录里放这 15 个字的产物，索引按它建（时间固定在 2026-12-11）
    const dataDir = path.join(dir, 'data'); fs.mkdirSync(path.join(dataDir, 'reviewed'), {recursive: true});
    for (const c of chars) { const to = path.join(dataDir, 'reviewed', c + '.json'); fs.copyFileSync(productFile(root, c), to); fs.utimesSync(to, new Date(at), new Date(at)); }
    const outDir = path.join(dataDir, 'stroke-trends');
    buildStrokeTrendsIndex({root, dataDir, outDir, chars, at});
    assert.deepEqual(changedProductsSince(dataDir, Date.parse(at) + 1000), [], '产物都没比索引新');
    // 把 两 的产物改成比索引新（内容不变），月 的产物改了内容：第 2 笔的原中线换成一条短得多的线 → 过不了长度门禁 → 算不出
    const later = Date.parse(at) + 60_000;
    fs.utimesSync(path.join(dataDir, 'reviewed', '两.json'), new Date(later), new Date(later));
    const yue = JSON.parse(fs.readFileSync(path.join(dataDir, 'reviewed', '月.json'), 'utf8'));
    yue.medians[1] = [[100, 100], [110, 100]];
    fs.writeFileSync(path.join(dataDir, 'reviewed', '月.json'), JSON.stringify(yue));
    fs.utimesSync(path.join(dataDir, 'reviewed', '月.json'), new Date(later), new Date(later));
    assert.deepEqual(changedProductsSince(dataDir, Date.parse(at) + 1000), ['两', '月'].sort((a, b) => a.codePointAt(0) - b.codePointAt(0)));
    const r = updateStrokeTrendsIndex({root, dataDir, outDir, chars: ['两', '月'], at: '2026-12-12T00:00:00.000Z'});
    assert.deepEqual([r.updated, r.at], [2, '2026-12-12T00:00:00.000Z']);
    const updated = JSON.parse(fs.readFileSync(path.join(outDir, 'index.json'), 'utf8'));
    assert.equal(updated.at, '2026-12-12T00:00:00.000Z');
    const yue2 = Object.entries(updated.names['横折钩'].sigs).filter(([, l]) => l.some(([c, k]) => c === '月' && k === 2));
    assert.equal(yue2.length, 0, '月2 新的原中线过不了门禁，不再在类里');
    assert.ok(updated.names['横折钩'].failed.some(([c, k]) => c === '月' && k === 2), '进算不出清单');
    // 全更新一遍（把 15 个字都标成比索引新）与全量重建逐字节相同
    const full = tmp('trends-incr-full-');
    try {
      buildStrokeTrendsIndex({root, dataDir, outDir: path.join(full, 'stroke-trends'), chars, at: '2026-12-12T01:00:00.000Z'});
      updateStrokeTrendsIndex({root, dataDir, outDir, chars, at: '2026-12-12T01:00:00.000Z'});
      assert.equal(fs.readFileSync(path.join(outDir, 'index.json'), 'utf8'), fs.readFileSync(path.join(full, 'stroke-trends', 'index.json'), 'utf8'));
    } finally { fs.rmSync(full, {recursive: true, force: true}); }
    // 产物没了的字：只去掉旧记录
    fs.rmSync(path.join(dataDir, 'reviewed', '木.json'));
    updateStrokeTrendsIndex({root, dataDir, outDir, chars: ['木'], at: '2026-12-12T02:00:00.000Z'});
    const gone = JSON.parse(fs.readFileSync(path.join(outDir, 'index.json'), 'utf8'));
    assert.equal(JSON.stringify(gone.names).includes('"木"'), false);
    assert.equal(gone.strokes, updated.strokes - 4, '木 有 4 笔');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('画板上保存了手画中线的笔按保存的中线归类：增量更新把它换到新类、形状是手画的线；画板记录比索引新也触发更新（字有产物时）；全量与增量逐字节相同', () => {
  const dir = tmp('trends-saved-');
  try {
    const dataDir = path.join(dir, 'data'); fs.mkdirSync(path.join(dataDir, 'reviewed'), {recursive: true});
    for (const c of chars) { const to = path.join(dataDir, 'reviewed', c + '.json'); fs.copyFileSync(productFile(root, c), to); fs.utimesSync(to, new Date(at), new Date(at)); }
    const outDir = path.join(dataDir, 'stroke-trends');
    buildStrokeTrendsIndex({root, dataDir, outDir, chars, at});
    const classOf = (index, name, char, stroke) => Object.entries(index.names[name].sigs).filter(([, l]) => l.some(([c, k]) => c === char && k === stroke)).map(([k]) => k);
    const before = JSON.parse(fs.readFileSync(path.join(outDir, 'index.json'), 'utf8'));
    assert.deepEqual(classOf(before, '横折钩', '两', 3), ['直 > 直 > 钩'], '按轮廓量的自动中线：三腿带钩');
    // 画板上给 两 的第 3 笔保存一条只有横的手画中线：按它归类应是单腿直；文件比索引新
    const line = [[150, 560], [400, 560], [650, 560]];
    fs.mkdirSync(path.join(dataDir, 'hand-medians'));
    const hand = path.join(dataDir, 'hand-medians', '两.json');
    fs.writeFileSync(hand, JSON.stringify({schema: 'hand-median-v1', char: '两', strokes: [{stroke: 3, feature: '横折钩', points: line, saved_at: '2026-12-12T00:00:00.000Z'}, {stroke: 1, feature: '横', points: [[1, 2]]}]}));
    fs.utimesSync(hand, new Date(Date.parse(at) + 60_000), new Date(Date.parse(at) + 60_000));
    assert.deepEqual(changedProductsSince(dataDir, Date.parse(at) + 1000), ['两'], '画板记录比索引新的字也算（产物没动）');
    // 没有产物的字只有画板记录：不算（增量更新对它只是去掉旧记录，不该被画板记录触发）
    fs.writeFileSync(path.join(dataDir, 'hand-medians', '亸.json'), JSON.stringify({schema: 'hand-median-v1', char: '亸', strokes: [{stroke: 6, feature: '横撇', points: line}]}));
    assert.deepEqual(changedProductsSince(dataDir, Date.parse(at) + 1000), ['两']);
    const r = updateStrokeTrendsIndex({root, dataDir, outDir, chars: changedProductsSince(dataDir, Date.parse(at) + 1000), at: '2026-12-12T00:30:00.000Z'});
    assert.equal(r.updated, 1);
    const after = JSON.parse(fs.readFileSync(path.join(outDir, 'index.json'), 'utf8'));
    assert.deepEqual(classOf(after, '横折钩', '两', 3), ['直'], '按手画的中线重新归类');
    const entry = after.names['横折钩'].sigs['直'].find(([c, k]) => c === '两' && k === 3);
    const shape = Buffer.from(entry[3], 'base64');
    const first = [shape.readInt16LE(0), shape.readInt16LE(2)], last = [shape.readInt16LE(96), shape.readInt16LE(98)];
    assert.deepEqual([first, last], [[0, 0], [10000, 0]], '形状是手画的那条线（起点对齐、按笔长归一）');
    // 其余的笔不动：两 的第 1 笔手画线只有一个点，不算保存的线
    assert.deepEqual(classOf(after, '横', '两', 1), classOf(before, '横', '两', 1));
    assert.equal(JSON.stringify(after.names).includes('"亸"'), false);
    // 全量重建与增量更新逐字节相同
    const full = tmp('trends-saved-full-');
    try {
      buildStrokeTrendsIndex({root, dataDir, outDir: path.join(full, 'stroke-trends'), chars, at: '2026-12-12T00:30:00.000Z'});
      assert.equal(fs.readFileSync(path.join(outDir, 'index.json'), 'utf8'), fs.readFileSync(path.join(full, 'stroke-trends', 'index.json'), 'utf8'));
    } finally { fs.rmSync(full, {recursive: true, force: true}); }
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});
