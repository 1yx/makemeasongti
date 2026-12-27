import { expect, test } from '@playwright/test';

test('example and responsive layout from 320px to desktop', async ({ page }) => {
  await page.goto('./#蛯');
  await expect(page.locator('#character')).toHaveText('蛯');
  for (const width of [320, 375, 390, 640, 641, 768, 844, 1024, 1025, 1180, 1366]) {
    await page.setViewportSize({ width, height: width === 844 ? 390 : 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const sizes = await page.locator('.viewer button').evaluateAll(elements =>
      elements.filter(el => el.getClientRects().length).map(el => el.getBoundingClientRect().height));
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(44);
    const area = await page.locator('#stage').boundingBox();
    expect(area!.height).toBeCloseTo(area!.width, 0);
    expect(area!.width).toBeGreaterThan(200);
    expect(await page.locator('.mobile-menu').isVisible()).toBe(width <= 640);
  }
});

test('mobile navigation and Escape close one level at a time', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  const toggle = page.locator('.mobile-menu > summary');
  const tools = page.locator('.mobile-nav summary');
  await toggle.click();
  await tools.click();
  await expect(page.locator('.mobile-nav .tools-panel a')).toHaveCount(9);
  // With macOS keyboard defaults, WebKit uses Option+Tab to visit links.
  const key = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await tools.press(key);
  await expect(page.locator('.mobile-nav .tools-panel a').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(tools).toBeFocused();
  await expect(page.locator('.mobile-nav .tools-panel')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await toggle.click();
  await tools.click();
  await page.locator('h1').click();
  await expect(page.locator('.mobile-nav')).toBeHidden();
});

test('keyboard links and native menu work without JavaScript', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ javaScriptEnabled: false, baseURL });
  try {
    await page.goto('./');
    const tools = page.locator('.desktop-nav summary');
    await tools.press('Enter');
    await expect(page.locator('.desktop-nav .tools-panel a')).toHaveCount(9);
    await expect(page.locator('.desktop-nav .tools-panel a').first()).toBeVisible();
    await expect(page.locator('.footer-grid a')).toHaveCount(15);
    await expect(page.locator('#poster')).toBeVisible();
    await expect(page.getByText(/Enable JavaScript/)).toBeVisible();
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
  await page.locator('#strokes button').first().press('Enter');
  await expect(page.locator('#step')).toHaveText('12 strokes');
});
