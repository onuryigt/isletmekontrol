import { basketBasis } from './overview.service';
import { effectiveSettings, normalizePartial } from '../pos/settings';

describe('ortalama sepet tabanı', () => {
  it('ayar kapalıyken bütün satışlarla hesaplar', () => {
    expect(basketBasis(10_000, 4, 9_000, 2, false)).toEqual({ basketGross: 10_000, basketReceipts: 4, avgBasket: 2_500 });
  });
  it('ayar açıkken cari ve tamamı ikram adisyonları dışarıda bırakır', () => {
    expect(basketBasis(10_000, 4, 9_000, 2, true)).toEqual({ basketGross: 9_000, basketReceipts: 2, avgBasket: 4_500 });
  });
  it('dışarıda kalınca hiç adisyon yoksa ortalama sıfırdır', () => {
    expect(basketBasis(0, 3, 0, 0, true).avgBasket).toBe(0);
  });
  it('anahtar yalnız işletme katmanında geçerlidir', () => {
    expect(normalizePartial({ averageExcludesAccountAndTreat: true })).toEqual({ averageExcludesAccountAndTreat: true });
    expect(() => normalizePartial({ averageExcludesAccountAndTreat: 'evet' })).toThrow();
    expect(effectiveSettings({ profile: { averageExcludesAccountAndTreat: true } }).values.averageExcludesAccountAndTreat).toBe(false);
    expect(effectiveSettings({ business: { averageExcludesAccountAndTreat: true } }).values.averageExcludesAccountAndTreat).toBe(true);
  });
});
