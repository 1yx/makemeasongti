// 笔名走势页（app/web/src/stroke-trends/StrokeTrendsPage.tsx）与审查页的 stroke 参数，用 Playwright 对着隔离 DATA_DIR 起的服务端看：
// ① #/stroke-trends?name=横折钩 列出的类数与接口一致，样例的审查、画板链接指向同一笔，含手画标准 编9 的类带标记；
// ② 合并模式里把两个类并成一组，刷新后仍是一组，merges.json 按 design D6 的格式存，拆开后还原；
// ③ 索引没了页面只显示提示与生成命令；
// ④ 看过的标记（☆，绿色）与保存（编9）分开，看过之后走势变了的标成需重看，「下一个没看过的样例」指向没有记录的最少见类；字没有人工确认的笔标成「字未确认」、只有这种笔的类等字确认；都有记录后写明完成；
// ④ #/review?char=两&stroke=3 停在第 3 笔（起点旁带笔号的圆标、播放从它开始），stroke=99 与不带参数时从第 1 笔起、没有标记。
// 索引用 15 个字在临时目录里生成，两 的三份记录从仓库 data/ 拷过去，仓库数据不动。
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {after, before, test} from 'node:test';
import {productFile} from './helpers/products.mjs';
import {trendsDataDir, pinYueTwo, TRENDS_CHARS} from './helpers/trends-fixture.mjs';
import {chromium} from 'playwright';
import {buildStrokeTrendsIndex} from '../lib/stroke-trends-index.mjs';
import {MERGES_SCHEMA} from '../server/stroke-trends.mjs';

const root = new URL('../../', import.meta.url).pathname;
const repoData = path.join(root, 'data');
const hex = char => char.codePointAt(0).toString(16);
const main = '直 > 直 > 钩', cut = '直 > 钩';
let child, browser, base, dir, indexFile, mergesFile;

async function freePort() { const probe = net.createServer(); await new Promise((r, j) => { probe.once('error', j); probe.listen(0, '127.0.0.1', r); }); const port = probe.address().port; await new Promise(r => probe.close(r)); return port; }

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-trends-page-'));
  buildStrokeTrendsIndex({root, dataDir: trendsDataDir(root), outDir: path.join(dir, 'stroke-trends'), chars: TRENDS_CHARS, at: '2026-12-11T00:00:00.000Z'});
  { const index = JSON.parse(fs.readFileSync(path.join(dir, 'stroke-trends', 'index.json'), 'utf8')); pinYueTwo(index); fs.writeFileSync(path.join(dir, 'stroke-trends', 'index.json'), JSON.stringify(index)); }
  indexFile = path.join(dir, 'stroke-trends', 'index.json'); mergesFile = path.join(dir, 'stroke-trends', 'merges.json');
  fs.mkdirSync(path.join(dir, 'reviews'));
  // 15 个字的验收记录：自动通过、带确认（人工确认过；月 的在用例里会改）
  for (const c of '两习月木分各来未大元口国主编纵') fs.writeFileSync(path.join(dir, 'reviews', hex(c) + '.json'), JSON.stringify({char: c, decision: 'automatic_pass', confirmed: true}));
  fs.mkdirSync(path.join(dir, 'hand-medians'));
  fs.writeFileSync(path.join(dir, 'hand-medians', '编.json'), JSON.stringify({schema: 'hand-median-v1', char: '编', strokes: [{stroke: 9, feature: '横折钩', points: [[536, 382], [909, 354], [798, -12]], saved_at: '2026-12-11T00:00:00.000Z'}]}));
  for (const d of ['reviews', 'reviewed', 'auto', 'bridges']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  for (const [from, to] of [[`auto/${hex('两')}.json`, `auto/${hex('两')}.json`], [`reviews/${hex('两')}.json`, `reviews/${hex('两')}.json`]]) fs.copyFileSync(path.join(repoData, from), path.join(dir, to));
  fs.copyFileSync(productFile(fileURLToPath(new URL('../../', import.meta.url)), '两'), path.join(dir, 'reviewed/两.json'));
  // 仓库里 两 的验收记录进过复看队列（撤回重建后是 needs_review），拷过来会把上面写的覆盖掉；走势页的用例要它是人工确认过的自动通过，其余字段照旧
  { const f = path.join(dir, 'reviews', hex('两') + '.json'), r = JSON.parse(fs.readFileSync(f, 'utf8')); fs.writeFileSync(f, JSON.stringify({...r, decision: 'automatic_pass', confirmed: true})); }
  const port = await freePort();
  base = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['app/server/index.mjs'], {cwd: root, env: {...process.env, PORT: String(port), DATA_DIR: dir}, stdio: ['ignore', 'pipe', 'pipe']});
  await new Promise((res, rej) => { child.once('error', rej); child.stdout.once('data', res); });
  browser = await chromium.launch();
});

