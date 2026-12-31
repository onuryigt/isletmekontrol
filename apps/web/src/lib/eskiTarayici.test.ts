/** Eski iPad ve Mac'lerde (Safari 16.4 öncesi) geriye bakan düzenli ifade dosyayı hiç yükletmez: ekran bütünüyle açılmaz. */
import { expect, it } from 'vitest';

const files = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

it('yayın kodunda geriye bakan düzenli ifade yok', () => {
  expect(Object.keys(files).length).toBeGreaterThan(500);
  expect(Object.entries(files).filter(([, code]) => /\(\?<[=!]/.test(code)).map(([name]) => name)).toEqual([]);
});
