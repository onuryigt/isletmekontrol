import { expect, it } from 'vitest';

import { pngScale } from './chartExport';

it('grafik resmi iki kat çizilir; çok uzun grafik tarayıcının sınırına sığar', () => {
  expect(pngScale(900, 320)).toBe(2);
  for (const [w, h] of [[20_000, 320], [320, 30_000], [9_000, 9_000]] as const) {
    const s = pngScale(w, h);
    expect(Math.max(w, h) * s).toBeLessThanOrEqual(16_384.01);
    expect(w * h * s * s).toBeLessThanOrEqual(16_777_217);
    expect(s).toBeGreaterThan(0);
  }
});
