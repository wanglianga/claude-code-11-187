import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 静态发布：产物为纯静态文件，可由 nginx / 任意静态服务器托管，不依赖自建应用服务。
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    target: 'es2020',
    cssCodeSplit: false,
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        // 单一主包，减少弱网下的请求与连接开销；React 运行时与业务代码同包。
        manualChunks: undefined,
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  server: {
    port: 5173,
    host: '0.0.0.0',
  },
  preview: {
    port: 4173,
    host: '0.0.0.0',
  },
});
