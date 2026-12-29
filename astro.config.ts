import { defineConfig } from 'astro/config';
import { resolve } from 'node:path';
import { volumeAssets } from './src/lib/volume';

const volume = resolve(process.env.SONGTI_VOLUME || '../../volume');
const testViewer = process.env.SONGTI_TEST_VIEWER === '1';

export default defineConfig({
  output: 'static',
  base: process.env.SITE_BASE || '/',
  trailingSlash: 'always',
  compressHTML: false,
  devToolbar: { enabled: false },
  integrations: [volumeAssets(testViewer)],
  vite: {
    resolve: {
      alias: { 'makemeasongti/animation': resolve(volume, '../animation.mjs') },
    },
    server: {
      fs: { allow: [process.cwd(), resolve(volume, '../animation.mjs'), resolve(volume, '../stroke-motion.mjs')] },
      // Each preview has thousands of generated files, none of them source.
      watch: { ignored: [/(?:^|[/\\])(?:dist(?:\.[^/\\]+)?|test-results|playwright-report)(?:[/\\]|$)/] },
    },
  },
});
