// 已登记逐笔先验：索引只从验收记录与产物哈希一致的已验收产物收割干净实例、可确定重建；装载时缺失或哈希不符即重建；每笔归属到部件节点。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {buildStrokePriorsIndex, componentTree, strokeNodes, loadStrokePriors, INDEX_FILE, META_FILE, DEFAULT_ROOT} from '../lib/stroke-prior.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const rect = (x0, y0, x1, y1) => `M ${x0} ${y0} L ${x1} ${y0} L ${x1} ${y1} L ${x0} ${y1} Z`;
const line = (x0, y0, x1, y1) => [[x0, y0], [x1, y1]];
const basic = strokes => ({type: 'basic_component', strokes});
const own = feature => ({feature, start: [0, 0], curveList: [{command: 'h', parameterList: [50]}]});

// 木＝横竖撇捺，林＝⿰木木（左边捺与右边撇相接），了＝横撇竖钩，子＝了＋横，女＝三笔，好＝⿰女子，孖＝⿰子子。
const models = {
  '木': {glyph: basic([own('横'), own('竖'), own('撇'), own('捺')])},
  '林': {glyph: {type: 'compound', operator: '⿰', operandList: ['木', '木']}},
  '了': {glyph: basic([own('横撇'), own('竖钩')])},
  '子': {glyph: {type: 'derived_component', source: '了', strokes: [{feature: 'reference', index: 0}, {feature: 'reference', index: 1}, own('横')]}},
  '女': {glyph: basic([own('撇点'), own('撇'), own('横')])},
  '好': {glyph: {type: 'compound', operator: '⿰', operandList: ['女', '子']}},
  '孖': {glyph: {type: 'compound', operator: '⿰', operandList: ['子', '子']}},
};
const wood = (dx, wide = false) => ({
  '横': rect(112 + dx, 430, 912 + dx, 470), '竖': rect(492 + dx, 100, 532 + dx, 830), '撇': rect(560 + dx, 100, 600 + dx, 420), '捺': rect(380 + dx, 100, 420 + dx, 420),
});
const son = dx => ({'横撇': rect(300 + dx, 760, 700 + dx, 800), '竖钩': rect(480 + dx, 100, 520 + dx, 400), '横': rect(200 + dx, 400, 800 + dx, 440)});
const glyphOf = (char, strokes) => ({char, strokes, medians: strokes.map(() => line(100, 100, 200, 100))});
const sequenceOf = {
  '木': [['横', '木', 0], ['竖', '木', 1], ['撇', '木', 2], ['捺', '木', 3]],
  '林': [['横', '木', 0], ['竖', '木', 1], ['撇', '木', 2], ['捺', '木', 3], ['横', '木', 0], ['竖', '木', 1], ['撇', '木', 2], ['捺', '木', 3]],
  '了': [['横撇', '了', 0], ['竖钩', '了', 1]],
  '子': [['横撇', '了', 0], ['竖钩', '了', 1], ['横', '子', 2]],
  '女': [['撇点', '女', 0], ['撇', '女', 1], ['横', '女', 2]],
  '好': [['撇点', '女', 0], ['撇', '女', 1], ['横', '女', 2], ['横撇', '了', 0], ['竖钩', '了', 1], ['横', '子', 2]],
  '孖': [['横撇', '了', 0], ['竖钩', '了', 1], ['横', '子', 2], ['横撇', '了', 0], ['竖钩', '了', 1], ['横', '子', 2]],
};

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-stroke-prior-')), dataDir = path.join(root, 'data');
  fs.mkdirSync(path.join(dataDir, 'reviewed'), {recursive: true});
  fs.mkdirSync(path.join(dataDir, 'reviews'), {recursive: true});
  fs.writeFileSync(path.join(dataDir, 'catalog.json'), JSON.stringify({schema: 2, characters: Object.fromEntries(Object.keys(sequenceOf).map(char => [char, {char, tier: 1, count: sequenceOf[char].length, sequence: sequenceOf[char]}])), models}));
  const accept = (char, glyph, hash = sha(JSON.stringify(glyph))) => {
    fs.writeFileSync(path.join(dataDir, 'reviewed', char + '.json'), JSON.stringify(glyph));
    fs.writeFileSync(path.join(dataDir, 'reviews', char.codePointAt(0).toString(16) + '.json'), JSON.stringify({char, decision: 'reviewed_pass', glyph_sha256: hash}));
  };
  accept('木', glyphOf('木', Object.values(wood(0))));
  // 林：左木的捺加宽到与右木的撇相接（x＝500），两边的木都不干净。
  const left = wood(-52), right = wood(448);
  left['捺'] = rect(360, 100, 500, 420);
  accept('林', glyphOf('林', [...Object.values(left), ...Object.values(right)]));
  accept('子', glyphOf('子', Object.values(son(0))));
  accept('好', glyphOf('好', [rect(100, 700, 140, 840), rect(200, 100, 240, 600), rect(100, 400, 450, 440), ...Object.values(son(450))]));
  // 验收记录与产物哈希不一致的字不收割。
  accept('女', glyphOf('女', [rect(100, 700, 140, 840), rect(200, 100, 240, 600), rect(100, 400, 450, 440)]), 'stale');
  return {root, dataDir};
}

