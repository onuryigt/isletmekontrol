import { dec, UnitRef } from '../stock/stock';
import { PriceBook, priceCell, priceIn, rankOffers, SupplierPriceRow } from './supplier-prices';

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const row = (id: string, supplierId: string, unitPrice: number, from: string, to: string | null = null, unitId = 'kg'): SupplierPriceRow => ({ id, supplierId, productId: 'un', unitId, unitPrice: dec(unitPrice), validFrom: day(from), validTo: to ? day(to) : null });
const units = new Map<string, UnitRef>([
  ['kg', { family: 'WEIGHT', ratio: 1000 }],
  ['g', { family: 'WEIGHT', ratio: 1 }],
  ['cuval', { family: 'WEIGHT', ratio: 25_000 }],
  ['adet', { family: 'PIECE', ratio: 1 }],
]);

describe('tedarikçi fiyatı', () => {
  const book = new PriceBook([row('anlasma', 'a', 1000, '2027-01-01'), row('teklif', 'a', 900, '2027-02-01', '2027-02-10'), row('b', 'b', 24_000, '2027-02-05', null, 'cuval')]);

  it('süreli teklif süresince geçerlidir, bitince önceki anlaşma geri gelir; uçlar dahildir', () => {
    const at = (d: string) => book.on('a', 'un', d)?.id ?? null;
    expect([at('2026-12-31'), at('2027-01-01'), at('2027-02-01'), at('2027-02-10'), at('2027-02-11')]).toEqual([null, 'anlasma', 'teklif', 'teklif', 'anlasma']);
  });

  it('tedarikçi başına bir teklif verir, ortak birime çevirip sıralar', () => {
    const offers = rankOffers(book.offers('un', '2027-02-06').map((o) => ({ supplierId: o.supplierId, basePrice: priceIn(o, units, 'kg') })));
    expect(offers).toEqual([
      { supplierId: 'a', basePrice: 900, best: true, diffPct: 0 },
      { supplierId: 'b', basePrice: 960, best: false, diffPct: 6.7 },
    ]);
  });

  it('birimi çevrilemeyen teklif sona düşer ve en ucuz sayılmaz; eşit en ucuzların ikisi de işaretlenir', () => {
    expect(priceIn(row('x', 'c', 5, '2027-01-01', null, 'adet'), units, 'kg')).toBeNull();
    const offers = rankOffers([
      { supplierId: 'c', basePrice: null },
      { supplierId: 'a', basePrice: dec(10) },
      { supplierId: 'b', basePrice: dec(10) },
    ]);
    expect(offers.map((o) => [o.supplierId, o.best])).toEqual([['a', true], ['b', true], ['c', false]]);
  });
});

describe('dosyadaki fiyat hücresi', () => {
  it.each([
    ['21,50', 2150],
    ['1.250', 125000],
    ['1.250,75 TL', 125075],
    ['₺ 12.5', 1250],
    ['0,0225', 2.25],
    [96, 9600],
  ])('%s kuruşa çevrilir', (cell, kurus) => expect(Number(priceCell(cell))).toBe(kurus));
  it('boş hücre fiyat yok, geçersiz olan hata demektir', () => {
    expect(priceCell('')).toBeNull();
    for (const bad of ['abc', '-5', 0, '0']) expect(priceCell(bad)).toBe('invalid');
  });
});
