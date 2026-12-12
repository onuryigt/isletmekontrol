/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Geliştirmede API'ye /api üzerinden gidilir (aynı köken, CORS gerekmez).
// Üretimde de ters vekil /api yolunu API'ye yönlendirir.
const apiTarget = process.env.API_URL ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [react()],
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
    // Form ağırlıklı jsdom testleri paralel yükte 5 sn'yi aşabiliyor; CI makinesi daha yavaş.
    testTimeout: 15_000,
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
});
