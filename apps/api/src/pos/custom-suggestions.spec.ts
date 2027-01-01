import { type CustomDay, customSuggestions } from './custom-suggestions';

const row = (name: string, day: number, over: Partial<CustomDay> = {}): CustomDay => ({ key: 'pos:custom:' + name.toLocaleLowerCase('tr'), name, day: `2027-03-${String(day).padStart(2, '0')}`, price: 5_000, taxRateBp: 1_000, sales: 2, ...over });

describe('elle yazılıp sık satılan ürünler', () => {
  it('en az beş satışta ve üç günde yazılan önerilir; en çok yazılan fiyat ve son yazılan ad gelir', () => {
    expect(customSuggestions([row('Limonata', 1), row('LİMONATA', 5, { price: 6_000, sales: 1 }), row('Limonata', 3), row('Pasta', 1, { sales: 9 }), row('Pasta', 2), row('Çorba', 1, { sales: 1 }), row('Çorba', 2, { sales: 1 }), row('Çorba', 3, { sales: 1 })], []))
      .toEqual([{ name: 'LİMONATA', sales: 5, days: 3, lastDay: '2027-03-05', price: 5_000, minPrice: 5_000, maxPrice: 6_000, taxRateBp: 1_000, itemId: null }]);
  });

  it('menüye eklenen ürün düşer; eklendikten sonra da elle yazılıyorsa menüdeki ürünle gelir', () => {
    const sold = [1, 2, 3].map((d) => row('Limonata', d)), item = { id: 'x', name: ' limonata ', createdDay: '2027-03-03' };
    expect(customSuggestions(sold, [item])).toEqual([]);
    expect(customSuggestions([...sold, ...[4, 5, 6].map((d) => row('Limonata', d))], [item])).toMatchObject([{ sales: 6, days: 3, itemId: 'x' }]);
  });

  it('her seferinde başka yazılan fiyatta çoğunluk söylenmez', () => {
    expect(customSuggestions([row('Eski borç', 1, { price: 4_500 }), row('Eski borç', 2, { price: 90_000 }), row('Eski borç', 3, { price: 20_000 })], [])).toMatchObject([{ price: null, minPrice: 4_500, maxPrice: 90_000 }]);
  });

  it('adı düzeltilerek eklenen ürün öneriyi düşürür; eskiden beri menüde olan benzer ürün düşürmez', () => {
    const sold = [1, 2, 3].map((d) => row('ev limonatasi', d));
    for (const name of ['Ev Limonatası', 'Limonatasi']) expect(customSuggestions(sold, [{ id: 'x', name, createdDay: '2027-03-03' }])).toEqual([]);
    expect(customSuggestions(sold, [{ id: 'x', name: 'Ev limonata', createdDay: '2026-01-01' }, { id: 'y', name: 'Çay', createdDay: '2027-03-03' }])).toHaveLength(1);
  });
});