test('索引只收割验收记录与产物一致、且与其他部件无接笔的实例，并能确定重建', () => {
  const {dataDir} = fixture();
  const first = buildStrokePriorsIndex({root: '/nonexistent', dataDir}), second = buildStrokePriorsIndex({root: '/nonexistent', dataDir});
  assert.equal(first.text, second.text);
  assert.equal(first.meta.index_sha256, second.meta.index_sha256);
  assert.equal(sha(first.text), first.meta.index_sha256);
  const components = first.index.components;
  assert.deepEqual(components['木'].map(instance => instance.char), ['木'], '林 里两个木相接，不提供木的实例');
  assert.equal(components['林'].length, 1, '整字作为部件（根节点）登记');
  assert.equal(components['了'], undefined, '子的竖钩与横相接，了 不干净');
  assert.deepEqual(components['子'].map(instance => instance.char).sort(), ['好', '子']);
  assert.deepEqual(components['女'].map(instance => instance.char), ['好'], '验收记录哈希不符的 女 不收割');
  assert.deepEqual(components['女'][0].strokes, [0, 1, 2]);
  assert.equal(first.meta.skippedReview, 1);
  assert.equal(components['孖'], undefined);
  assert.deepEqual(components['子'].find(instance => instance.char === '好').strokes, [3, 4, 5]);
});

test('装载：缺失即经脚本重建，文件被改动后判无效并重建，有更新的已验收产物时重建纳入', () => {
  const {dataDir} = fixture();
  const built = loadStrokePriors(dataDir, {root: DEFAULT_ROOT, rebuild: true});
  assert.ok(built, '缺失时触发构建');
  const file = path.join(dataDir, INDEX_FILE);
  assert.equal(built.sha256, JSON.parse(fs.readFileSync(path.join(dataDir, META_FILE), 'utf8')).index_sha256);
  assert.equal(built.index.components['木'].length, 1);
  fs.appendFileSync(file, ' ');
  assert.equal(loadStrokePriors(dataDir, {root: DEFAULT_ROOT}), null, '哈希不符时不重建的读取返回 null');
  const repaired = loadStrokePriors(dataDir, {root: DEFAULT_ROOT, rebuild: true});
  assert.equal(repaired.sha256, built.sha256, '重建恢复原索引');
  // 新验收一个字（女 单独成字，三笔互不相接）：产物比索引新，重建后女多一个实例。
  const glyph = glyphOf('女', [rect(100, 700, 140, 840), rect(200, 100, 240, 600), rect(100, 400, 450, 440)]);
  fs.writeFileSync(path.join(dataDir, 'reviewed', '女.json'), JSON.stringify(glyph));
  fs.writeFileSync(path.join(dataDir, 'reviews', '女'.codePointAt(0).toString(16) + '.json'), JSON.stringify({char: '女', decision: 'reviewed_pass', glyph_sha256: sha(JSON.stringify(glyph))}));
  const future = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(dataDir, 'reviewed', '女.json'), future, future);
  const refreshed = loadStrokePriors(dataDir, {root: DEFAULT_ROOT, rebuild: true});
  assert.notEqual(refreshed.sha256, built.sha256);
  assert.deepEqual(refreshed.index.components['女'].map(instance => instance.char).sort(), ['女', '好']);
  // 仓库根也可能是 worktree（.worktrees/<名字>/）：测试在 worktree 里跑时 DEFAULT_ROOT 同样落在 makemeasongti 下
  assert.match(DEFAULT_ROOT, /[/]makemeasongti[/](?:\.worktrees[/][^/]+[/])?$/);
});

