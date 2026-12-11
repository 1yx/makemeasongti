// 笔名走势索引的生成（app/lib/stroke-trends-index.mjs，OpenSpec stroke-name-trends design D4、D5、D9）：对 data/reviewed 的字逐笔按当前中线规则现场算新中线、
// 取走势签名，写成带规则指纹的索引；索引按笔名记每个签名的「字 + 笔号」，目录里的 33 个笔名全有一栏。按笔缓存（键＝规则指纹、轮廓路径、笔名、原中线长度），
// 同一批字跑两遍索引逐字节相同、第二遍全部命中缓存；--force 清空缓存重算。记录从仓库 data/ 读，索引与缓存写到临时目录，仓库数据不动。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {INDEX_SCHEMA, BUILD_COMMAND, buildStrokeTrendsIndex, catalogStrokeNames, strokeCacheKey, trendRulesHash} from '../lib/stroke-trends-index.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const chars = Array.from('两习月木分各来未大元口国主编纵');
const at = '2026-12-11T00:00:00.000Z';
const build = (outDir, extra = {}) => buildStrokeTrendsIndex({root, outDir, chars, at, ...extra});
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
  assert.ok(index.names['横折钩'].sigs['0 > -90 > 钩'].some(([c, s]) => c === '两' && s === 3));
  assert.ok(index.names['横折钩'].sigs['0 > -90 > 钩'].every(([, s]) => Number.isInteger(s)), '每一笔记成 [字, 笔号]');
  // 每个笔名下：进了类的笔 + 算不出的笔 = total
  for (const [name, v] of Object.entries(index.names)) {
    const inClasses = Object.values(v.sigs).reduce((n, list) => n + list.length, 0);
    assert.equal(inClasses + v.failed.length, v.total, name);
  }
  assert.equal(a.failed, Object.values(index.names).reduce((n, v) => n + v.failed.length, 0));
  assert.equal(Object.keys(a.classes).length, 33);
  assert.equal(a.classChanges.length, 0, '第一次生成没有可比的旧索引');
  assert.equal(typeof BUILD_COMMAND, 'string');
  assert.ok(fs.readFileSync(path.join(dir, 'cache.jsonl'), 'utf8').split('\n').filter(Boolean).length >= a.strokes, '缓存逐笔落盘');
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
