import { BranchDayWindow, costRatio, hourlyCost, laborByPersonDay, laborFor, PayRateIn, RateBook } from './cost';

const d = (s: string) => new Date(s);
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('personel maliyeti', () => {
  const rates: PayRateIn[] = [
    { membershipId: 'a', payType: 'HOURLY', amount: 15_000, monthlyHours: 225, effectiveFrom: day('2026-01-01') },
    { membershipId: 'a', payType: 'HOURLY', amount: 20_000, monthlyHours: 225, effectiveFrom: day('2026-12-10') },
    { membershipId: 'b', payType: 'MONTHLY', amount: 3_375_000, monthlyHours: 225, effectiveFrom: day('2026-06-01') },
  ];
  const book = new RateBook(rates);
  const window = { start: d('2026-12-09T21:00:00Z'), end: d('2026-12-10T21:00:00Z'), day: day('2026-12-10') };
  const now = d('2026-12-11T12:00:00Z');

  it('aylık ücret ayda çalışılan saate bölünür', () => {
    expect(hourlyCost({ payType: 'MONTHLY', amount: 3_375_000, monthlyHours: 225 })).toBe(15_000);
    expect(hourlyCost({ payType: 'HOURLY', amount: 12_345, monthlyHours: 1 })).toBe(12_345);
  });

  it('günde geçerli ücret o güne kadar başlayan en yeni ücrettir', () => {
    expect(book.on('a', day('2026-12-09'))!.amount).toBe(15_000);
    expect(book.on('a', day('2026-12-10'))!.amount).toBe(20_000);
    expect(book.on('b', day('2026-05-31'))).toBeNull();
    expect(book.on('x', day('2026-12-10'))).toBeNull();
  });

  it('giriş-çıkış süresini pencereyle keser, ücretsiz kişiyi ayrı sayar', () => {
    const fig = laborFor(
      window,
      [
        // 4 saat, saatlik 200 TL
        { membershipId: 'a', branchId: 'x', clockInAt: d('2026-12-10T06:00:00Z'), clockOutAt: d('2026-12-10T10:00:00Z') },
        // gece yarısını geçen kayıt: pencerede 2 saat (19:00–21:00 UTC), aylık → 150 TL/saat
        { membershipId: 'b', branchId: 'x', clockInAt: d('2026-12-10T19:00:00Z'), clockOutAt: d('2026-12-10T23:00:00Z') },
        // ücreti yok
        { membershipId: 'c', branchId: 'x', clockInAt: d('2026-12-10T08:00:00Z'), clockOutAt: d('2026-12-10T09:00:00Z') },
        // pencere dışında
        { membershipId: 'a', branchId: 'x', clockInAt: d('2026-12-09T10:00:00Z'), clockOutAt: d('2026-12-09T12:00:00Z') },
      ],
      [{ membershipId: 'a', branchId: 'x', startsAt: d('2026-12-10T06:00:00Z'), endsAt: d('2026-12-10T14:00:00Z') }],
      book,
      now,
    );
    expect(fig).toEqual({
      cost: 4 * 20_000 + 2 * 15_000,
      minutes: 4 * 60 + 2 * 60 + 60,
      plannedCost: 8 * 20_000,
      plannedMinutes: 8 * 60,
      openRecords: 0,
      missingRate: ['c'],
    });
  });

  it('açık kayıt şu ana kadar sayılır', () => {
    const today = { start: d('2026-12-10T21:00:00Z'), end: d('2026-12-11T21:00:00Z'), day: day('2026-12-11') };
    const fig = laborFor(today, [{ membershipId: 'a', branchId: 'x', clockInAt: d('2026-12-11T09:00:00Z'), clockOutAt: null }], [], book, now);
    expect(fig).toMatchObject({ minutes: 180, cost: 60_000, openRecords: 1 });
  });

  it('oran ciro yoksa boş, varsa bir ondalıklı yüzde', () => {
    expect(costRatio(10_000, 0)).toBeNull();
    expect(costRatio(10_000, -5)).toBeNull();
    expect(costRatio(180_000, 650_000)).toBe(27.7);
    expect(costRatio(0, 100)).toBe(0);
  });
});

