import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  // A relative asset base lets this application be safely hosted beneath a
  // reverse-proxy path (for example /ohc-admin/) without affecting local development.
  base: process.env.OHC_PUBLIC_BASE || '/',
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('../../packages/ui/src', import.meta.url)) } },
  server: { proxy: { '/api': process.env.OHC_API_TARGET || 'http://127.0.0.1:8000' } },
});
