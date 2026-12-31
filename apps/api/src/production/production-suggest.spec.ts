import { addDays } from '../common/clock';
import { expectedUse, expiringUnused, productionNeed } from './production-suggest';

const TODAY = '2026-12-31'; // perşembe
const back = (n: number) => addDays(TODAY, -n);
const daily = (n: number, f: (i: number) => number) => new Map(Array.from({ length: n }, (_, i) => [back(i + 1), f(i + 1)]));

describe('üretim önerisi', () => {
  it('haftanın aynı günleri ortalanır; az izlenen günde bütün günler', () => {
    // Perşembeler 10, öteki günler 2.
    const used = daily(28, (i) => (i % 7 === 0 ? 10 : 2));
    expect(expectedUse(used, TODAY, 2)).toEqual([
      { day: TODAY, quantity: 10, basis: 4, sameWeekday: true },
      { day: '2027-01-01', quantity: 2, basis: 4, sameWeekday: true },
    ]);
    expect(expectedUse(daily(14, (i) => (i % 7 === 0 ? 10 : 2)), TODAY, 1)).toEqual([{ day: TODAY, quantity: 3.143, basis: 14, sameWeekday: false }]);
  });

  it('satışsız gün sıfır sayılır, ilk kullanımdan öncesi sayılmaz; az geçmişte sayı yok', () => {
    const used = new Map([[back(7), 6], [back(21), 6]]);
    expect(expectedUse(used, TODAY, 1)![0]).toMatchObject({ quantity: 4, basis: 3 });
    expect(expectedUse(new Map([[back(5), 6]]), TODAY, 1)).toBeNull();
    expect(expectedUse(new Map(), TODAY, 1)).toBeNull();
    // Bugünkü kullanım ortalamaya girmez.
    expect(expectedUse(new Map([[TODAY, 9]]), TODAY, 1)).toBeNull();
  });

  const day = (quantity: number) => ({ day: TODAY, quantity, basis: 4, sameWeekday: true });
  const need = (over: object = {}) => productionNeed({ expected: [day(10), day(8)], usedToday: 4, stock: 3, open: 0, yieldQuantity: 5, ...over });

  it('bugünün kalanı ve yarın; eksik tam sefere yuvarlanır', () => {
    expect(need()).toEqual({ need: 14, missing: 11, batches: 3, quantity: 15, today: true });
    expect(need({ stock: 6 })).toMatchObject({ missing: 8, batches: 2, today: false });
    expect(need({ open: 5 })).toMatchObject({ missing: 6, batches: 2, today: false });
    // Beklenenden çok gittiyse bugün eksiye düşmez.
    expect(need({ usedToday: 30 })).toMatchObject({ need: 8, missing: 5, batches: 1 });
    expect(need({ stock: -4 })).toMatchObject({ missing: 14 });
  });

  it('bugün bitecek mal yarının ihtiyacına sayılmaz; önce o kullanılır', () => {
    const use = [{ day: TODAY, quantity: 6 }, { day: '2027-01-01', quantity: 8 }];
    expect(expiringUnused([{ quantity: 10, last: TODAY }], use)).toBe(4);
    // Bugünün kullanımı önce son günü gelen partiden; kalan parti yarını bekler.
    expect(expiringUnused([{ quantity: 5, last: '2027-01-01' }, { quantity: 6, last: TODAY }], use)).toBe(0);
    // Aralığın son günü biten mal o gün kullanılabilir.
    expect(expiringUnused([{ quantity: 30, last: '2027-01-01' }], use)).toBe(0);
    expect(need({ stock: 14, expiring: 4 })).toMatchObject({ missing: 4, today: false });
  });

  it('yetiyorsa ya da fark gürültü kadarsa öneri yok', () => {
    expect(need({ stock: 14 })).toBeNull();
    expect(need({ stock: 13.5 })).toBeNull();
    expect(need({ expected: [day(0)], stock: 0 })).toBeNull();
  });
});
