import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // 共用浏览器端模块直接打进前端包（geometry／alignment／caps 均为无依赖 ESM）
      '@scripts': path.resolve(here, '../../scripts'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      // 保留浏览器请求的 Host，供后端与 Origin 核对。
      '/api': {target: 'http://127.0.0.1:4410', changeOrigin: false},
      '/geometry.js': 'http://127.0.0.1:4410',
      '/pixel-patches.mjs': 'http://127.0.0.1:4410',
    },
  },
  build: {outDir: 'dist', sourcemap: false},
});
