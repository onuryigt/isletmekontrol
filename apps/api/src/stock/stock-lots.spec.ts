import { Prisma } from '@prisma/client';

import { autoLotNo, expiryState, normalizeLotNo, splitProportionally } from './stock-lots';

const d = (n: number | string) => new Prisma.Decimal(n);

describe('parti yardımcıları', () => {
  it('oransal dağıtım toplamı korur, son pay yuvarlama farkını alır', () => {
    const parts = splitProportionally(d(10), [d(1), d(1), d(1)]);
    expect(parts.map(Number)).toEqual([3.3333, 3.3333, 3.3334]);
    expect(parts.reduce((s, p) => s.add(p), d(0)).toString()).toBe('10');
    // Birim farkı: kaynakta 2000 ml + 1000 ml gitti, hedefte 3 L geldi.
    expect(splitProportionally(d(3), [d(2000), d(1000)]).map(Number)).toEqual([2, 1]);
    expect(splitProportionally(d(5), []).length).toBe(0);
  });

  it('son kullanma durumu gün farkına göre', () => {
    const today = new Date('2026-12-13T00:00:00Z');
    expect(expiryState(null, today, 7)).toBe('NONE');
    expect(expiryState(new Date('2026-12-12T00:00:00Z'), today, 7)).toBe('EXPIRED');
    expect(expiryState(new Date('2026-12-13T00:00:00Z'), today, 7)).toBe('SOON');
    expect(expiryState(new Date('2026-12-20T00:00:00Z'), today, 7)).toBe('SOON');
    expect(expiryState(new Date('2026-12-21T00:00:00Z'), today, 7)).toBe('OK');
  });

  it('parti numarası sadeleşir; otomatik numara giriş gününden', () => {
    expect(normalizeLotNo('  lot   ıi-7 ')).toBe('LOT Iİ-7');
    expect(autoLotNo(new Date('2026-12-13T00:00:00Z'), 2)).toBe('G20261213-2');
  });
});
