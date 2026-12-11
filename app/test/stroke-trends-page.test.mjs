// 笔名走势页（app/web/src/stroke-trends/StrokeTrendsPage.tsx）与审查页的 stroke 参数，用 Playwright 对着隔离 DATA_DIR 起的服务端看：
// ① #/stroke-trends?name=横折钩 列出的类数与接口一致，样例的审查、画板链接指向同一笔，含手画标准 编9 的类带标记；
// ② 合并模式里把两个类并成一组，刷新后仍是一组，merges.json 按 design D6 的格式存，拆开后还原；
// ③ 索引没了页面只显示提示与生成命令；
// ④ #/review?char=两&stroke=3 停在第 3 笔（起点旁带笔号的圆标、播放从它开始），stroke=99 与不带参数时从第 1 笔起、没有标记。
// 索引用 15 个字在临时目录里生成，两 的三份记录从仓库 data/ 拷过去，仓库数据不动。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {after, before, test} from 'node:test';
import {chromium} from 'playwright';
import {buildStrokeTrendsIndex} from '../lib/stroke-trends-index.mjs';
import {MERGES_SCHEMA} from '../server/stroke-trends.mjs';

const root = new URL('../../', import.meta.url).pathname;
const repoData = path.join(root, 'data');
const hex = char => char.codePointAt(0).toString(16);
const main = '0 > -90 > 钩', cut = '-90 > 钩';
let child, browser, base, dir, indexFile, mergesFile;

async function freePort() { const probe = net.createServer(); await new Promise((r, j) => { probe.once('error', j); probe.listen(0, '127.0.0.1', r); }); const port = probe.address().port; await new Promise(r => probe.close(r)); return port; }

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-trends-page-'));
  buildStrokeTrendsIndex({root, outDir: path.join(dir, 'stroke-trends'), chars: Array.from('两习月木分各来未大元口国主编纵'), at: '2026-12-11T00:00:00.000Z'});
  indexFile = path.join(dir, 'stroke-trends', 'index.json'); mergesFile = path.join(dir, 'stroke-trends', 'merges.json');
  fs.mkdirSync(path.join(dir, 'hand-medians'));
  fs.writeFileSync(path.join(dir, 'hand-medians', '编.json'), JSON.stringify({schema: 'hand-median-v1', char: '编', strokes: [{stroke: 9, feature: '横折钩', points: [[536, 382], [909, 354], [798, -12]], saved_at: '2026-12-11T00:00:00.000Z'}]}));
  for (const d of ['reviews', 'reviewed', 'auto', 'bridges']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  for (const [from, to] of [[`auto/${hex('两')}.json`, `auto/${hex('两')}.json`], ['reviewed/两.json', 'reviewed/两.json'], [`reviews/${hex('两')}.json`, `reviews/${hex('两')}.json`]]) fs.copyFileSync(path.join(repoData, from), path.join(dir, to));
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
    assert.equal(await first.locator('.example a').first().getAttribute('href'), '#/review?char=%E4%B8%A4&stroke=3');
    assert.equal(await first.locator('.example a').nth(1).getAttribute('href'), '#/median-lab?char=%E4%B8%A4&stroke=3');
    assert.equal(await first.locator('td').nth(1).innerText(), '4');
    assert.equal(await first.locator('td').nth(2).innerText(), '80%');
    assert.deepEqual(await first.locator('.mark').allInnerTexts(), ['编9'], '含手画标准 编9 的类带标记');
    assert.match(await page.locator('[data-trends] h3').innerText(), /共 5 笔 · 2 类 · 1 类带手画标准/);
    assert.match(await page.locator('.names button[aria-current="true"]').innerText(), /横折钩[\s\S]*5 笔 · 2 类/);
    assert.match(await page.locator('.names button[aria-current="true"]').innerText(), /★1/);
    assert.equal(await page.locator('tr[data-class="竖"] .mark').count(), 0);
    assert.ok((await page.locator('.names button').allInnerTexts()).length === 33, '33 个笔名全列出');
    assert.equal(await page.locator('svg.trend-icon').count() >= 2, true);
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