test('每笔归属到部件节点：同名的两个部件各成节点，派生部件的自带笔与继承笔分开', () => {
  const catalog = {models};
  const locate = char => strokeNodes(sequenceOf[char], componentTree(char, catalog.models), catalog.models);
  const hao = locate('好'), lin = locate('林'), zi = locate('孖');
  assert.equal(hao.ok && lin.ok && zi.ok, true);
  assert.deepEqual(hao.strokeNode.map(node => node.name), ['女', '女', '女', '了', '了', '子']);
  assert.equal(hao.strokeNode[5].parent.name, '好');
  assert.deepEqual(lin.strokeNode.slice(0, 4).every(node => node === lin.nodes[1]), true);
  assert.deepEqual(lin.strokeNode.slice(4).every(node => node === lin.nodes[2]), true);
  assert.notEqual(lin.nodes[1], lin.nodes[2]);
  assert.deepEqual(zi.strokeNode.map(node => node.name), ['了', '了', '子', '了', '了', '子']);
  assert.notEqual(zi.strokeNode[2], zi.strokeNode[5], '孖 的两个 子 是两个节点');
  assert.equal(zi.strokeNode[0].parent, zi.strokeNode[2]);
  assert.equal(zi.strokeNode[3].parent, zi.strokeNode[5]);
});

// ---------- 配准、逐笔度量与中线一致性：用真实已验收产物做实例，合成变形候选 ----------

import {rasterize} from '../../scripts/technical-validation/raster-node.mjs';
import {pathToSegments} from '../../scripts/technical-validation/raster-node.mjs';
import {verifyStrokePrior} from '../lib/stroke-prior.mjs';

const repo = new URL('../../', import.meta.url).pathname;
const repoRead = file => JSON.parse(fs.readFileSync(path.join(repo, file), 'utf8'));
const outline = char => repoRead('data/font-inputs/' + char.codePointAt(0).toString(16) + '.json').path;
// 折线链线性变换后重新拼成路径串。
const mapPath = (svgPath, map) => {
  const lines = [];
  let current = null;
  for (const [x0, y0, x1, y1] of pathToSegments(svgPath)) {
    if (!current || Math.abs(current.at(-1)[0] - x0) > 1e-6 || Math.abs(current.at(-1)[1] - y0) > 1e-6) { current = [[x0, y0]]; lines.push(current); }
    current.push([x1, y1]);
  }
  return lines.map(line => 'M ' + line.map(map).map(p => p.map(v => v.toFixed(2)).join(' ')).join(' L ') + ' Z').join(' ');
};
const mapMedian = (median, map) => median.map(map);

function priorFixture() {
  const {dataDir} = fixture();
  // 用真实的 女、口、子 三个已验收字做实例来源（如＝女＋口，好＝女＋子）。
  for (const char of ['女', '口', '子']) {
    const glyph = repoRead('data/reviewed/' + char + '.json');
    fs.writeFileSync(path.join(dataDir, 'reviewed', char + '.json'), JSON.stringify(glyph));
    fs.writeFileSync(path.join(dataDir, 'reviews', char.codePointAt(0).toString(16) + '.json'), JSON.stringify({char, decision: 'reviewed_pass', confirmed: true, glyph_sha256: sha(JSON.stringify(glyph))}));
  }
  // fixture 的小目录里已有同名部件的假数据：换成真实目录（只留 reviewed／reviews／priors）。
  for (const name of fs.readdirSync(path.join(dataDir, 'reviewed'))) if (!['女', '口', '子'].includes(name.slice(0, -5))) fs.rmSync(path.join(dataDir, 'reviewed', name));
  for (const name of fs.readdirSync(path.join(dataDir, 'reviews'))) if (!['女', '口', '子'].includes(String.fromCodePoint(parseInt(name.slice(0, -5), 16)))) fs.rmSync(path.join(dataDir, 'reviews', name));
  // 去掉 fixture 的假目录，让收割用仓库的真实目录。
  fs.rmSync(path.join(dataDir, 'catalog.json'));
  const priors = loadStrokePriors(dataDir, {root: repo, rebuild: true});
  const catalog = repoRead('data/catalog.json');
  const verify = (char, glyph) => verifyStrokePrior({char, glyph, sequence: catalog.characters[char].sequence, catalog, outline: outline(char), priors});
  return {verify, glyph: char => JSON.parse(JSON.stringify(repoRead('data/reviewed/' + char + '.json')))};
}

