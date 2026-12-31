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

const VENDOR = /\/node_modules\/(?:react|react-dom|scheduler|react-is|react-router|react-router-dom|react-transition-group|@tanstack\/(?:react-query|query-core)|@mui\/(?!icons-material|lab|x-)[\w-]+|@emotion\/[\w-]+|@popperjs\/core|stylis)\//;

/**
 * Kütüphaneler ayrı dosyada: uygulama güncellenince tarayıcı önbellekteki kütüphaneleri yeniden indirmez.
 * Simgeler de tek dosyada: her biri 0,3 KB'lık ayrı dosya olunca bir panel sayfası yüzden çok dosya indiriyordu.
 * Giriş sayfasının (tanıtım sitesi) doğrudan kullandığı simgeler kendi dosyasında kalır, site hepsini indirmez.
 */
function chunkOf(id: string, { getModuleInfo }: { getModuleInfo(id: string): { isEntry: boolean; importers: readonly string[] } | null }) {
  if (VENDOR.test(id)) return 'vendor';
  if (!id.includes('/@mui/icons-material/')) return undefined;
  const seen = new Set([id]);
  for (const at of seen) {
    const info = getModuleInfo(at);
    if (info?.isEntry) return undefined;
    info?.importers.forEach((x) => seen.add(x));
  }
  return 'icons';
}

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
        manualChunks: chunkOf,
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
