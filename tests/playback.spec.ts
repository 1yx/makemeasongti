import { expect, test, type Page } from '@playwright/test';

const activeInk = (page: Page) => page.locator('#songti [data-stroke]').evaluateAll(paths =>
  paths.filter(path => getComputedStyle(path).display !== 'none').map(path => path.getAttribute('data-stroke')));

test('a thumbnail pins one colored stroke and its example until the second click', async ({ page }) => {
  await page.clock.install({ time: '2026-01-01T00:00:00Z' });
  await page.goto('./');
  const fifth = page.locator('.thumb').nth(4);
  const code = page.locator('#example-code');
  const ink = page.locator('#songti [data-stroke="4"]');
  const mask = page.locator('#songti clipPath path');
  await expect(fifth).toBeEnabled();
  await page.locator('#songti').scrollIntoViewIfNeeded();
  const fullCode = await code.textContent();
  const color = await ink.getAttribute('fill');
  await page.clock.pauseAt('2026-01-01T00:01:00Z');
  const toggle = () => fifth.evaluate(item => (item as HTMLButtonElement).click());
  await toggle();
  await expect(fifth).toHaveAttribute('aria-pressed', 'true');
  await expect(code).toContainText('player.select(4)');
  const saved = await code.textContent();
  const frames = [];
  for (let i = 0; i < 12; i++) {
    await page.clock.runFor(320);
    expect(await activeInk(page)).toEqual(['4']);
    expect(await ink.getAttribute('fill')).toBe(color);
    expect(await code.textContent()).toBe(saved);
    frames.push(await ink.getAttribute('clip-path') ? '1' : '0');
  }
  expect(frames.join('')).toMatch(/1+0+1+0+1+/);
  expect(await mask.getAttribute('d')).toContain('M');
  await toggle();
  await expect(fifth).toHaveAttribute('aria-pressed', 'false');
  expect(await code.textContent()).toEqual(fullCode);
  expect(await activeInk(page)).toEqual(['0']);
  await page.clock.runFor(720);
  expect(await activeInk(page)).toEqual(['0', '1']);
});

test('all six examples run locally, update the code, and link to the same character', async ({ page, baseURL }) => {
  const outside: string[] = [];
  page.on('request', req => {
    if (!req.url().startsWith(baseURL!)) outside.push(req.url());
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async (text: string) => { document.body.dataset.copied = text; },
    } });
  });
  await page.goto('./#造');
  await expect(page.locator('[data-sample]')).toHaveText(Array.from('给我造个宋体'));
  await expect(page.locator('#sample-name')).toHaveText('造');
  await expect(page.locator('[role=tablist], #snippet, #query, #source-guide, #code-panel')).toHaveCount(0);
  const code = page.locator('#example-code');
  for (const char of '给我造个宋体') {
    await page.locator(`[data-sample="${char}"]`).click();
    await expect(page.locator('#sample-name')).toHaveText(char);
    await expect(page.locator('[data-sample][aria-current]')).toHaveText(char);
    await expect(code).toContainText(`/glyphs/${char.codePointAt(0)!.toString(16)}.json`);
    await expect(page.locator('.thumb[aria-pressed="true"]')).toHaveCount(0);
    const href = await page.locator('#open-explorer').getAttribute('href');
    expect(decodeURIComponent(href!)).toBe('https://chinese-typing-practice.com/projects/makemeasongti/explorer/#' + char);
    await expect(page.locator('#songti clipPath')).toHaveCount(1);
    const count = await page.locator('#songti [data-stroke]').count();
    await expect(page.locator('.thumb')).toHaveCount(count);
    await page.locator('.thumb').last().click();
    await expect(code).toContainText(`player.select(${count - 1})`);
  }
  await page.locator('#copy-example').click();
  await expect(page.locator('#copy-example')).toHaveAccessibleName('Copied');
  expect(await page.locator('body').getAttribute('data-copied')).toBe(await code.textContent());
  expect(outside).toEqual([]);
});

test('the comparison changes only the reveal at both the tip and hook', async ({ page }) => {
  await page.goto('./');
  const progress = page.getByRole('slider');
  await expect(progress).toHaveValue('18');
  for (const i of [0, 1]) {
    await page.locator('[data-case]').nth(i).click();
    const path = await page.locator('[data-old]').getAttribute('d');
    expect(await page.locator('[data-new]').getAttribute('d')).toBe(path);
    const mask = page.locator('#moving-edge');
    const first = await mask.getAttribute('d');
    expect(first).toContain('M');
    await progress.press('ArrowRight');
    expect(await mask.getAttribute('d')).not.toBe(first);
    await progress.press('End');
    await expect(page.locator('output')).toHaveText('100%');
    await expect(page.locator('[data-new]')).not.toHaveAttribute('clip-path');
    expect(await page.locator('[data-old]').getAttribute('fill')).toEqual(await page.locator('[data-new]').getAttribute('fill'));
    await progress.press('Home');
    await expect(mask).toHaveAttribute('d', '');
    await expect(page.locator('[data-new]')).toHaveAttribute('d', path!);
  }
});