after(async () => { await browser?.close(); child?.kill(); if (dir) fs.rmSync(dir, {recursive: true, force: true}); });

const trendsRows = page => page.locator('[data-trends] tbody tr[data-class]');
const openTrends = async page => {
  await page.goto(`${base}/#/stroke-trends?name=${encodeURIComponent('横折钩')}`);
  await trendsRows(page).first().waitFor({timeout: 30000});
};

test('走势页：类数与接口一致，样例链接指向同一笔，手画标准的标记在类旁', async () => {
  const apiData = await (await fetch(`${base}/api/stroke-trends`)).json();
  const hook = apiData.names.find(n => n.name === '横折钩');
  const page = await browser.newPage();
  try {
    await openTrends(page);
    assert.equal(await trendsRows(page).count(), hook.classCount);
    assert.equal(hook.classCount, 2);
    const first = page.locator(`tr[data-class="${main}"]`);
    assert.equal(await first.locator('td').nth(0).locator('code').innerText(), main);
    assert.equal(await first.locator('.example a[href="#/review?char=%E4%B8%A4&stroke=3"]').count(), 1);
    assert.equal(await first.locator('.example a[href="#/median-lab?char=%E4%B8%A4&stroke=3"]').count(), 1);
    assert.equal(await first.locator('td').nth(1).innerText(), '4');
    assert.equal(await first.locator('td').nth(2).innerText(), '80%');
    assert.deepEqual(await first.locator('.mark').allInnerTexts(), ['编9'], '含手画标准 编9 的类带标记');
    assert.match(await page.locator('[data-trends] h3').innerText(), /共 5 笔 · 2 类 · 1 类带手画标准/);
    assert.match(await page.locator('.names button[aria-current="true"]').innerText(), /横折钩[\s\S]*5 笔 · 2 类/);
    assert.match(await page.locator('.names button[aria-current="true"]').innerText(), /★1/);
    assert.equal(await page.locator('tr[data-class="竖"] .mark').count(), 0);
    assert.ok((await page.locator('.names button').allInnerTexts()).length === 33, '33 个笔名全列出');
    assert.match(await page.locator('.trends-table').innerText(), /直 > 直 > 钩/);
    // 点另一个笔名：地址栏跟着变
    await page.locator('.names button', {hasText: '横折折'}).first().click();
    await page.waitForFunction(() => new URLSearchParams(location.hash.split('?')[1]).get('name') === '横折折' && document.querySelector('[data-trends][data-name="横折折"]'));
  } finally { await page.close(); }
});

