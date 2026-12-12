// 笔名走势（OpenSpec stroke-name-trends，design D6、D7、D10）：读离线生成的走势索引 <数据目录>/stroke-trends/index.json，按合并组展开、按签名聚成类，
// 给页面一份可读的表；合并与拆开写 <数据目录>/stroke-trends/merges.json（人的决定，入库）。页面只读索引：索引缺失、或规则指纹与当前不一致时
// 返回 stale 与生成命令，不返回类。手画标准的标记按「字 + 笔号」查 <数据目录>/hand-medians/<字>.json，不重量手画的中线。
// 看过的记录（同一份文件的 looked）与保存分开标；它带的走势签名与这一笔现在的签名不同就不算（走势变了，需重看）；
// 每个笔名给「下一个没看过的样例」；抽审的样例只取人工确认过的字的笔，字没有人工确认的标出来、不算（OpenSpec folded-stroke-median-sampling；算法在 app/lib/stroke-trends-coverage.mjs，取样清单脚本共用）。
import fs from 'node:fs';
import path from 'node:path';
import {INDEX_SCHEMA, BUILD_COMMAND, trendRulesHash, readJson, writeJsonAtomic, byCodePoint, changedProductsSince, updateStrokeTrendsIndex} from '../lib/stroke-trends-index.mjs';
import {spawn} from 'node:child_process';
import {readHandRecords, readPassingChars, withCoverage} from '../lib/stroke-trends-coverage.mjs';

export const MERGES_SCHEMA = 'stroke-trend-merges-v1';
export const EXAMPLES = 10;

