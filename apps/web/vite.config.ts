/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

import { roofManifests } from './roofManifests';

// Geliştirmede API'ye /api üzerinden gidilir (aynı köken, CORS gerekmez).
// Üretimde de ters vekil /api yolunu API'ye yönlendirir.
const apiTarget = process.env.API_URL ?? 'http://localhost:3000';

// D1-3: satış ekranındaki sürüm etiketi (paket sürümü + derleme günü).
const appVersion = `${(JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version} · ${new Date().toISOString().slice(0, 10)}`;

export default defineConfig({
  plugins: [react(), roofManifests()],
  define: { __APP_VERSION__: JSON.stringify(appVersion) },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, '') },
    },
  },
  preview: {
    port: 4173,
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, '') },
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Kütüphaneler ayrı dosyada: uygulama güncellenince tarayıcı önbellekteki kütüphaneleri yeniden indirmez.
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom', '@tanstack/react-query', '@mui/material', '@emotion/react', '@emotion/styled'],
        },
      },
    },
  },
  test: {
    // Üç CI çalıştırıcısı aynı sanal makinenin çekirdeklerini görüyor. Her parçanın
    // ayrı ayrı tüm çekirdekleri kullanması, jsdom testlerinde zaman aşımına yol açıyor.
    ...(process.env.CI === 'true' ? { minWorkers: 1, maxWorkers: 2 } : {}),
    testTimeout: process.env.CI === 'true' ? 30_000 : 15_000,
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
});
