import { defineConfig } from '@playwright/test';

const base = '/makemeasongti/';
const baseURL = 'http://127.0.0.1:4387' + base;

export default defineConfig({
  testDir: './tests',
  use: { baseURL },
  projects: [
    { name: 'viewer', testIgnore: 'playback.spec.ts', use: { baseURL: baseURL + 'viewer-fixture/' } },
    { name: 'desktop', testMatch: 'playback.spec.ts' },
    { name: 'tablet', testMatch: 'playback.spec.ts', use: { viewport: { width: 768, height: 1024 }, hasTouch: true } },
    { name: 'phone', testMatch: 'playback.spec.ts', use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
  webServer: {
    command: 'pnpm exec astro build --outDir dist.e2e && pnpm exec astro preview --ignore-lock --outDir dist.e2e --host 127.0.0.1 --port 4387',
    env: { SITE_BASE: base, ASTRO_TELEMETRY_DISABLED: '1', SONGTI_TEST_VIEWER: '1' },
    url: baseURL,
    reuseExistingServer: false,
  },
});
