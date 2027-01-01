import { arrivalOf, habitOf, overdueDays, runsOutOn } from './delivery-risk';

const o = (orderDate: string, expectedDate: string | null, receivedDate: string) => ({ orderDate, expectedDate, receivedDate });

describe('teslimden önce biten ürün', () => {
  it('alışkanlık en az üç teslimle söylenir; erken gelen gecikme sayılmaz', () => {
    expect(habitOf([o('2027-03-01', '2027-03-02', '2027-03-05'), o('2027-03-08', '2027-03-09', '2027-03-12')])).toBeNull();
    expect(habitOf([o('2027-03-01', '2027-03-03', '2027-03-02'), o('2027-03-08', '2027-03-09', '2027-03-11'), o('2027-03-15', '2027-03-16', '2027-03-19')])).toEqual({ timed: 3, late: 2, delayDays: 2, leadDays: 3 });
    // Günü yazılmamış siparişler yalnız teslim süresini verir.
    expect(habitOf([o('2027-03-01', null, '2027-03-05'), o('2027-03-08', null, '2027-03-12'), o('2027-03-15', '2027-03-16', '2027-03-19')])).toEqual({ timed: 0, late: 0, delayDays: 0, leadDays: 4 });
  });

  it('gelecek gün takvim ve gecikmeden, takvim yoksa geçmiş teslim süresinden bulunur', () => {
    const habit = { timed: 3, late: 2, delayDays: 2, leadDays: 4 };
    // 2027-03-01 pazartesi; tedarikçi perşembe getirir.
    expect(arrivalOf('2027-03-01', { weekdays: [4], leadDays: 1 }, null)).toBe('2027-03-04');
    expect(arrivalOf('2027-03-01', { weekdays: [4], leadDays: 1 }, habit)).toBe('2027-03-06');
    expect(arrivalOf('2027-03-01', null, habit)).toBe('2027-03-05');
    expect(arrivalOf('2027-03-01', null, null)).toBeNull();
  });

  it('biten gün: o güne kadar gelen mal eklenir, teslim günü kullanılabilir', () => {
    const out = (stock: number, arrivals: { day: string; quantity: number }[] = [], until = '2027-03-05') => runsOutOn('2027-03-01', until, stock, 4, arrivals);
    expect(out(10)).toBe('2027-03-03');
    expect(out(16)).toBeNull();
    expect(out(10, [{ day: '2027-03-03', quantity: 6 }])).toBeNull();
    expect(out(10, [{ day: '2027-03-04', quantity: 60 }])).toBe('2027-03-03');
    expect(out(-3)).toBe('2027-03-01');
    expect(runsOutOn('2027-03-01', '2027-03-05', 0, 0, [])).toBeNull();
  });
});

describe('gecikmiş sipariş', () => {
  const habit = (leadDays: number | null) => ({ timed: 3, late: 0, delayDays: 0, leadDays });

  it('günü geçince gecikmiştir; o gün ve öncesi değildir', () => {
    expect(overdueDays({ orderDate: '2026-12-01', expectedDate: '2026-12-08' }, null, '2026-12-10')).toBe(2);
    expect(overdueDays({ orderDate: '2026-12-01', expectedDate: '2026-12-10' }, null, '2026-12-10')).toBeNull();
  });

  it('günü yazılmamışsa tedarikçinin süresi, bilinmiyorsa bir hafta beklenir', () => {
    const o = { orderDate: '2026-12-01', expectedDate: null };
    expect(overdueDays(o, null, '2026-12-08')).toBeNull();
    expect(overdueDays(o, null, '2026-12-09')).toBe(1);
    expect(overdueDays(o, habit(3), '2026-12-06')).toBe(2);
    // Aynı gün getiren tedarikçinin siparişi verildiği gün gecikmiş sayılmaz.
    expect(overdueDays(o, habit(0), '2026-12-01')).toBeNull();
  });
});
