// 中线画板页（app/web/src/median-lab/MedianLabPage.tsx）用 Playwright 对着隔离 DATA_DIR 起的服务端看（OpenSpec folded-stroke-median-sampling）：
// 打开 亨 第 6 笔，预载按轮廓量的中线；画板上的点改过时「看过，没问题」不可点，恢复预载后可点；点过之后 data/hand-medians/亨.json 的 looked 多出第 6 笔
// （带走势签名）、strokes 为空，笔号上出绿色 ✓、按钮换成「取消看过」，刷新后仍在；取消后文件删掉、标记消失。只拷 亨 的候选、验收记录与已验收产物，仓库数据不动。
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {after, before, test} from 'node:test';
import {productFile} from './helpers/products.mjs';
import {chromium} from 'playwright';

const root = new URL('../../', import.meta.url).pathname;
const repoData = path.join(root, 'data');
const hex = char => char.codePointAt(0).toString(16);
let child, browser, base, dir, handFile;

async function freePort() { const probe = net.createServer(); await new Promise((r, j) => { probe.once('error', j); probe.listen(0, '127.0.0.1', r); }); const port = probe.address().port; await new Promise(r => probe.close(r)); return port; }

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-lab-page-'));
  for (const d of ['reviews', 'reviewed', 'auto', 'bridges', 'hand-medians', 'stroke-trends']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  for (const [from, to] of [[`auto/${hex('亨')}.json`, `auto/${hex('亨')}.json`], [`reviews/${hex('亨')}.json`, `reviews/${hex('亨')}.json`]]) fs.copyFileSync(path.join(repoData, from), path.join(dir, to));
  fs.copyFileSync(productFile(fileURLToPath(new URL('../../', import.meta.url)), '亨'), path.join(dir, 'reviewed/亨.json'));
  handFile = path.join(dir, 'hand-medians', '亨.json');
  const port = await freePort();
  base = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['app/server/index.mjs'], {cwd: root, env: {...process.env, PORT: String(port), DATA_DIR: dir}, stdio: ['ignore', 'pipe', 'pipe']});
  await new Promise((res, rej) => { child.once('error', rej); child.stdout.once('data', res); });
  browser = await chromium.launch();
});

after(async () => { await browser?.close(); child?.kill(); if (dir) fs.rmSync(dir, {recursive: true, force: true}); });

const status = page => page.locator('.median-lab-panel [role=status]');
const waitStatus = (page, re) => page.waitForFunction(r => new RegExp(r).test(document.querySelector('.median-lab-panel [role=status]')?.textContent ?? ''), re.source, {timeout: 20000});

test('画板：「看过，没问题」只留痕（looked 多出这一笔、strokes 不变），笔号上标出，刷新后仍在；取消看过后文件删掉', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(`${base}/#/median-lab?char=${encodeURIComponent('亨')}&stroke=6`);
    await page.locator('#median-board polyline').first().waitFor({timeout: 30000});
    await waitStatus(page, /已预载(按轮廓量（[^）]*）的中线|产物中线)/);
    assert.match(await page.locator('.median-lab-panel h1').innerText(), /亨 第 6 笔[\s\S]*横撇/);
    assert.equal(await page.locator('.strokes i.looked').count(), 0);
    assert.equal(fs.existsSync(handFile), false, '只打开不写文件');
    // 画板上的点改过了：看过不可点（看过说的是预载的自动中线）；恢复预载后可点
    const look = page.getByRole('button', {name: '看过，没问题'});
    assert.equal(await look.isEnabled(), true);
    const box = await page.locator('#median-board').boundingBox();
    await page.mouse.click(box.x + box.width * 0.9, box.y + box.height * 0.12);
    await page.waitForFunction(() => document.querySelectorAll('#median-board g circle').length > 0);
    assert.equal(await look.isDisabled(), true);
    await page.getByRole('button', {name: '恢复预载'}).click();
    assert.equal(await look.isEnabled(), true);
    await look.click();
    await waitStatus(page, /已记下/);
    const stored = JSON.parse(fs.readFileSync(handFile, 'utf8'));
    assert.equal(stored.schema, 'hand-median-v1');
    assert.deepEqual(stored.strokes, []);
    assert.equal(stored.looked.length, 1);
    assert.equal(stored.looked[0].stroke, 6);
    assert.equal(stored.looked[0].feature, '横撇');
    assert.equal(typeof stored.looked[0].sig, 'string');
    assert.ok(Number.isFinite(Date.parse(stored.looked[0].at)));
    assert.match(await status(page).innerText(), /走势 .+/);
    assert.equal(await page.locator('.strokes button', {has: page.locator('i.looked')}).innerText().then(t => t.startsWith('6')), true, '笔号 6 上标出看过');
    assert.equal(await page.getByRole('button', {name: '取消看过'}).count(), 1);
    assert.equal(await look.count(), 0);
    // 截图留档到 data/tmp（不入库；没有这个目录就跳过）
    const shots = path.join(repoData, 'tmp');
    if (fs.existsSync(shots)) await page.screenshot({path: path.join(shots, 'lab-looked-亨6.png')});
    // 刷新：看过记录还在，预载的仍是自动中线
    await page.reload();
    await page.locator('#median-board polyline').first().waitFor({timeout: 30000});
    await waitStatus(page, /已预载(按轮廓量（[^）]*）的中线|产物中线)[\s\S]*看过/);
    assert.equal(await page.locator('.strokes i.looked').count(), 1);
    await page.getByRole('button', {name: '取消看过'}).click();
    await waitStatus(page, /已去掉/);
    assert.equal(fs.existsSync(handFile), false, '没有别的记录时连文件删掉');
    assert.equal(await page.locator('.strokes i.looked').count(), 0);
    assert.equal(await page.getByRole('button', {name: '看过，没问题'}).count(), 1);
  } finally { await page.close(); }
});

