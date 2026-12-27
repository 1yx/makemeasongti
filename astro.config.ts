import { defineConfig } from 'astro/config';
import { volumeAssets } from './src/lib/volume';

export default defineConfig({
  output: 'static',
  base: process.env.SITE_BASE || '/',
  trailingSlash: 'always',
  compressHTML: false,
  devToolbar: { enabled: false },
  integrations: [volumeAssets()],
  vite: {
    server: {
      // Each preview has thousands of generated files, none of them source.
      watch: { ignored: [/(?:^|[/\\])(?:dist(?:\.[^/\\]+)?|test-results|playwright-report)(?:[/\\]|$)/] },
    },
  },
});
