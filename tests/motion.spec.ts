import { expect, test } from '@playwright/test';

test('slanted tips fill first and folds wait for the advancing stroke', async ({ page }) => {
  const epoch = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({ time: epoch });
  await page.goto('./#袴');
  await expect(page.locator('#character')).toHaveText('袴');
  const stage = page.locator('#stage');
  await stage.scrollIntoViewIfNeeded();
  await page.clock.pauseAt(new Date(+epoch + 60_000));

  // Compare the actual pixels with the blank and finished frames. These
  // probes sit inside the outline, away from antialiased edges.
  async function sample(stroke: number, probes: number[][], times: number[]) {
    await page.locator('#strokes .stroke').nth(stroke - 1).evaluate(el => (el as HTMLButtonElement).click());
    const frames: string[][] = [];
    let previous = 0;
    for (const ms of times) {
      if (ms > previous) { await page.clock.runFor(ms - previous); }
      previous = ms;
      frames.push(await stage.evaluate((canvas, points) => {
        const ctx = (canvas as HTMLCanvasElement).getContext('2d')!;
        return points.map(([x, y]) => ctx.getImageData(x, 900 - y, 1, 1).data.join(','));
      }, probes));
    }
    const before = frames[0], after = frames[frames.length - 1];
    for (let i = 0; i < probes.length; i++) { expect(before[i]).not.toBe(after[i]); }
    return frames.map(frame => frame.map((pixel, i) => pixel === after[i] ? 1 : 0).join(''));
  }

  // The upper right wedge must be inked before the shaft, not upon pen lift.
  expect(await sample(3, [[244, 419], [222, 373], [222, 192], [222, -60]],
    [0, 48, 160, 416, 624, 656])).toEqual(['0000', '1000', '1100', '1110', '1111', '1111']);

  // Tip, first bend, horizontal, second bend, descending section, hook.
  expect(await sample(11, [[591, 328], [491, 218], [593, 204], [823, 240], [813, 99], [558, 1]],
    [0, 80, 160, 336, 512, 752, 896, 928])).toEqual(
    ['000000', '100000', '110000', '111000', '111100', '111110', '111111', '111111']);
});
