import { pathToFileURL } from 'node:url';

import { afterAll, describe, expect, it, vi } from 'vitest';

import { roofManifests } from '../../roofManifests';
import { roofShortcuts } from './roofShortcuts';

// Derleme eklentisi ortak simge dosyasını kendi yanından okur; tarayıcı ortamında o adres dosya adresi değildir.
vi.stubGlobal('URL', function URL() { return pathToFileURL('public/manifest.webmanifest'); });
afterAll(() => vi.unstubAllGlobals());

describe('ana ekran kısayol dosyaları', () => {
  it('üretilen dosyalar: her giriş kendi başlangıcını açar, başlangıç kapsamın içindedir, gizli bilgi taşımaz', () => {
    const files = new Map<string, Record<string, unknown>>();
    const plugin = roofManifests();
    const emit = plugin.generateBundle as unknown as (this: { emitFile(f: { fileName: string; source: string }): void }) => void;
    emit.call({ emitFile: (f) => void files.set(f.fileName, JSON.parse(f.source)) });
    expect([...files.keys()].sort()).toEqual(Object.keys(roofShortcuts).map((k) => `roof-${k}.webmanifest`).sort());
    for (const [key, { name, start }] of Object.entries(roofShortcuts)) {
      const m = files.get(`roof-${key}.webmanifest`)!;
      expect(m).toMatchObject({ name, start_url: start, display: 'standalone' });
      expect(start.startsWith(m.scope as string)).toBe(true);
      expect((m.icons as unknown[]).length).toBeGreaterThan(0);
    }
    for (const key of ['HQ', 'Team']) expect(files.get(`roof-${key}.webmanifest`)).toMatchObject({ start_url: '/panel', scope: '/' });
    expect(new Set([...files.values()].map((m) => m.name)).size).toBe(files.size);
  });
});
