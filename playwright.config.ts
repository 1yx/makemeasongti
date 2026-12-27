import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4387/projects/makemeasongti/explorer/';

export default defineConfig({
  testDir: './tests',
  use: { baseURL },
  webServer: {
    command: 'pnpm exec astro build --outDir dist.e2e && pnpm exec astro preview --outDir dist.e2e --host 127.0.0.1 --port 4387',
    env: { SITE_BASE: '/projects/makemeasongti/explorer/', ASTRO_TELEMETRY_DISABLED: '1' },
    url: baseURL,
    reuseExistingServer: false,
  },
});