describe('şube, gün ve kişi kırılımında maliyet', () => {
  const book = new RateBook([
    { membershipId: 'a', payType: 'HOURLY', amount: 15_000, monthlyHours: 225, effectiveFrom: day('2026-01-01') },
    { membershipId: 'a', payType: 'HOURLY', amount: 20_000, monthlyHours: 225, effectiveFrom: day('2026-12-10') },
  ]);
  /** İstanbul (UTC+3) günleri. */
  const win = (branchId: string, key: string): BranchDayWindow => {
    const dd = day(key);
    return { branchId, key, day: dd, start: new Date(dd.getTime() - 3 * 3_600_000), end: new Date(dd.getTime() + 21 * 3_600_000) };
  };
  const windows = ['2026-12-08', '2026-12-09', '2026-12-10'].flatMap((k) => [win('x', k), win('y', k)]);
  const now = d('2026-12-11T12:00:00Z');

  it('gece yarısını geçen mesai iki güne, her gün o günün ücretiyle bölünür', () => {
    const { rows, missingRate } = laborByPersonDay(
      windows,
      // İstanbul 9 Aralık 22:00 – 10 Aralık 02:00
      [{ membershipId: 'a', branchId: 'x', clockInAt: d('2026-12-09T19:00:00Z'), clockOutAt: d('2026-12-09T23:00:00Z') }],
      [],
      book,
      now,
    );
    expect(missingRate).toEqual([]);
    const by = Object.fromEntries(rows.map((r) => [r.day, r]));
    expect(by['2026-12-09']).toMatchObject({ branchId: 'x', membershipId: 'a', minutes: 120, cost: 2 * 15_000 });
    expect(by['2026-12-10']).toMatchObject({ minutes: 120, cost: 2 * 20_000 });
  });

  it('kayıt yalnızca kendi şubesine sayılır; ücreti olmayan ayrılır; planlanan ayrı', () => {
    const { rows, missingRate } = laborByPersonDay(
      windows,
      [
        { membershipId: 'a', branchId: 'y', clockInAt: d('2026-12-08T07:00:00Z'), clockOutAt: d('2026-12-08T10:00:00Z') },
        { membershipId: 'b', branchId: 'x', clockInAt: d('2026-12-08T07:00:00Z'), clockOutAt: d('2026-12-08T08:00:00Z') },
        // Pencere dışındaki şube
        { membershipId: 'a', branchId: 'z', clockInAt: d('2026-12-08T07:00:00Z'), clockOutAt: d('2026-12-08T08:00:00Z') },
      ],
      [{ membershipId: 'a', branchId: 'y', startsAt: d('2026-12-08T06:00:00Z'), endsAt: d('2026-12-08T14:00:00Z') }],
      book,
      now,
    );
    expect(missingRate).toEqual(['b']);
    const a = rows.find((r) => r.membershipId === 'a')!;
    expect(a).toMatchObject({ branchId: 'y', day: '2026-12-08', minutes: 180, cost: 3 * 15_000, plannedMinutes: 480, plannedCost: 8 * 15_000 });
    expect(rows.find((r) => r.membershipId === 'b')).toMatchObject({ branchId: 'x', minutes: 60, cost: 0 });
    expect(rows.some((r) => r.branchId === 'z')).toBe(false);
  });

  it('açık kayıt şu ana kadar sayılır', () => {
    const { rows } = laborByPersonDay(
      [win('x', '2026-12-11')],
      [{ membershipId: 'a', branchId: 'x', clockInAt: d('2026-12-11T10:00:00Z'), clockOutAt: null }],
      [],
      book,
      now,
    );
    expect(rows[0]).toMatchObject({ minutes: 120, cost: 2 * 20_000 });
  });
});
