import { describe, expect, it } from 'vitest';

import {
  applyPercent,
  bulkChanges,
  categoryTree,
  fitWithin,
  i18nPayload,
  kgText,
  localToIso,
  mappingProblem,
  mapPriceHeaders,
  multiplierText,
  nextHourLocal,
  parseKg,
  parseMultiplier,
  parsePercent,
  previewLineTotal,
  priceImportRows,
  quantityText,
} from './posCatalog';

describe('kg miktarı', () => {
  it('virgül, nokta, gram ve kg yazımını kabul eder; en çok 3 ondalık', () => {
    expect(parseKg('0,350')).toBe(0.35);
    expect(parseKg('0.35')).toBe(0.35);
    expect(parseKg('1,5 kg')).toBe(1.5);
    expect(parseKg('350 g')).toBe(0.35);
    expect(parseKg('350gr')).toBe(0.35);
    expect(parseKg(' 2 ')).toBe(2);
    expect(parseKg('0,3505')).toBeNull();
    expect(parseKg('0')).toBeNull();
    expect(parseKg('-1')).toBeNull();
    expect(parseKg('abc')).toBeNull();
    expect(parseKg('')).toBeNull();
    expect(parseKg('10000')).toBeNull();
    expect(parseKg('0,5 g')).toBeNull();
  });

  it('miktarı birimine göre gösterir', () => {
    expect(kgText(0.35)).toBe('0,350');
    expect(quantityText(0.35, 'KG')).toBe('0,350 kg');
    expect(quantityText(3, 'PIECE')).toBe('3');
    expect(quantityText(3, undefined)).toBe('3');
  });

  it('satır tutarı sunucudaki kuralla yuvarlanır (binde miktar, yarım kuruş yukarı)', () => {
    // 120,00 TL × 0,350 kg = 42,00 TL
    expect(previewLineTotal(12_000, 0.35)).toBe(4200);
    // 129,99 TL × 0,333 = 43,286… → 43,29
    expect(previewLineTotal(12_999, 0.333)).toBe(4329);
    // 0,005 × 1,00 TL = 0,5 kuruş → 1 kuruş (yarım yukarı)
    expect(previewLineTotal(100, 0.005)).toBe(1);
    expect(previewLineTotal(1500, 3)).toBe(4500);
  });

  it('toplu kalem çarpanı', () => {
    expect(parseMultiplier('3')).toBe(3);
    expect(parseMultiplier('0,250')).toBe(0.25);
    expect(parseMultiplier('9999')).toBe(9999);
    expect(parseMultiplier('10000')).toBeNull();
    expect(parseMultiplier('0')).toBeNull();
    expect(parseMultiplier('1,2345')).toBeNull();
    expect(multiplierText(3)).toBe('3 ×');
    expect(multiplierText(0.25)).toBe('0,250 ×');
  });
});

describe('toplu fiyat', () => {
  it('yüzde girişi', () => {
    expect(parsePercent('10')).toBe(10);
    expect(parsePercent('%10')).toBe(10);
    expect(parsePercent('-5')).toBe(-5);
    expect(parsePercent('−5')).toBe(-5);
    expect(parsePercent('2,5')).toBe(2.5);
    expect(parsePercent('abc')).toBeNull();
    expect(parsePercent('-95')).toBeNull();
  });

  it('%10 artırıp 0,50 TL\'ye yuvarlar; azaltırken sıfıra düşmez', () => {
    expect(applyPercent(4500, 10, 50)).toBe(4950);
    expect(applyPercent(4580, 10, 50)).toBe(5050); // 50,38 → 50,50
    expect(applyPercent(4520, 10, 1)).toBe(4972);
    expect(applyPercent(8500, 10, 100)).toBe(9400); // 93,50 → 94
    expect(applyPercent(1000, -5, 10)).toBe(950);
    expect(applyPercent(20, -50, 50)).toBe(50);
    expect(applyPercent(0, 10, 50)).toBe(0);
  });

  it('yalnız değişen alanları gönderir', () => {
    const items = [
      { id: 'a', price: 1000, taxRateBp: 1000 },
      { id: 'b', price: 2000, taxRateBp: 1000 },
      { id: 'c', price: 3000, taxRateBp: 1000 },
    ];
    const drafts = new Map([
      ['a', { price: 1100, taxRateBp: 1000 }],
      ['b', { price: 2000, taxRateBp: 2000 }],
      ['c', { price: null, taxRateBp: 1000 }],
    ]);
    expect(bulkChanges(items, drafts)).toEqual([
      { id: 'a', price: 1100 },
      { id: 'b', taxRateBp: 2000 },
    ]);
  });
});