// maxSync：产物比索引新的字不超过这个数时在请求里顺手增量更新（几个字一秒以内）；超过就返回 stale、起一个后台全量重建
// （并行脚本），重建期间页面提示稍后刷新。spawn 可注入（测试里不真起进程）
export function createStrokeTrends({dataDir, root, exampleCount = EXAMPLES, maxSync = 200, spawn: spawnFn = (cmd, args, options) => spawn(cmd, args, options)}) {
  let rebuilding = null;
  const dir = path.join(dataDir, 'stroke-trends');
  const indexFile = path.join(dir, 'index.json'), mergesFile = path.join(dir, 'merges.json');
  const rules = trendRulesHash(root);
  const key = (char, stroke) => `${char}#${stroke}`;
  const links = (char, stroke) => ({review: `#/review?char=${encodeURIComponent(char)}&stroke=${stroke}`, lab: `#/median-lab?char=${encodeURIComponent(char)}&stroke=${stroke}`});
  // 先按字（码点）、再按笔号排：样例顺序由此确定
  const order = (a, b) => byCodePoint(a.char, b.char) || a.stroke - b.stroke;

  function status() {
    const index = readJson(indexFile);
    if (!index) return {stale: true, reason: '还没有走势索引', command: BUILD_COMMAND};
    if (index.schema !== INDEX_SCHEMA) return {stale: true, reason: `索引格式是 ${index.schema}，当前要 ${INDEX_SCHEMA}`, command: BUILD_COMMAND};
    if (index.rules !== rules) return {stale: true, reason: `索引按旧规则 ${index.rules} 生成，当前规则 ${rules}`, command: BUILD_COMMAND};
    // 产物比索引新（修桥、按需刷新、画板写回都会改产物）：规则没变走势也会变，索引要跟上
    const changed = changedProductsSince(dataDir, Date.parse(index.at));
    if (!changed.length) return {stale: false, index};
    if (changed.length > maxSync) {
      if (!rebuilding || Date.now() - rebuilding > 10 * 60 * 1000) {
        rebuilding = Date.now();
        try { spawnFn(process.execPath, [path.join(root, 'scripts/production/build-stroke-trends.mjs'), '--quiet'], {cwd: root, detached: true, stdio: 'ignore'}).unref(); } catch { /* 起不来就让页面照常提示命令 */ }
      }
      return {stale: true, reason: `产物改了 ${changed.length} 个字，走势索引正在后台重建，稍后刷新`, command: BUILD_COMMAND};
    }
    updateStrokeTrendsIndex({root, dataDir, outDir: dir, chars: changed});
    return {stale: false, index: readJson(indexFile)};
  }

  function readMerges() {
    const m = readJson(mergesFile);
    return m?.schema === MERGES_SCHEMA && Array.isArray(m.groups) ? m : {schema: MERGES_SCHEMA, groups: []};
  }

  // 手画标准与看过记录：data/hand-medians/<字>.json → {schema, char, strokes: [{stroke, …}], looked: [{stroke, sig, …}]}
  const handRecords = () => readHandRecords(dataDir);
  const passingChars = () => readPassingChars(dataDir);

  // 一个笔名下的全部类：合并组各成一类（成员 + 签名与合并时相同的新笔），其余的笔按签名自动聚；类里带样例、手画标准标记、看过标记与「下一个没看过的样例」
  function expand(name, data, groups, hands) {
    const entries = Object.entries(data.sigs ?? {}).flatMap(([sig, list]) => list.map(([char, stroke]) => ({char, stroke, sig}))).sort(order);
    const used = new Set(), classes = [];
    for (const g of groups) {
      const members = new Set(g.members ?? []), sigs = new Set(g.signatures ?? []);
      const own = entries.filter(e => members.has(key(e.char, e.stroke)) || sigs.has(e.sig));
      for (const e of own) used.add(key(e.char, e.stroke));
      classes.push({key: `g:${g.id}`, sig: g.signatures.join(' ｜ '), merged: true, groupId: g.id, entries: own});
    }
    for (const sig of Object.keys(data.sigs ?? {})) {
      const own = entries.filter(e => e.sig === sig && !used.has(key(e.char, e.stroke)));
      if (own.length) classes.push({key: sig, sig, merged: false, entries: own});
    }
    const total = data.total ?? entries.length;
    return classes.sort((a, b) => b.entries.length - a.entries.length || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map(c => {
      // 样例：按字的码点顺序取前几个不同的字（同一个字可以在不同的类里当样例）
      const seen = new Set(), examples = [];
      for (const e of c.entries) {
        if (examples.length >= exampleCount) break;
        if (seen.has(e.char)) continue;
        seen.add(e.char);
        examples.push({char: e.char, stroke: e.stroke, ...links(e.char, e.stroke)});
      }
      return {key: c.key, sig: c.sig, merged: c.merged, groupId: c.groupId ?? null, count: c.entries.length, share: total ? c.entries.length / total : 0, examples, entries: c.entries,
        marked: c.entries.filter(e => hands.saved.has(key(e.char, e.stroke))).map(e => `${e.char}${e.stroke}`)};
    });
  }
  // 给类补上看过的标记、覆盖数与「下一个没看过的样例」（没有记录的最少见类里码点最小的样例）。
  // 页面与取样清单只列人工确认过的字的笔：类里能抽的笔才算笔数、当样例；一条都没有、又没有保存或看过记录的类整个不列（等字确认），只在笔名头上计数
  function coverageOf(name, classes, exampleCount) {
    const cov = withCoverage(classes, handRecords(), {passing: passingChars()});
    const sampleable = cov.classes.reduce((s, c) => s + c.entries.filter(e => e.open).length, 0);
    const all = cov.classes.map(c => {
      const open = c.entries.filter(e => e.open), seen = new Set(), examples = [];
      for (const e of open.slice().sort(order)) {
        if (examples.length >= exampleCount) break;
        if (seen.has(e.char)) continue;
        seen.add(e.char);
        examples.push({char: e.char, stroke: e.stroke, ...links(e.char, e.stroke)});
      }
      const hasRecord = c.saved.length > 0 || c.looked.length > 0 || c.stale.length > 0;
      return {...c, count: open.length, share: sampleable ? open.length / sampleable : 0, examples, hidden: !open.length && !hasRecord};
    });
    const hidden = all.filter(c => c.hidden), shown = all.filter(c => !c.hidden);
    return {classes: shown, sampleable, hiddenClasses: hidden.length, hiddenStrokes: hidden.reduce((s, c) => s + c.entries.length, 0),
      lookedCount: cov.lookedCount, coveredCount: cov.coveredCount, allCovered: cov.allCovered, pendingCount: cov.pendingCount, blockedCount: cov.blockedCount,
      next: cov.next ? {...cov.next, ...links(cov.next.char, cov.next.stroke)} : null};
  }

  function get() {
    const s = status();
    if (s.stale) return s;
    const index = s.index, merges = readMerges(), hands = handRecords();
    // 类里的全部笔（entries）只在服务端合并时用，给页面的每类只带样例
    const names = Object.entries(index.names ?? {}).map(([name, data]) => {
      const cov = coverageOf(name, expand(name, data, merges.groups.filter(g => g.name === name), hands));
      return {name, total: data.total ?? 0, failed: (data.failed ?? []).map(([char, stroke, reason]) => ({char, stroke, reason})),
        sampleable: cov.sampleable, hiddenClasses: cov.hiddenClasses, hiddenStrokes: cov.hiddenStrokes,
        classCount: cov.classes.length + cov.hiddenClasses, shownClassCount: cov.classes.length, markedCount: cov.classes.filter(c => c.marked.length).length, lookedCount: cov.lookedCount, coveredCount: cov.coveredCount, allCovered: cov.allCovered, pendingCount: cov.pendingCount, blockedCount: cov.blockedCount, next: cov.next,
        classes: cov.classes.map(({entries, ...c}) => c)};
    }).sort((a, b) => b.total - a.total || byCodePoint(a.name, b.name));
    return {stale: false, rules, at: index.at, partial: !!index.partial, chars: index.chars ?? null, strokes: index.strokes ?? null,
      mergedGroups: merges.groups.length, names};
  }

  const classesOf = (name, index, merges, hands) => {
    const data = index.names?.[name];
    if (!data) throw Error(`没有「${name}」这个笔名`);
    return expand(name, data, merges.groups.filter(g => g.name === name), hands);
  };

  // 合并：同一个笔名下的若干个类（自动类按签名、合并组按 g:<id>）并成一组
  function merge({name, keys} = {}) {
    if (typeof name !== 'string' || !Array.isArray(keys)) throw Error('要给笔名和要合并的类');
    const wanted = [...new Set(keys.map(String))];
    if (wanted.length < 2) throw Error('至少选两个类');
    const s = status();
    if (s.stale) throw Error(`索引不可用：${s.reason}。先运行 ${s.command}`);
    const merges = readMerges(), hands = handRecords();
    const classes = classesOf(name, s.index, merges, hands);
    const picked = wanted.map(k => classes.find(c => c.key === k) ?? (() => { throw Error(`「${name}」下没有「${k}」这个类`); })());
    const members = [...new Set(picked.flatMap(c => c.entries.map(e => key(e.char, e.stroke))))].map(k => { const at = k.lastIndexOf('#'); return {char: k.slice(0, at), stroke: Number(k.slice(at + 1))}; })
      .sort(order).map(e => key(e.char, e.stroke));
    // 并进去的旧组随之去掉（组并组）；签名取各班签名的并集
    const signatures = [...new Set(picked.flatMap(c => merges.groups.find(g => `g:${g.id}` === c.key)?.signatures ?? [c.sig]))];
    const seq = merges.groups.filter(g => g.name === name).reduce((m, g) => Math.max(m, Number(g.id.slice(name.length + 1)) || 0), 0) + 1;
    merges.groups = merges.groups.filter(g => !wanted.includes(`g:${g.id}`));
    const group = {id: `${name}-${seq}`, name, members, signatures, merged_at: new Date().toISOString()};
    merges.groups.push(group);
    writeJsonAtomic(mergesFile, merges);
    return {ok: true, group, ...get()};
  }

  // 拆开：删掉这个合并组，它的笔回到各自的自动类
  function unmerge({id} = {}) {
    if (typeof id !== 'string') throw Error('要给合并组的 id');
    const merges = readMerges(), at = merges.groups.findIndex(g => g.id === id);
    if (at < 0) throw Error(`没有「${id}」这个合并组`);
    merges.groups.splice(at, 1);
    writeJsonAtomic(mergesFile, merges);
    return {ok: true, removed: id, ...get()};
  }

  return {get, merge, unmerge, status, rules};
}
