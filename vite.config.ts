import { defineConfig } from 'vite';

/**
 * 开发态把 /ws 与 /healthz 反代到服务端，与 nginx 在生产里做的同一件事对齐：
 * 客户端算 WS 地址用的是"页面同源"（见 connection.ts 的 resolveServerUrl），
 * 所以不配这条代理，浏览器就会去连 vite 自己的端口，永远连不上。
 * 同源还顺带解决了手机访问：页面从 192.168.31.106:6002 打开，ws 也打到那个地址，
 * 由 dev server 转发到本机 6010 的服务端。
 */
const API_ORIGIN = process.env.ECO_API_ORIGIN ?? 'http://127.0.0.1:6010';

export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 6001,
    strictPort: true,
    allowedHosts: true,
    proxy: {
      '/ws': { target: API_ORIGIN, ws: true, changeOrigin: true },
      '/healthz': { target: API_ORIGIN, changeOrigin: true }
    }
  },
  preview: {
    host: '0.0.0.0',
    port: 6001,
    strictPort: true,
    allowedHosts: true
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: true,
    chunkSizeWarningLimit: 2048
  }
});