test('配准：实例部件平移几个单位、放大 2% 的合成候选仍配准可信并通过；把一笔并进邻笔则判不符并指出去向', () => {
  const {verify, glyph} = priorFixture();
  const base = verify('如', glyph('如'));
  assert.equal(base.verdict, 'pass', '已验收产物自身应通过');
  assert.ok(base.groups.length >= 2 && base.groups.every(group => group.trusted), '女、口 两组都配准可信');
  // 如 的女（前三笔）整体平移 (5, −4) 并以部件中心放大 2%。
  const moved = glyph('如');
  const [x0, y0, x1, y1] = [100, 100, 480, 880], cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const map = ([x, y]) => [cx + 1.02 * (x - cx) + 5, cy + 1.02 * (y - cy) - 4];
  moved.strokes = moved.strokes.map((stroke, i) => i < 3 ? mapPath(stroke, map) : stroke);
  moved.medians = moved.medians.map((median, i) => i < 3 ? mapMedian(median, map) : median);
  const shifted = verify('如', moved);
  assert.ok(shifted.groups.every(group => group.trusted && group.quality >= 0.8), JSON.stringify(shifted.groups));
  assert.equal(shifted.verdict, 'pass');
  // 把第 2 笔并进第 1 笔（第 2 笔轮廓清空、墨迹归第 1 笔）：第 2 笔整段缺失去向第 1 笔，第 1 笔多出。
  const merged = glyph('如');
  merged.strokes = [merged.strokes[0] + ' ' + merged.strokes[1], '', ...merged.strokes.slice(2)];
  merged.medians = [merged.medians[0], [[300, 600], [301, 600]], ...merged.medians.slice(2)];
  const result = verify('如', merged);
  assert.equal(result.verdict, 'fail');
  const second = result.strokes.find(stroke => stroke.stroke === 2), first = result.strokes.find(stroke => stroke.stroke === 1);
  assert.equal(second.verdict, 'wrong');
  assert.equal(second.missing.to_stroke, 1);
  assert.ok(second.missing.ratio >= 0.6, '整笔都缺');
  // 并进来的那一笔与邻笔沿长边相接，接点区里不另算「多出」：发现它靠的是被并空的那一笔。
  assert.ok(['wrong', 'suspect'].includes(first.verdict));
});

test('中线一致性：中线只描一半、方向相反各判不符并说明；两笔对调判不符', () => {
  const {verify, glyph} = priorFixture();
  const half = glyph('如');
  const full = half.medians[5];
  half.medians[5] = full.slice(0, Math.max(2, Math.ceil(full.length / 2)));
  const truncated = verify('如', half);
  const stroke6 = truncated.strokes.find(stroke => stroke.stroke === 6);
  assert.equal(stroke6.verdict, 'wrong');
  assert.match(stroke6.median.issue, /中线只有参考的/);
  const reversedGlyph = glyph('如');
  reversedGlyph.medians[0] = [...reversedGlyph.medians[0]].reverse();
  const reversed = verify('如', reversedGlyph);
  const stroke1 = reversed.strokes.find(stroke => stroke.stroke === 1);
  assert.equal(stroke1.verdict, 'wrong');
  assert.equal(stroke1.median.issue, '方向相反');
  const swapped = glyph('好');
  [swapped.strokes[3], swapped.strokes[4]] = [swapped.strokes[4], swapped.strokes[3]];
  [swapped.medians[3], swapped.medians[4]] = [swapped.medians[4], swapped.medians[3]];
  const result = verify('好', swapped);
  assert.equal(result.verdict, 'fail');
  for (const number of [4, 5]) assert.equal(result.strokes.find(stroke => stroke.stroke === number).verdict, 'wrong');
  assert.ok([truncated, reversed, result].every(item => item.msecs < 1500), `单字核对应在 1.5 秒内：${[truncated, reversed, result].map(item => item.msecs).join(',')}`);
});
