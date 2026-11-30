import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 纯前端静态应用：构建产物可由任意静态服务器 / Nginx 容器托管
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
  },
});
