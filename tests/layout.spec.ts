import { expect, test } from '@playwright/test';

test('example and responsive layout from 320px to desktop', async ({ page }) => {
  await page.goto('./#蛯');
  await expect(page.locator('#character')).toHaveText('蛯');
  for (const width of [320, 375, 390, 640, 641, 768, 844, 1024, 1025, 1180, 1366]) {
    await page.setViewportSize({ width, height: width === 844 ? 390 : 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(page.locator('[data-example]:visible')).toHaveText(Array.from('给我造个宋体'));
    const sizes = await page.locator('.viewer button').evaluateAll(elements =>
      elements.filter(el => el.getClientRects().length).map(el => el.getBoundingClientRect().height));
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(44);
    const area = await page.locator('#stage').boundingBox();
    expect(area!.height).toBeCloseTo(area!.width, 0);
    expect(area!.width).toBeGreaterThan(200);
    expect(await page.locator('.mobile-menu').isVisible()).toBe(width <= 640);
  }
});

test('mobile navigation closes on Escape and outside clicks', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  const toggle = page.locator('.mobile-menu > summary');
  const links = page.locator('.mobile-nav a');
  await toggle.click();
  await expect(links).toHaveText(['npm', 'Dataset', 'How it works', 'Github']);
  // With macOS keyboard defaults, WebKit uses Option+Tab to visit links.
  const key = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await toggle.press(key);
  await expect(links.first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.mobile-nav')).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.click();
  await expect(links.last()).toBeVisible();
  await page.locator('h1').click();
  await expect(page.locator('.mobile-nav')).toBeHidden();
});

test('keyboard links and native menu work without JavaScript', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ javaScriptEnabled: false, baseURL });
  try {
    await page.goto('./');
    const labels = ['npm', 'Dataset', 'How it works', 'Github'];
    await expect(page.locator('.desktop-nav a:visible')).toHaveText(labels);
    await expect(page.locator('.site-footer a')).toHaveText('chinese-typing-practice.com');
    await expect(page.locator('#poster')).toBeVisible();
    await expect(page.getByText(/Enable JavaScript/)).toBeVisible();
    await page.setViewportSize({ width: 320, height: 720 });
    await page.locator('.mobile-menu > summary').press('Enter');
    await expect(page.locator('.mobile-nav a:visible')).toHaveText(labels);
  } finally {
    await page.close();
  }
});

test('reduced motion supports manual single strokes and reset', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./#蛯');
  await expect(page.locator('#character')).toHaveText('蛯');
  await page.locator('#strokes button').first().press('Enter');
  await expect(page.locator('#step')).toHaveText('Stroke 1 of 12');
  const pixels = () => page.locator('#stage').evaluate(canvas => (canvas as HTMLCanvasElement).toDataURL());
  const still = await pixels();
  await page.locator('#animation').click();
  await expect.poll(pixels).not.toBe(still);
  await expect(page.locator('#strokes button').first()).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#strokes button').first().press('Enter');
  await expect(page.locator('#step')).toHaveText('12 strokes');
});
