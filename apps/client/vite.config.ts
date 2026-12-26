import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Vite 配置：相对 base 便于 Electron file:// 与 Capacitor 本地资源加载。
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: true },
      '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
      '/uploads': { target: 'http://127.0.0.1:8787', changeOrigin: true },
    },
  },
  build: {
    // 现代 Chromium / WebView 环境；同时避免 esbuild 在部分 Windows 环境进行 chunk 级转译。
    target: 'esnext',
    minify: 'terser',
    sourcemap: false,
    chunkSizeWarningLimit: 2500,
  },
  worker: {
    format: 'es',
  },
});
