import { EntryRow, usualBySupplier, usualRanges } from './entry-usual';

const row = (day: number, productId: string, quantity: number, over: Partial<EntryRow> = {}): EntryRow => ({ day: `2026-12-${String(day).padStart(2, '0')}`, supplier: 'Güven Toptan', productId, unitId: 'kg', quantity, base: quantity * 1000, ...over });

describe('girişte alışılmış mal', () => {
  it('miktar ortadaki gerçek değerdir; aynı günün satırları toplanır, uç değer bozmaz', () => {
    const [s] = usualBySupplier([row(1, 'un', 10), row(3, 'un', 4), row(3, 'un', 6), row(5, 'un', 100), row(5, 'tuz', 1)]);
    expect(s).toMatchObject({ name: 'Güven Toptan', deliveries: 3, lastDay: '2026-12-05' });
    expect(s.items).toEqual([{ productId: 'un', seen: 3, unitId: 'kg', quantity: 10, lastDay: '2026-12-05' }]);
  });

  it('adın büyük küçük harfi ve boşluğu tedarikçiyi bölmez; adsız giriş sayılmaz', () => {
    const list = usualBySupplier([row(1, 'un', 5, { supplier: 'GÜVEN  İNCİ' }), row(2, 'un', 5, { supplier: ' Güven inci ' }), row(1, 'tuz', 5, { supplier: null }), row(2, 'tuz', 5, { supplier: ' ' })]);
    expect(list.map((s) => [s.name, s.items.length])).toEqual([['Güven inci', 1]]);
  });

  it('sık birim önerilir; seyrek ve bırakılmış ürün çıkmaz', () => {
    const rows = [row(1, 'eski', 5), row(2, 'eski', 5), ...[11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map((d) => row(d, 'un', d === 11 ? 5000 : 5, d === 11 ? { unitId: 'g' } : {})), row(11, 'seyrek', 1), row(12, 'seyrek', 1)];
    const [s] = usualBySupplier(rows);
    expect(s.items).toEqual([expect.objectContaining({ productId: 'un', unitId: 'kg', quantity: 5, seen: 10 })]);
  });

  it('aralık en az dört günden çıkar', () => {
    const rows = [1, 2, 3, 4].map((d) => row(d, 'un', d * 5, { supplier: null }));
    expect(usualRanges(rows)).toEqual([{ productId: 'un', low: 5000, high: 20000, count: 4 }]);
    expect(usualRanges(rows.slice(1))).toEqual([]);
  });
});