test('画板：画外缘模式拖动沿轮廓吸附画线、保存写入 outer_edges（不改 strokes）、刷新后仍在并可删除', async () => {
  const page = await browser.newPage({viewport: {width: 1280, height: 860}});
  page.on('dialog', d => d.accept());
  try {
    await page.goto(`${base}/#/median-lab?char=${encodeURIComponent('亨')}&stroke=6&mode=outer`);
    await page.locator('#median-board polygon').first().waitFor({timeout: 30000});
    await waitStatus(page, /画外缘模式/);
    assert.equal(await page.locator('#median-board').getAttribute('data-mode'), 'outer');
    assert.equal(fs.existsSync(handFile), false);
    // 用 SVG 的 CTM 把字形坐标换算成屏幕点击坐标，沿 亨6 横的下缘 → 151° 内拐角 → 撇左缘一路拖动
    const glyphPts = [[105, 310], [350, 310], [580, 310], [748, 312], [680, 280], [600, 245], [550, 220]];
    const clientPts = await page.evaluate(gpts => {
      const svg = document.querySelector('#median-board');
      const ctm = svg.getScreenCTM();
      return gpts.map(([gx, gy]) => {
        const pt = svg.createSVGPoint(); pt.x = gx; pt.y = 900 - gy;
        const s = pt.matrixTransform(ctm);
        return [s.x, s.y];
      });
    }, glyphPts);
    await page.mouse.move(clientPts[0][0], clientPts[0][1]);
    await page.mouse.down();
    for (let k = 1; k < clientPts.length; k++) {
      await page.mouse.move(clientPts[k][0], clientPts[k][1], {steps: 5});
    }
    await page.mouse.up();
    await page.locator('#median-board [data-hand-outer] polyline').first().waitFor({state: 'attached', timeout: 10000});
    assert.equal(await page.locator('#median-board [data-outer-run]').count(), 1);
    await page.getByRole('button', {name: '保存外缘（⌘S）'}).click();
    await waitStatus(page, /已保存外缘/);
    const stored = JSON.parse(fs.readFileSync(handFile, 'utf8'));
    assert.equal(stored.schema, 'hand-median-v1');
    assert.deepEqual(stored.strokes, [], '只存外缘，不动 strokes');
    assert.equal(stored.outer_edges.length, 1);
    assert.equal(stored.outer_edges[0].stroke, 6);
    assert.equal(stored.outer_edges[0].feature, '横撇');
    assert.equal(stored.outer_edges[0].runs.length, 1);
    assert.ok(stored.outer_edges[0].runs[0].length > 20, '跨过 151° 内拐角顺着撇的曲边吸附出整条外缘');
    assert.equal(await page.locator('.strokes em.outer-saved').count(), 1, '笔号上标出 ◆');
    const shots = path.join(repoData, 'tmp');
    if (fs.existsSync(shots)) await page.screenshot({path: path.join(shots, 'lab-outer-亨6.png')});
    // 刷新后仍保留已保存外缘，且可以拖动终点手柄微调
    await page.reload();
    await page.locator('#median-board [data-hand-outer] polyline').first().waitFor({state: 'attached', timeout: 30000});
    await waitStatus(page, /已预载你 .* 保存的外缘/);
    assert.equal(await page.locator('.strokes em.outer-saved').count(), 1);
    // 拖动起点（103.4, 314.4）往右缩短到约 (300, 314.4)
    const [h0, h1] = await page.evaluate(() => {
      const svg = document.querySelector('#median-board');
      const ctm = svg.getScreenCTM();
      const map = (gx, gy) => { const pt = svg.createSVGPoint(); pt.x = gx; pt.y = 900 - gy; const s = pt.matrixTransform(ctm); return [s.x, s.y]; };
      return [map(103.4, 314.4), map(300, 312)];
    });
    await page.mouse.move(h0[0], h0[1]);
    await page.mouse.down();
    await page.mouse.move(h1[0], h1[1], {steps: 5});
    await page.mouse.up();
    await page.getByRole('button', {name: '保存外缘（⌘S）'}).click();
    await waitStatus(page, /已保存外缘[\s\S]*覆盖了之前的外缘/);
    const adjusted = JSON.parse(fs.readFileSync(handFile, 'utf8'));
    assert.ok(adjusted.outer_edges[0].runs[0][0][0] > 250, '拖动起点手柄后起点跟着右移');
    // 删除外缘：文件全空时删掉
    await page.getByRole('button', {name: '删除外缘'}).click();
    await waitStatus(page, /已删除/);
    assert.equal(fs.existsSync(handFile), false);
    assert.equal(await page.locator('.strokes em.outer-saved').count(), 0);
  } finally { await page.close(); }
});
