import { cleanBarcodes, I18N_LANGS, mergeI18n, ean13CheckDigit, i18nOf, imageKeyFor, imageUrlOf, internalBarcode, shortBarcode, isValidEan13, normalizeI18n, priceCellToKurus, taxCellToBp } from './catalog-extras';

describe('POS-1b katalog yardımcıları', () => {
  describe('çok dilli ad', () => {
    it('boş metni siler, kırpar; dil kalmazsa null', () => {
      expect(normalizeI18n({ en: '  Latte ', ru: '' })).toEqual({ en: 'Latte' });
      expect(normalizeI18n({ en: ' ' })).toBeNull();
      expect(normalizeI18n(null)).toBeNull();
    });
    it('bilinmeyen dil ve çok uzun ad hata', () => {
      expect(() => normalizeI18n({ xx: 'Kaffee' })).toThrow('Desteklenmeyen dil');
      expect(() => normalizeI18n({ en: 'x'.repeat(121) })).toThrow('120');
      expect(() => normalizeI18n(['en'])).toThrow();
    });
    it('Almanca, Fransızca ve Arapça ad kaydolur ve okunur', () => {
      expect(I18N_LANGS).toEqual(expect.arrayContaining(['de', 'fr', 'ar']));
      const names = { de: ' Tee ', fr: 'Thé', ar: 'شاي' };
      expect(normalizeI18n(names)).toEqual({ de: 'Tee', fr: 'Thé', ar: 'شاي' });
      expect(i18nOf(names)).toEqual(names);
    });
    it('İspanyolca ad kaydolur; bilmeyen ekranın göndermediği İspanyolca silinmez', () => {
      expect(normalizeI18n({ es: ' Té ' })).toEqual({ es: 'Té' });
      expect(mergeI18n({ en: 'Tea', es: 'Té' }, { en: 'Hot tea', de: 'Tee' })).toEqual({ en: 'Hot tea', de: 'Tee', es: 'Té' });
      expect(mergeI18n({ en: 'Tea', es: 'Té' }, { en: 'Tea', es: '' })).toEqual({ en: 'Tea' });
      expect(new Set(I18N_LANGS).size).toBe(I18N_LANGS.length);
    });
    it('eski ekranın göndermediği de, fr, ar silinmez; boş metin ve null siler', () => {
      const saved = { en: 'Tea', ru: 'Чай', de: 'Tee', fr: 'Thé', ar: 'شاي' };
      // Eski ekran yalnız bildiği dilleri gönderir; bildiği dilde tam liste kuralı değişmez.
      expect(mergeI18n(saved, { en: 'Hot tea' })).toEqual({ en: 'Hot tea', de: 'Tee', fr: 'Thé', ar: 'شاي' });
      expect(mergeI18n(saved, {})).toEqual({ de: 'Tee', fr: 'Thé', ar: 'شاي' });
      expect(mergeI18n(saved, { en: 'Tea', de: '', fr: null, ar: 'شاي ساخن' })).toEqual({ en: 'Tea', ar: 'شاي ساخن' });
      expect(mergeI18n(saved, null)).toBeNull();
      expect(mergeI18n(null, { en: '' })).toBeNull();
      expect(() => mergeI18n(saved, { xx: 'y' })).toThrow('Desteklenmeyen dil');
    });
    it('veritabanı değerini güvenle okur', () => {
      expect(i18nOf({ en: 'Tea', xx: 'y', ru: 5 })).toEqual({ en: 'Tea' });
      expect(i18nOf(null)).toEqual({});
    });
  });

  describe('barkod', () => {
    it('A·P-58/56 S dahil on karakter üretir, baştaki sıfırları korur', () => {
      expect(shortBarcode(() => 7)).toBe('S000000007');
      expect(shortBarcode(max => max - 1)).toBe('S999999999');
    });
    it('EAN-13 kontrol hanesi', () => {
      expect(ean13CheckDigit('400638133393')).toBe(1);
      expect(isValidEan13('4006381333931')).toBe(true);
      expect(isValidEan13('4006381333932')).toBe(false);
    });
    it('iç barkod 20 ile başlar, 13 hanedir, kontrol hanesi doğrudur', () => {
      for (let i = 0; i < 50; i++) {
        const b = internalBarcode();
        expect(b).toMatch(/^20\d{11}$/);
        expect(isValidEan13(b)).toBe(true);
      }
      expect(internalBarcode(() => 0)).toBe(`200000000000${ean13CheckDigit('200000000000')}`);
    });
    it('ek barkod listesini temizler', () => {
      expect(cleanBarcodes([' 123 ', '', '123', '456'])).toEqual(['123', '456']);
      expect(cleanBarcodes(undefined)).toEqual([]);
    });
  });

  describe('görsel anahtarı', () => {
    const acc = '11111111-1111-1111-1111-111111111111';
    const f = '22222222-2222-2222-2222-222222222222';
    it('yalnız UUID ve izinli uzantı', () => {
      expect(imageKeyFor(acc, f, 'webp')).toBe(`pos-items/${acc}/${f}.webp`);
      expect(() => imageKeyFor('../x', f, 'png')).toThrow();
      expect(() => imageKeyFor(acc, f, 'svg')).toThrow();
      expect(imageUrlOf(`pos-items/${acc}/${f}.png`)).toBe(`/pos/images/${acc}/${f}.png`);
      expect(imageUrlOf(null)).toBeNull();
    });
  });

  describe('Excel hücreleri', () => {
    it('fiyat biçimleri', () => {
      expect(priceCellToKurus('45,50')).toBe(4550);
      expect(priceCellToKurus('45.5')).toBe(4550);
      expect(priceCellToKurus('1.250,00')).toBe(125000);
      expect(priceCellToKurus('1,250.75')).toBe(125075);
      expect(priceCellToKurus('1.250')).toBe(125000);
      expect(priceCellToKurus('₺ 12')).toBe(1200);
      expect(priceCellToKurus(12.345)).toBe(1235);
      expect(priceCellToKurus(null)).toBeUndefined();
      expect(priceCellToKurus('  ')).toBeUndefined();
      expect(priceCellToKurus('abc')).toBeNull();
      expect(priceCellToKurus('-5')).toBeNull();
      expect(priceCellToKurus('1,234')).toBeNull();
    });
    it('KDV biçimleri', () => {
      expect(taxCellToBp('10')).toBe(1000);
      expect(taxCellToBp('%20')).toBe(2000);
      expect(taxCellToBp('1')).toBe(100);
      expect(taxCellToBp(0.1)).toBe(1000);
      expect(taxCellToBp(0)).toBe(0);
      expect(taxCellToBp('x')).toBeNull();
      expect(taxCellToBp('150')).toBeNull();
      expect(taxCellToBp(undefined)).toBeUndefined();
    });
  });
});
