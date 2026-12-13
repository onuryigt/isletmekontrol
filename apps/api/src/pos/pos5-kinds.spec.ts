import { limitCheck, overdueOf, remainingLimit } from './accounts';
import { effectivePoints, splitSpend, walletToday } from './staff-points';
import { unpaidShare } from './staff-points.service';

describe('cari limit', () => {
  it('eksi bakiyeye izin yoksa bakiyeyi aşan harcama reddedilir', () => {
    expect(limitCheck({ balance: 5_000, allowNegative: false, creditLimit: null }, 5_000)).toEqual({ ok: true, after: 0, remaining: 5_000 });
    expect(limitCheck({ balance: 5_000, allowNegative: false, creditLimit: null }, 5_001).ok).toBe(false);
    expect(limitCheck({ balance: -100, allowNegative: false, creditLimit: null }, 1).remaining).toBe(0);
  });
  it('limitli carilerde bakiye −limit altına inemez; limitsiz serbest', () => {
    expect(limitCheck({ balance: -40_000, allowNegative: true, creditLimit: 50_000 }, 10_000).ok).toBe(true);
    expect(limitCheck({ balance: -40_000, allowNegative: true, creditLimit: 50_000 }, 10_001)).toMatchObject({ ok: false, remaining: 10_000 });
    expect(limitCheck({ balance: 0, allowNegative: true, creditLimit: null }, 9_999_999).ok).toBe(true);
    expect(remainingLimit({ balance: 0, allowNegative: true, creditLimit: null })).toBeNull();
  });
  it('vadesi geçmiş borç: tahsilat en eski harcamadan düşer', () => {
    const d = (day: number) => new Date(Date.UTC(2026, 0, day));
    const entries = [
      { amount: -10_000, createdAt: d(1) },
      { amount: -5_000, createdAt: d(20) },
      { amount: 4_000, createdAt: d(25) },
    ];
    expect(overdueOf(entries, 10, d(26))).toMatchObject({ overdue: true, overdueAmount: 6_000 });
    expect(overdueOf(entries, 30, d(26)).overdue).toBe(false);
    expect(overdueOf([...entries, { amount: 6_000, createdAt: d(26) }], 10, d(40))).toMatchObject({ overdue: true, overdueAmount: 5_000 });
  });
});

describe('personel puanı', () => {
  it('şube puanı yalnız ayar açıkken geçer; personel alamıyorsa null', () => {
    expect(effectivePoints({ staffAllowed: true, staffPoints: 30 }, 20, false)).toBe(30);
    expect(effectivePoints({ staffAllowed: true, staffPoints: 30 }, 20, true)).toBe(20);
    expect(effectivePoints({ staffAllowed: true, staffPoints: 30 }, null, true)).toBe(30);
    expect(effectivePoints({ staffAllowed: false, staffPoints: 30 }, 20, true)).toBeNull();
    expect(effectivePoints({ staffAllowed: true, staffPoints: null }, null, false)).toBeNull();
  });
  it('önce günlük puan, sonra biriken; gün değişince günlük yenilenir', () => {
    const w = { balance: 50, dailyPoints: 20, dailyUsed: 15, dailyDate: new Date('2026-03-01T00:00:00.000Z') };
    expect(walletToday(w, '2026-03-01')).toMatchObject({ dailyLeft: 5, available: 55 });
    expect(walletToday(w, '2026-03-02')).toMatchObject({ dailyUsed: 0, dailyLeft: 20, available: 70 });
    expect(splitSpend(w, '2026-03-01', 30)).toEqual({ daily: 5, balance: 25, short: false, available: 55 });
    expect(splitSpend(w, '2026-03-01', 56).short).toBe(true);
    expect(splitSpend(null, '2026-03-01', 1).short).toBe(true);
  });
  it('kalem payı: son adet kalan kuruşu alır', () => {
    expect(unpaidShare(1_000, 3, 1)).toBe(333);
    expect(unpaidShare(1_000, 3, 3)).toBe(1_000);
    expect(unpaidShare(667, 2, 2)).toBe(667);
    expect(unpaidShare(0, 2, 1)).toBe(0);
  });
});
