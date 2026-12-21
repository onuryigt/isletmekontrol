import { nextBirthday, pulseCoverage, pulseLine } from './pano-home';

describe('anasayfa: stok nabzı satırı', () => {
  it('bilinen kalemlerin maliyetini toplar, bilinmeyeni kapsamadan düşer, stok dışı reçeteyi saymaz', () => {
    const line = pulseLine(
      'sale',
      [
        { key: 'a', name: 'Tost', quantity: 3, value: 15_000, revenue: 15_000, unitCost: 4_000 },
        { key: 'b', name: 'Kumru', quantity: 1, value: 8_000, revenue: 7_000, unitCost: null },
        { key: 'c', name: 'Servis', quantity: 1, value: 1_000, revenue: 1_000, unitCost: 'ignored' },
        { key: 'a', name: 'Tost', quantity: -1, value: -5_000, revenue: -5_000, unitCost: 4_000 },
      ],
      true,
      true,
    );
    expect(line).toEqual({ kind: 'sale', label: 'Satış', quantity: 4, value: 19_000, revenue: 18_000, cost: 8_000, items: 2, knownItems: 1, unknown: ['Kumru'] });
  });

  it('stok kapalıyken maliyet ve kapsama boş; zayi toplam maliyetle gelir', () => {
    expect(pulseLine('treat', [{ key: 'a', name: 'Çay', quantity: 2, value: 2_000, unitCost: null }], false)).toMatchObject({ cost: null, items: 0, knownItems: 0, unknown: [], revenue: null });
    const waste = pulseLine('waste', [
      { key: 's1', name: 'Süt', quantity: 2, value: null, totalCost: 8_000 },
      { key: 's2', name: 'Peynir', quantity: 1, value: null, totalCost: null },
    ], true);
    expect(waste).toMatchObject({ value: null, cost: 8_000, items: 2, knownItems: 1, unknown: ['Peynir'] });
  });

  it('birleşik kapsama: aynı kalem bir kez; bir satırda bilinmiyorsa bilinmiyor', () => {
    expect(
      pulseCoverage([
        { kind: 'sale', entries: [{ key: 'a', name: 'Tost', quantity: 1, value: 1, unitCost: 10 }, { key: 'b', name: 'Kumru', quantity: 1, value: 1, unitCost: null }] },
        { kind: 'treat', entries: [{ key: 'a', name: 'Tost', quantity: 1, value: 1, unitCost: 10 }, { key: 'c', name: 'Servis', quantity: 1, value: 1, unitCost: 'ignored' }] },
        { kind: 'waste', entries: [{ key: 's', name: 'Süt', quantity: 1, value: null, totalCost: 5 }] },
      ]),
    ).toEqual({ items: 3, known: 2 });
  });
});

describe('anasayfa: doğum günü', () => {
  it('bugün ve önümüzdeki 7 gün; yıl dönümü yılı geçer; yaş ve doğum yılı dönmez', () => {
    expect(nextBirthday('1990-12-21', '2026-12-21')).toEqual({ date: '2026-12-21', monthDay: '12-21', inDays: 0 });
    expect(nextBirthday('1990-12-27', '2026-12-21')).toEqual({ date: '2026-12-27', monthDay: '12-27', inDays: 6 });
    expect(nextBirthday('1990-12-28', '2026-12-21')).toBeNull();
    expect(nextBirthday('1985-01-02', '2026-12-28')).toEqual({ date: '2027-01-02', monthDay: '01-02', inDays: 5 });
    expect(nextBirthday('1990-12-20', '2026-12-21')).toBeNull();
  });
  it('29 Şubat artık olmayan yılda 28 Şubat sayılır', () => {
    expect(nextBirthday('2000-02-29', '2027-02-25')).toEqual({ date: '2027-02-28', monthDay: '02-28', inDays: 3 });
    expect(nextBirthday('2000-02-29', '2028-02-27')).toEqual({ date: '2028-02-29', monthDay: '02-29', inDays: 2 });
  });
});
