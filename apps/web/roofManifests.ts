import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

import { roofShortcuts } from './src/lib/roofShortcuts';

// Aynı simgeler ve renklerle her giriş için sabit, aynı kökenden sunulan bir dosya üret.
export function roofManifests(): Plugin {
  const { icons, background_color, theme_color } = JSON.parse(
    readFileSync(new URL('./public/manifest.webmanifest', import.meta.url), 'utf8'),
  );
  const files = new Map(Object.entries(roofShortcuts).map(([key, { name, start }]) => [
    '/roof-' + key + '.webmanifest',
    JSON.stringify({
      name, short_name: name, lang: 'tr', start_url: start, display: 'standalone',
      // HQ ve Team için /giris de uygulamada açılır. Kasa diğer ekranların bağlantılarını üstlenmez.
      scope: start === '/panel' ? '/' : start.split('?')[0],
      orientation: 'any', icons, background_color, theme_color,
    }),
  ]));
  return {
    name: 'roof-manifests',
    generateBundle() {
      for (const [path, source] of files) this.emitFile({ type: 'asset', fileName: path.slice(1), source });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const json = files.get(req.url?.split('?')[0] ?? '');
        if (!json) return next();
        res.setHeader('Content-Type', 'application/manifest+json');
        res.end(json);
      });
    },
  };
}