test('走势页：合并两个类、刷新后仍是一组、拆开还原；merges.json 按合并组的格式存', async () => {
  const page = await browser.newPage();
  page.on('dialog', dialog => dialog.accept());
  try {
    await openTrends(page);
    await page.getByText('合并模式').click();
    await page.locator(`tr[data-class="${main}"] input[type=checkbox]`).check();
    await page.locator(`tr[data-class="${cut}"] input[type=checkbox]`).check();
    await page.getByRole('button', {name: '合并选中的 2 个类'}).click();
    await page.locator('tr.merged').waitFor({timeout: 15000});
    assert.equal(await trendsRows(page).count(), 1);
    assert.match(await page.locator('tr.merged .tag').innerText(), /合并组 横折钩-1/);
    assert.equal(await page.locator('tr.merged td').nth(2).innerText(), '5');
    const saved = JSON.parse(fs.readFileSync(mergesFile, 'utf8'));
    assert.equal(saved.schema, MERGES_SCHEMA);
    assert.deepEqual(saved.groups.map(g => [g.id, g.name, g.signatures, g.members.length]), [['横折钩-1', '横折钩', [main, cut], 5]]);
    assert.ok(Array.isArray(saved.groups[0].members) && saved.groups[0].members.includes('月#2'));
    assert.match(saved.groups[0].merged_at, /^\d{4}-\d{2}-\d{2}T/);
    await page.reload();
    await page.locator('tr.merged').waitFor({timeout: 30000});
    assert.equal(await trendsRows(page).count(), 1, '刷新后仍是一组');
    await page.getByRole('button', {name: '拆开'}).click();
    await page.locator(`tr[data-class="${main}"]`).waitFor({timeout: 15000});
    assert.equal(await page.locator('tr.merged').count(), 0);
    assert.equal(await trendsRows(page).count(), 2);
    assert.deepEqual(JSON.parse(fs.readFileSync(mergesFile, 'utf8')).groups, []);
  } finally { await page.close(); }
});

test('走势页：看过的标记与保存分开、走势变了标成需重看、下一个没看过的样例；都有记录后写明完成', async () => {
  const handDir = path.join(dir, 'hand-medians');
  const hand = (char, o) => fs.writeFileSync(path.join(handDir, char + '.json'), JSON.stringify({schema: 'hand-median-v1', char, ...o}));
  hand('两', {strokes: [], looked: [{stroke: 3, feature: '横折钩', at: '2026-12-11T00:00:00.000Z', sig: '0 > -90 > 钩'}]});
  hand('月', {strokes: [], looked: [{stroke: 2, feature: '横折钩', at: '2026-12-11T00:00:00.000Z', sig: '20 > -90 > 钩'}]});
  const page = await browser.newPage();
  try {
    await openTrends(page);
    const mainRow = page.locator(`tr[data-class="${main}"]`);
    assert.deepEqual(await mainRow.locator('.mark:not(.looked):not(.stale)').allInnerTexts(), ['编9'], '保存的标记');
    assert.deepEqual(await mainRow.locator('.mark.looked').allInnerTexts(), ['两3'], '看过的标记，与保存分开');
    assert.deepEqual(await page.locator(`tr[data-class="${cut}"] .mark.stale`).allInnerTexts(), ['月2？'], '看过之后走势变了：需重看');
    assert.match(await page.locator('[data-trends] h3').innerText(), /1 类带手画标准 · 看过 1 类/);
    assert.match(await page.locator('.names button[aria-current="true"]').innerText(), /☆1[sS]*★1/);
    const next = page.locator('[data-next] a');
    assert.equal(await next.innerText(), '下一个没看过的样例：月2');
    assert.equal(await next.getAttribute('href'), '#/median-lab?char=%E6%9C%88&stroke=2');
    assert.match(await next.getAttribute('title'), /同结构/);
    assert.equal(await page.locator('th', {hasText: '标准／看过'}).count(), 1);
    const shots = path.join(repoData, 'tmp');
    if (fs.existsSync(shots)) await page.screenshot({path: path.join(shots, 'trends-looked.png')});
    // 月 没有人工确认、又没有记录：它的类整个不列、月2 不再出现，只在头上计数；能抽的类都有记录，写明还有几类等字确认
    fs.rmSync(path.join(handDir, '月.json'));
    fs.writeFileSync(path.join(dir, 'reviews', hex('月') + '.json'), JSON.stringify({char: '月', decision: 'needs_review'}));
    await page.reload();
    await trendsRows(page).first().waitFor({timeout: 30000});
    assert.equal(await page.locator(`tr[data-class="${cut}"]`).count(), 0, '只有没有人工确认的笔的类不列');
    assert.equal(await page.locator('.mark.blocked').count(), 0, '页面上不再有「字未确认」的笔');
    assert.match(await page.locator('[data-trends] h3').innerText(), /1 类等字确认 · 另有 1 类、1 笔的字没有人工确认，不列/);
    assert.match(await page.locator('.names button[aria-current="true"]').innerText(), /4 笔 · 1 类 · 1 类等字确认/);
    assert.equal(await page.locator('[data-next="pending"]').count(), 1);
    assert.match(await page.locator('[data-next="pending"]').innerText(), /还有 1 类只有字没有人工确认的笔/);
    assert.match(await page.locator('.names button[aria-current="true"]').innerText(), /1 类等字确认/);
    // 月 通过并按现在的走势重看：两类都有记录，页面写明完成，没有下一个
    fs.writeFileSync(path.join(dir, 'reviews', hex('月') + '.json'), JSON.stringify({char: '月', decision: 'automatic_pass', confirmed: true}));
    hand('月', {strokes: [], looked: [{stroke: 2, feature: '横折钩', at: '2026-12-11T00:00:00.000Z', sig: '-90 > 钩'}]});
    await page.reload();
    await trendsRows(page).first().waitFor({timeout: 30000});
    assert.match(await page.locator('[data-trends] h3').innerText(), /看过 2 类/);
    assert.equal(await page.locator('[data-next="done"]').count(), 1);
    assert.match(await page.locator('[data-next="done"]').innerText(), /5% 距离以内/);
    assert.equal(await page.locator('[data-next] a').count(), 0);
    assert.equal(await page.locator('.mark.stale').count(), 0);
    assert.match(await page.locator('.names button[aria-current="true"]').innerText(), /☆2[sS]*★1/);
  } finally { await page.close(); }
});