describe('Excel ile fiyat', () => {
  it('dışa aktarılan başlıkları ve Türkçe varyantlarını tanır', () => {
    expect(mapPriceHeaders(['Kimlik', 'Kategori', 'Ürün', 'Kod', 'Barkod', 'Birim', 'Fiyat (TL)', 'KDV (%)'])).toEqual({ id: 0, category: 1, name: 2, code: 3, barcode: 4, unit: 5, price: 6, tax: 7 });
    expect(mapPriceHeaders(['ÜRÜN ADI', 'Satış fiyatı', 'KDV Oranı', 'Stok kodu', 'BARKOD'])).toEqual({ name: 0, price: 1, tax: 2, code: 3, barcode: 4 });
    expect(mapPriceHeaders(['urun', 'fiyat', null])).toEqual({ name: 0, price: 1 });
    expect(mappingProblem({ price: 1 })).toMatch(/ürünü bulacak/);
    expect(mappingProblem({ name: 0 })).toMatch(/Fiyat/);
    expect(mappingProblem({ name: 0, price: 1 })).toBeNull();
  });

  it('satırları dosyadaki satır numarasıyla çıkarır, boş satırı atlar', () => {
    const table = [
      ['Kimlik', 'Ürün', 'Fiyat (TL)', 'KDV (%)'],
      ['id-1', 'Latte', '95,50', 10],
      [null, null, null, null],
      [null, 'Çay', 15, '%10'],
    ];
    expect(priceImportRows(table, mapPriceHeaders(table[0]))).toEqual([
      { row: 2, id: 'id-1', name: 'Latte', price: '95,50', taxPercent: 10 },
      { row: 4, id: null, name: 'Çay', price: 15, taxPercent: '%10' },
    ]);
  });
});

describe('kategori ağacı, diller, görsel, tarih', () => {
  it('alt kategoriler üstlerinin altında sıralanır', () => {
    const cats = [
      { id: 'b', parentId: null, sortOrder: 1 },
      { id: 'a', parentId: null, sortOrder: 0 },
      { id: 'a2', parentId: 'a', sortOrder: 2 },
      { id: 'a1', parentId: 'a', sortOrder: 1 },
      { id: 'x', parentId: 'yok', sortOrder: 5 },
    ];
    expect(categoryTree(cats).map((n) => `${n.depth}${n.category.id}`)).toEqual(['0a', '1a1', '1a2', '0b', '0x']);
  });

  it('dil adları: değişmediyse null, boşaltılan dil "" ile silinir', () => {
    expect(i18nPayload({ en: 'Tea' }, { en: 'Tea' })).toBeNull();
    expect(i18nPayload({ en: 'Tea ', ru: 'Чай' }, { en: 'Tea' })).toEqual({ en: 'Tea', ru: 'Чай' });
    expect(i18nPayload({ en: '' }, { en: 'Tea' })).toEqual({ en: '' });
    // Almanca, Fransızca ve Arapça da kaydolur; boşaltılan dil boş metinle silinir.
    expect(i18nPayload({ de: 'Tee', ar: 'شاي' }, { fr: 'Thé', en: 'Tea' })).toEqual({ en: '', de: 'Tee', fr: '', ar: 'شاي' });
  });

  it('görsel en uzun kenarı 800 pikseli geçmez', () => {
    expect(fitWithin(1600, 1200)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(600, 1200)).toEqual({ width: 400, height: 800 });
    expect(fitWithin(300, 200)).toEqual({ width: 300, height: 200 });
  });

  it('tarih-saat girişi ISO olur; sonraki tam saat önerilir', () => {
    expect(localToIso('2026-12-20T09:00')).toBe(new Date(2026, 11, 20, 9, 0).toISOString());
    expect(localToIso('20.12.2026')).toBeNull();
    expect(nextHourLocal(new Date(2026, 11, 13, 10, 25))).toBe('2026-12-13T11:00');
  });
});

it('belirsiz çarpan otomatik olarak ondalığa dönüşmez', () => {
  for (const text of ['1.500', ' 001.500 ', '12.750', '1.000', '1.234.567']) expect(parseMultiplier(text)).toBeNull();
  expect(parseMultiplier('0.250')).toBe(0.25);
  expect(parseMultiplier('1.50')).toBe(1.5);
  expect(parseMultiplier('1,500')).toBe(1.5);
  expect(parseMultiplier('1500')).toBe(1500);
});

it('kilogramda belirsiz binlik ayırıcı ile satmaz, gram ve virgülle girilen kesin değerleri korur', () => {
  expect(parseKg('1.500')).toBeNull();
  expect(parseKg('2.350 kg')).toBeNull();
  expect(parseKg('1500 g')).toBe(1.5);
  expect(parseKg('0.250')).toBe(0.25);
  expect(parseKg('2,350 kg')).toBe(2.35);
  expect(parseKg('1500')).toBe(1500);
});
