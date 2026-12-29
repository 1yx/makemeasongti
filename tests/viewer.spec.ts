import { test, expect, type Page } from '@playwright/test';

async function lookup(page: Page, query: string) {
  const input = page.getByRole('textbox');
  await input.fill(query);
  await input.press('Enter');
}

async function ready(page: Page, path = './') {
  await page.goto(path);
  await expect(page.getByRole('button', { name: 'Look up' })).toBeEnabled();
}

test('deep links, autoplay, isolated stroke loops and full playback after deselection', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', req => {
    if (req.url().includes('/glyphs/') || req.url().endsWith('/catalogue.json')) requested.push(req.url().split('/').pop()!);
  });
  await ready(page, './#蛯');
  await expect(page.locator('#character')).toHaveText('蛯');
  expect(requested).toEqual(['86ef.json']);
  await expect(page.locator('#sequence')).toHaveText('251214121335');
  await expect(page.locator('#trajectory')).toHaveText('AnimCJK (Japanese)');
  await expect(page.locator('#code')).toHaveAttribute('href', /\/glyphs\/86ef\.json$/);
  await expect(page.locator('#play, #speed, #reset, #preview, #key')).toHaveCount(0);
  const stage = page.locator('#stage');
  await stage.scrollIntoViewIfNeeded();
  const pads = page.locator('#strokes canvas');
  const thumbs = () => pads.evaluateAll(list => list.map(el => (el as HTMLCanvasElement).toDataURL()));
  const pixels = () => stage.evaluate(canvas => (canvas as HTMLCanvasElement).toDataURL());
  const step = page.locator('#step');
  const animation = page.locator('#animation');
  await expect(animation).toHaveAccessibleName('Pause stroke animation');
  const start = await pixels();
  await expect.poll(pixels).not.toBe(start);
  await animation.click();
  await expect(animation).toHaveAccessibleName('Resume stroke animation');
  const still = await pixels();
  const small = await thumbs();
  await page.getByLabel('Color strokes').uncheck();
  expect(await pixels()).not.toBe(still);
  const centerlines = page.getByLabel('Centerlines');
  await expect(centerlines).not.toBeChecked();
  const withoutLine = await pixels();
  await centerlines.check();
  expect(await pixels()).not.toBe(withoutLine);
  await centerlines.uncheck();
  expect(await pixels()).toBe(withoutLine);
  expect(await thumbs()).toEqual(small);

  const tenth = page.getByRole('button', { name: 'Stroke 10', exact: true });
  await tenth.click();
  await expect(tenth).toHaveAttribute('aria-pressed', 'true');
  await expect(step).toHaveText('Stroke 10 of 12');
  const firstFrame = await pixels();
  await expect.poll(pixels).not.toBe(firstFrame);
  await tenth.click();
  await expect(tenth).toHaveAttribute('aria-pressed', 'false');
  for (const number of [1, 2]) {
    await expect(step).toHaveText(`Stroke ${number} of 12`);
  }
  await animation.press('Space');
  await expect(animation).toHaveAccessibleName('Resume stroke animation');
  await animation.press('Enter');
  await expect(animation).toHaveAccessibleName('Pause stroke animation');
});

test('source anchors preserve a character and link to matching headings', async ({ page }) => {
  await ready(page, './#蛯');
  await expect(page.locator('#character')).toHaveText('蛯');
  await expect(page.locator('[data-source] h2:visible')).toHaveText(['Wenjin stroke order', 'AnimCJK']);
  const order = page.locator('#reference a');
  await expect(order).toHaveAttribute('href', '#source-wenjin-86ef');
  await page.locator('#trajectory a').click();
  await expect(page.locator('h2#source-animcjk-86ef')).toBeInViewport();
  await expect(page.locator('#notice')).toBeHidden();
  await page.goBack();
  await expect(page.locator('#character')).toHaveText('蛯');
  await lookup(page, '肠');
  await expect(page.locator('#trajectory a')).toHaveCount(2);
  await expect(page.locator('#trajectory a').first()).toHaveAttribute('href', '#source-glyphwiki-80a0');
  await order.click();
  await expect(page.locator('h2#source-gf0023-80a0')).toBeInViewport();
  await expect(page.locator('#character')).toHaveText('肠');
  await expect(page.locator('#notice')).toBeHidden();
});

test('character lookup preserves supplementary and compatibility code points', async ({ page }) => {
  await ready(page);
  const title = page.locator('#character');
  for (const [query, char] of [['U+2C27C', '𬉼'], ['0xf9e7', '裏'], ['裏', '裏'], ['齉', '齉']]) {
    await lookup(page, query);
    await expect(title).toHaveText(char);
    expect(decodeURIComponent(new URL(page.url()).hash)).toBe('#' + char);
  }
  await expect(page.locator('.stroke')).toHaveCount(36);
  await lookup(page, 'U+110000');
  await expect(page.locator('#notice')).toContainText('No match');
  await expect(title).toHaveText('齉');
  await lookup(page, '一');
  await expect(page.locator('#prev')).toBeDisabled();
  await expect(page.locator('#step')).toHaveText('Stroke 1 of 1');
  await page.keyboard.press('ArrowRight');
  await expect(title).toHaveText('一');
  await page.locator('#next').click();
  await expect(title).toHaveText('乙');
  await page.keyboard.press('ArrowLeft');
  await expect(title).toHaveText('一');
  await lookup(page, '鴒');
  await expect(page.locator('#next')).toBeDisabled();
});

test('an early query survives slow loading, a source page failure and retry', async ({ page }) => {
  let unblock!: () => void;
  const wait = new Promise<void>(resolve => { unblock = resolve; });
  let startScript!: () => void;
  const scripts = new Promise<void>(resolve => { startScript = resolve; });
  await page.route('**/_astro/*.js', async route => {
    await scripts;
    await route.continue();
  });
  await page.route('**/sources/*.json', async route => {
    await wait;
    await route.abort();
  }, { times: 1 });
  await page.goto('./', { waitUntil: 'commit' });
  await expect(page.locator('#loading')).toContainText('Loading');
  await page.getByRole('textbox').fill('宋');
  startScript();
  await expect(page.locator('#loading')).toContainText('Still loading', { timeout: 7500 });
  unblock();
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('#character')).toHaveText('宋');
  await expect(page.getByRole('textbox')).toHaveValue('宋');
  await expect(page.locator('#notice')).toBeHidden();
});

test('an unavailable drawing can be retried, and a late result never wins', async ({ page }) => {
  await ready(page);
  await page.route('**/glyphs/86ef.json', route => route.fulfill({ status: 503 }), { times: 1 });
  await lookup(page, '蛯');
  await expect(page.locator('#notice')).toContainText('Could not load');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('#character')).toHaveText('蛯');
  let unblock!: () => void;
  const wait = new Promise<void>(resolve => { unblock = resolve; });
  await page.route('**/glyphs/5b8b.json', async route => {
    await wait;
    await route.continue();
  });
  const requested = page.waitForRequest('**/glyphs/5b8b.json');
  await lookup(page, '宋');
  await requested;
  await page.getByRole('link', { name: '造', exact: true }).click();
  await expect(page.locator('#character')).toHaveText('造');
  unblock();
  await expect(page.locator('#notice')).toBeHidden();
  await expect(page.locator('#code')).toHaveText('U+9020');
});