test('走势页：索引没了只显示提示与生成命令，不显示类', async () => {
  const page = await browser.newPage();
  try {
    fs.renameSync(indexFile, indexFile + '.bak');
    await page.goto(`${base}/#/stroke-trends`);
    await page.locator('[data-stale]').waitFor({timeout: 30000});
    assert.match(await page.locator('[data-stale]').innerText(), /还没有走势索引[\s\S]*build-stroke-trends\.mjs/);
    assert.equal(await trendsRows(page).count(), 0);
  } finally { await page.close(); fs.renameSync(indexFile + '.bak', indexFile); }
});

test('审查页：stroke 参数停在第 3 笔并标出；越界或不带参数时从第 1 笔起、没有标记', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(`${base}/#/review?char=${encodeURIComponent('两')}&stroke=3`);
    const player = '#player-panel svg.glyph';
    const svg = page.locator(player + '[data-focus-stroke="3"]');
    await svg.waitFor({timeout: 60000});
    await page.waitForFunction(sel => document.querySelector(sel)?.getAttribute('data-start-stroke') != null, player, {timeout: 15000});
    assert.equal(await svg.getAttribute('data-start-stroke'), '3', '播放从第 3 笔开始');
    assert.equal(await svg.locator('g[data-focus-stroke="3"] text').textContent(), '3', '起点旁的笔号圆标');
    assert.match(await page.locator('[data-focus-note]').innerText(), /来自走势页：第 3 笔/);
    for (const query of [`stroke=99`, '']) {
      // 审查页会把地址栏改写成自己的形式，不靠地址栏判断；记住换页前的画布，等它换成新的一张
      await page.evaluate(sel => { window.__svg = document.querySelector(sel); }, player);
      await page.goto(`${base}/#/review?char=${encodeURIComponent('两')}${query ? '&' + query : ''}`);
      await page.waitForFunction(sel => {
        const el = document.querySelector(sel);
        return el && el !== window.__svg && el.getAttribute('data-start-stroke') != null;
      }, player, {timeout: 60000});
      assert.equal(await page.locator(player).getAttribute('data-focus-stroke'), null, query || '不带参数');
      assert.equal(await page.locator('[data-focus-note]').count(), 0, query || '不带参数');
      assert.equal(await page.locator(player).getAttribute('data-start-stroke'), '1');
    }
  } finally { await page.close(); }
});
