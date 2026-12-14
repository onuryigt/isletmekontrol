/** Y-16: satış ekranında üçüncü taraf betik yok güvencesi (üretimde Caddy başlığı). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../../../../..');
const caddy = readFileSync(resolve(root, 'deploy/Caddyfile'), 'utf8');
const html = readFileSync(resolve(root, 'apps/web/index.html'), 'utf8');

describe('satış ekranı CSP (Y-16)', () => {
  it('/satis yanıtında script-src yalnız kendi alanı', () => {
    expect(caddy).toMatch(/@pos path \/satis \/satis\/\*/);
    const m = /header @pos Content-Security-Policy "([^"]+)"/.exec(caddy);
    expect(m).not.toBeNull();
    const directives = Object.fromEntries(m![1].split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
    expect(directives['script-src']).toEqual(["'self'"]);
    expect(directives['object-src']).toEqual(["'none'"]);
    expect(directives['frame-ancestors']).toEqual(["'none'"]);
    // Başlık, uygulamanın sunulduğu (try_files) blokta.
    const block = caddy.slice(caddy.indexOf('handle {'));
    expect(block.indexOf('header @pos')).toBeGreaterThan(-1);
    expect(block.indexOf('header @pos')).toBeLessThan(block.indexOf('try_files'));
  });

  it('uygulama kabuğunda satır içi ya da başka alandan betik yok', () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts.length).toBeGreaterThan(0);
    for (const [, attrs, body] of scripts) {
      const src = /src="([^"]+)"/.exec(attrs)?.[1];
      expect(src, 'her betiğin kaynağı olmalı').toBeTruthy();
      expect(src!.startsWith('/')).toBe(true);
      expect(body.trim()).toBe('');
    }
  });
});
