import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const pub = resolve(__dirname, '../public');

describe('ana ekrana eklenebilir uygulama (PWA)', () => {
  const manifest = JSON.parse(readFileSync(resolve(pub, 'manifest.webmanifest'), 'utf8'));

  it('manifest tam ekran açılır ve personel ekranından başlar', () => {
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toMatch(/^\/m/);
    expect(manifest.lang).toBe('tr');
  });

  it('192 ve 512 piksellik simgeler ve maskelenebilir simge var', () => {
    const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(manifest.icons.some((i: { purpose?: string }) => i.purpose?.includes('maskable'))).toBe(true);
    for (const icon of manifest.icons) expect(existsSync(resolve(pub, icon.src.replace(/^\//, '')))).toBe(true);
  });

  it('hizmet çalışanı API isteklerini önbelleğe almaz', () => {
    const sw = readFileSync(resolve(pub, 'sw.js'), 'utf8');
    expect(sw).toContain("url.pathname.startsWith('/api/')) return;");
  });
});