test('reduced motion draws a static selection, Enter toggles it and the large glyph can play', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./');
  const toggle = page.locator('#toggle-animation');
  const thumb = page.locator('.thumb').first();
  await expect(toggle).toHaveAccessibleName('Resume stroke animation');
  expect(await activeInk(page)).toHaveLength(7);
  await thumb.press('Enter');
  expect(await activeInk(page)).toEqual(['0']);
  await expect(page.locator('#songti [clip-path]')).toHaveCount(0);
  await thumb.press('Enter');
  expect(await activeInk(page)).toHaveLength(7);
  await toggle.click();
  await expect(toggle).toHaveAccessibleName('Pause stroke animation');
  await toggle.click();
  await expect(toggle).toHaveAccessibleName('Resume stroke animation');
});

test('the guide copies a complete player without changing the live selection', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async (text: string) => { document.body.dataset.copied = text; },
    } });
  });
  await page.goto('./#造');
  await page.locator('.thumb').nth(1).click();
  const liveCode = await page.locator('#example-code').textContent();
  await page.locator('a[href="#try-the-player"]').click();
  await expect(page.locator('#try-the-player')).toBeInViewport();
  await page.getByRole('button', { name: 'Copy npm command' }).click();
  const install = 'npm install makemeasongti@2.0.1';
  await expect(page.locator('#install-command')).toHaveText(install);
  await expect(page.locator('[data-player-guide]')).toContainText('glyph.centerline[i]');
  const samples = JSON.parse((await page.locator('[data-demo]').getAttribute('data-samples'))!);
  for (const sample of samples) {
    expect(Object.keys(sample).sort()).toEqual(['centerline', 'char', 'strokes']);
    expect(sample.centerline).toHaveLength(sample.strokes.length);
    for (const path of sample.centerline) expect(path).toMatch(/^M .* [LQC] /);
  }
  await expect(page.locator('body')).toHaveAttribute('data-copied', install);
  await page.locator('#copy-player').click();
  await expect(page.locator('#copy-player')).toHaveAccessibleName('Copied');
  const source = await page.locator('body').getAttribute('data-copied');
  expect(source).toBe(await page.locator('#player-source').textContent());
  expect(source).toContain('<svg id="songti"');
  expect(source).toContain('<script type="module">');
  expect(source).toContain("from 'makemeasongti/glyphs/5b8b.json'");
  expect(source).toContain('createStrokePlayer(svg, glyph');
  expect(source).toContain('player.select(player.selected === i ? null : i)');
  expect(source).toContain('player.seek(2, 0.5)');
  expect(source).toMatch(/'remove'[\s\S]+player\.destroy\(\)[\s\S]+\.remove\(\)/);
  await expect(page.locator('#player-source.astro-code code .line').first()).toBeVisible();
  const snippets = await page.locator('[data-player-guide] > pre.astro-code code').allTextContents();
  expect(snippets).toHaveLength(4);
  for (const snippet of snippets) expect(source).toContain(snippet);
  expect(await page.locator('#example-code').textContent()).toBe(liveCode);
  await expect(page.locator('.thumb').nth(1)).toHaveAttribute('aria-pressed', 'true');
});

test('a blocked clipboard opens and selects the complete player source', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await page.goto('./#try-the-player');
  const code = page.locator('#player-source');
  await expect(code).toBeVisible();
  await page.locator('[data-player-guide] summary').click();
  await expect(code).toBeHidden();
  await page.locator('#copy-player').click();
  await expect(code).toBeVisible();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(await code.textContent());
});

test('the preview and copyable example still render without JavaScript', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ javaScriptEnabled: false, baseURL });
  try {
    await page.goto('./');
    await expect(page.locator('#songti #still path')).toHaveCount(7);
    await expect(page.locator('#example-code')).toContainText('createStrokePlayer');
    await expect(page.locator('#player-source')).toBeVisible();
    await expect(page.locator('#player-source')).toContainText('player.destroy()');
    await expect(page.locator('noscript p')).toBeVisible();
  } finally {
    await page.close();
  }
});

test('the project header, links and copyright are consistent at every size', async ({ page }) => {
  await page.goto('./');
  const home = 'https://chinese-typing-practice.com/';
  const project = home + 'projects/makemeasongti/';
  const brand = page.locator('.site-header .brand');
  await expect(brand).toHaveText('Make Me a Songti');
  await expect(brand).toHaveAttribute('href', project);
  await expect(page.locator('.intro > :first-child')).toHaveText('SVG stroke animation');
  await expect(page.locator('.intro a')).toHaveCount(0);
  const toggle = page.locator('.mobile-menu summary');
  if (await toggle.isVisible()) await toggle.click();
  const links = page.getByRole('navigation', { name: 'Main' }).getByRole('link');
  await expect(links).toHaveText(['npm', 'Dataset', 'How it works', 'Github']);
  expect(await links.evaluateAll(items => items.map(item => item.getAttribute('href')))).toEqual([
    'https://www.npmjs.com/package/makemeasongti',
    project + 'explorer/', project + 'how-it-works/', 'https://github.com/1yx/makemeasongti',
  ]);
  const footer = page.getByRole('contentinfo');
  await expect(footer).toHaveText('© 2027 chinese-typing-practice.com');
  await expect(footer.getByRole('link')).toHaveAttribute('href', home);
});

test('controls fit narrow phones, tablets and desktop', async ({ page }) => {
  await page.goto('./#造');
  await expect(page.locator('.thumb')).toHaveCount(10);
  for (const width of [320, 375, 390, 641, 768, 769, 1025, 1366]) {
    await page.setViewportSize({ width, height: 824 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const sizes = await page.locator('.demo .action-button').evaluateAll(buttons =>
      buttons.map(button => Math.min(button.getBoundingClientRect().width, button.getBoundingClientRect().height)));
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(44);
  }
});
