import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const basePath = (process.env.ROAMTAB_BASE_PATH ?? '/').replace(/\/?$/, '/');

export default defineConfig({
  base: basePath,
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_API_TARGET ?? 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
});
