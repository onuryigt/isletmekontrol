import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchPath } from 'react-router-dom';
import { expect, it } from 'vitest';

const src = dirname(fileURLToPath(import.meta.url));
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /(?<!\.test|\.spec)\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));

/** Bildirim, onay ve yardımcı yanıtlarındaki adres, olmayan bir sayfayı açmamalı. */
it('sunucunun ve ekranların yazdığı her panel ve personel adresi bir sayfaya gider', () => {
  const routes = files(src).filter((f) => /routes\.tsx$/i.test(f)).map((f) => readFileSync(f, 'utf8')).join('\n');
  const paths = [...routes.matchAll(/<Route\s[^>]*?path="([^"]+)"|\bpath: '([^']+)'/g)]
    .map((m) => m[1] ?? m[2]).filter((p) => !p.endsWith('*')).map((p) => (p.startsWith('/') ? p : '/panel/' + p));
  const missing = new Set<string>();
  for (const f of [...files(src), ...files(join(src, '../../api/src'))]) {
    for (const m of readFileSync(f, 'utf8').matchAll(/['"`](\/(?:panel|m)(?:\/[a-z0-9-]+)+)(?=['"`?#])/g)) {
      if (!paths.some((p) => matchPath(p, m[1]))) missing.add(m[1]);
    }
  }
  expect([...missing]).toEqual([]);
});
