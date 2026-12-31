import { addDays } from '../common/clock';
import { breakEvenOf, movedToFixed, costBehaviorOf } from './break-even';

/** 1 Haziran'dan geriye dört hafta ve haziranın ilk günleri; hafta sonu iki kat. */
const flat = (today: string, amount = 10_000) => {
  const m = new Map<string, number>();
  for (let d = '2026-05-01'; d < today; d = addDays(d, 1)) m.set(d, [0, 6].includes(new Date(d).getUTCDay()) ? amount * 2 : amount);
  return m;
};
const input = (today: string, over = {}) => ({ monthEnd: '2026-06-30', today, revenue: flat(today), basisRevenue: 1_000_000, basisVariable: 400_000, fixed: 120_000, ...over });

describe('başabaş ciro', () => {
  it('gereken ciro, sabit yükü cirodan kalan paya böler', () => {
    const b = breakEvenOf(input('2026-06-01'))!;
    expect(b).toMatchObject({ variablePct: 40, breakEven: 200_000, daysLeft: 30, reached: false });
    expect(b.perDay).toBe(Math.ceil(200_000 / 30));
    // Haziran 2026: 22 iş günü, 8 hafta sonu günü.
    expect(b.projected).toEqual({ revenue: 380_000, profit: 228_000 - 120_000 });
    // 1-5 Haziran 50.000, 6-7 40.000, 8-12 50.000, 13-14 40.000: 180.000; 15 ve 16 Haziran'da tamamlanır.
    expect(b.day).toBe('2026-06-16');
  });

  it('masraf çıktıysa gün gerçektir ve günlük ihtiyaç sıfırdır', () => {
    const b = breakEvenOf(input('2026-06-20'))!;
    expect(b).toMatchObject({ day: '2026-06-16', reached: true, perDay: 0, daysLeft: 11 });
  });

  it('bugünün cirosu masrafı çıkardıysa çıkmış sayılır; çıkaracağı tahmin ediliyorsa sayılmaz', () => {
    const today = '2026-06-16';
    expect(breakEvenOf(input(today, { revenue: flat(today).set(today, 10_000) }))).toMatchObject({ day: today, reached: true });
    expect(breakEvenOf(input(today, { revenue: flat(today).set(today, 9_000) }))).toMatchObject({ day: today, reached: false, daysLeft: 15, perDay: Math.ceil(10_000 / 15) });
  });

  it('bu gidişle çıkmıyorsa gün boştur, ay sonu eksidir', () => {
    const b = breakEvenOf(input('2026-06-10', { fixed: 600_000 }))!;
    expect(b.day).toBeNull();
    expect(b.projected.profit).toBe(228_000 - 600_000);
  });

  it('gider cirodan çoksa gereken ciro yoktur', () => {
    expect(breakEvenOf(input('2026-06-10', { basisVariable: 1_000_000 }))).toBeNull();
    expect(breakEvenOf(input('2026-06-10', { basisVariable: 1_300_000 }))).toBeNull();
  });

  it('ayın son gününde de bölünür', () => {
    expect(breakEvenOf(input('2026-06-30', { fixed: 600_000 }))!.daysLeft).toBe(1);
  });

  it('seçilen davranış varsayılanı geçer', () => {
    expect(costBehaviorOf({ systemKey: 'RENT', costBehavior: null })).toBe('FIXED');
    expect(costBehaviorOf({ systemKey: 'SUPPLIES', costBehavior: null })).toBe('VARIABLE');
    expect(costBehaviorOf({ systemKey: null, costBehavior: null })).toBe('VARIABLE');
    expect(costBehaviorOf({ systemKey: 'RENT', costBehavior: 'IGNORE' })).toBe('IGNORE');
  });

  it('yeni açılan yerin satışsız günleri ortalamayı düşürmez', () => {
    const revenue = new Map<string, number>();
    for (let d = '2026-06-05'; d < '2026-06-16'; d = addDays(d, 1)) revenue.set(d, 10_000);
    const b = breakEvenOf(input('2026-06-16', { revenue }))!;
    expect(b.pace).toBe(10_000);
    expect(b.projected.revenue).toBe(110_000 + 15 * 10_000);
  });

  it('sabit maliyete geçen eski elle gider yalnız önceki aylardan, aynı şube ve türden, en çok o tutar kadar düşülür', () => {
    const e = (month: string, branchId: string, categoryId: string, amount: number) => ({ month, branchId, categoryId, amount });
    const { spent, moved } = movedToFixed(
      [e('2026-10', 'a', 'kira', 60), e('2026-11', 'a', 'kira', 50), e('2026-11', 'a', 'kira', 30), e('2026-11', 'b', 'kira', 40), e('2026-11', 'a', 'su', 5), e('2026-12', 'a', 'kira', 7)],
      [{ since: '2026-11', branchId: 'a', categoryId: 'su', amount: 5 }, { since: '2026-12', branchId: 'a', categoryId: 'kira', amount: 60 }],
    );
    expect([...moved]).toEqual([['2026-10', 60], ['2026-11', 60]]);
    expect(spent.get('2026-11')).toEqual(new Map([['kira', 60], ['su', 5]]));
    expect(spent.get('2026-12')!.get('kira')).toBe(7);
  });
});
