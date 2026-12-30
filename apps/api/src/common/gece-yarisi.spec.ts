/** Gün dönümünde başlayacak deneme dosyası bekletilir: test/gece-yarisi.js; jest.config.js her veritabanı dosyasından önce çağırır. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const { bekleme } = jest.requireActual('../../test/gece-yarisi.js') as { bekleme: (now: number) => number };
const at = (hms: string) => bekleme(Date.parse(`2026-12-29T${hms}Z`));

describe('gün dönümü beklemesi', () => {
  it('günün geri kalanında beklenmez', () => {
    for (const t of ['00:00:00', '12:00:00', '20:55:59', '21:05:05', '23:59:59']) expect(at(t)).toBe(0);
  });

  it('gece yarısına az kala ve hemen ardından, geçiş bitene kadar beklenir', () => {
    expect(at('20:56:00')).toBe((4 * 60 + 5 * 60 + 5) * 1000);
    expect(at('20:59:59')).toBe((1 + 5 * 60 + 5) * 1000);
    expect(at('21:00:00')).toBe((5 * 60 + 5) * 1000);
    expect(at('21:05:04')).toBe(1000);
  });

  it('uzun dosyalar da aralığa sığar; sığmayan tek dosya bilinir', () => {
    const times = Object.entries(JSON.parse(readFileSync(join(__dirname, '../../test/sureler.json'), 'utf8')) as Record<string, number>);
    expect(times.length).toBeGreaterThan(100);
    expect(times.filter(([, s]) => s >= 4 * 60).map(([file]) => file)).toEqual(['demo-seed-yeniden.e2e-spec.ts']);
  });
});
