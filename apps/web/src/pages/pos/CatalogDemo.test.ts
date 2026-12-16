import { afterEach, describe, expect, it, vi } from 'vitest';
import { demoImagePosition } from './CatalogPane';

describe('demo katalog görselleri', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('yalnız demo modunda tanınan ürünler için doğru hücreyi seçer', () => {
    vi.stubEnv('VITE_POS_DEMO', '0');
    expect(demoImagePosition('Çay')).toBeUndefined();
    vi.stubEnv('VITE_POS_DEMO', '1');
    expect(demoImagePosition('Çay')).toBe('0% 0%');
    expect(demoImagePosition('Izgara köfte')).toBe('100% 0%');
    expect(demoImagePosition('Sütlaç')).toBe('100% 100%');
    expect(demoImagePosition('Başka ürün')).toBeUndefined();
  });
});
