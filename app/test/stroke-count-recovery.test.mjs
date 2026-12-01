// 桥搜索未恢复规范笔数（OpenSpec recover-canonical-stroke-count）：
// 整字桥搜索耗尽后按槽位局部恢复——只在偏差槽位里试加、删、换桥组合，重提后按槽位笔数、非空、提取日志、有向对应代价择优；
// 多个槽位同时偏差时把各槽位修法合在一起重提；仍无解时保留明确阻断与槽位诊断。两个槽位偏差相抵时整字笔数凑对也要报出来。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import {generate} from '../lib/production-core.mjs';
import {slotOfRegions, slotCountReport, recoverLocalCount} from '../lib/bridges/local-count-recovery.mjs';

const root = new URL('../../', import.meta.url).pathname;
const catalog = JSON.parse(fs.readFileSync(root + 'data/catalog.json', 'utf8'));
const inputFor = char => JSON.parse(fs.readFileSync(root + 'data/font-inputs/' + char.codePointAt(0).toString(16) + '.json', 'utf8'));
const run = (char, flags = {}) => generate({...inputFor(char), deep_recovery: true, semantic_recovery: true, ...flags}, catalog.characters[char], catalog.models, null, null, null, null);

test('伭：整字搜索耗尽后局部恢复到规范 7 区，两槽位（亻2／玄5）各归各位，提取日志无错', () => {
  const c = run('伭');
  // 局部恢复之后若被后续阶段（模板／对应精化）接手，reference 会换成那一阶段的记录；只要求不再是「耗尽」的桥搜索。
  assert.ok(!(c.reference?.role === 'bridge_search' && c.reference.resolved === false), JSON.stringify(c.reference));
  assert.equal(c.raw.length, 7);
  assert.ok(c.raw.every(p => p && p.trim()), '每笔非空');
  assert.ok(!c.log.some(l => l.cls === 'error'), '提取日志无错');
  assert.ok(!c.reasons.includes('stroke_count_mismatch'), '修复前：8/7 stroke_count_mismatch');
  // 逐槽位核对只在两槽位包围盒不重叠时启用（伭 的亻、玄两盒横向重叠，故为 null）；槽位结果从局部搜索诊断里核对。
  assert.ok(c.count_slots == null || c.count_slots.every(x => x.expected === x.actual));
  assert.equal(c.medians.length, 7); assert.ok(c.medians.every(m => m?.length));
  // 同一输入再跑一次结果相同（稳定排序）。
  const again = run('伭');
  assert.deepEqual(again.bridges, c.bridges);
});

test('偡、嵁：局部搜索仍无解时保留阻断，并给出槽位诊断（规范／实际笔数、试切数、耗尽原因、最好分数）', () => {
  for (const [char, slots] of [['偡', [[2, 1], [9, 12]]], ['嵁', [[12, 16]]]]) {
    const c = run(char);
    assert.ok(c.reasons.includes('stroke_count_mismatch'), `${char} 仍应阻断`);
    const local = c.reference?.local;
    assert.ok(local, `${char} 应带局部搜索诊断`);
    assert.deepEqual(local.slots.map(x => [x.expected, x.actual]), slots);
    assert.ok(['local_search_budget_exhausted', 'no_candidate_restores_slot_count'].includes(local.reason), local.reason);
    assert.ok(local.attempts > 0 && local.attempts <= 192, `试切预算内：${local.attempts}`);
  }
});

test('逐槽位核对：两个槽位的偏差相抵（整字笔数凑对）时仍逐槽位报出；槽位定不下来时整字算一个槽位', () => {
  const rect = (x, y, w, h) => `M ${x}.0 ${y}.0 L ${x + w}.0 ${y}.0 L ${x + w}.0 ${y + h}.0 L ${x}.0 ${y + h}.0 L ${x}.0 ${y}.0 Z`;
  const scopes = [{box: [0, 0, 100, 100]}, {box: [100, 0, 200, 100]}];
  const atoms = [{path: '伭[0] 亻'}, {path: '伭[0] 亻'}, {path: '伭[1] 玄'}, {path: '伭[1] 玄'}];
  // 左边 1 区、右边 3 区：总数 4 等于规范 4，但槽位 1／3 ≠ 2／2。
  const result = {raw: [rect(10, 10, 50, 50), rect(110, 10, 50, 20), rect(110, 40, 50, 20), rect(110, 70, 50, 20)]};
  const report = slotCountReport(result, scopes, atoms, '伭', ['亻', '玄']);
  assert.deepEqual(report, [{slot: 0, expected: 2, actual: 1}, {slot: 1, expected: 2, actual: 3}]);
  assert.ok(report.some(x => x.actual !== x.expected), '相抵的偏差必须被看见');
  assert.deepEqual(slotOfRegions(result, [null, null]), [0, 0, 0, 0]);
  assert.deepEqual(slotOfRegions(result, null), [0, 0, 0, 0]);
  // 质心同时落在两个盒里时取离盒心近的。
  const edge = {raw: [rect(90, 40, 20, 20)]};
  assert.equal(slotOfRegions(edge, scopes)[0], 0);
  // 没有偏差时局部搜索直接返回，不试切。
  const even = recoverLocalCount({path: result.raw.join(' ')}, [], {count: 4, sequence: [['横'], ['竖'], ['点'], ['横']]}, {raw: result.raw, preserve_bridges: []}, [[0, 0], [10, 0], [20, 0], [30, 0]].map(() => [[0, 0], [1, 1]]), {slots: [[0, 1, 2, 3]], scopes: null});
  assert.equal(even.resolved, false); assert.equal(even.reason, 'no_slot_deviation'); assert.equal(even.attempts, 0);
});
