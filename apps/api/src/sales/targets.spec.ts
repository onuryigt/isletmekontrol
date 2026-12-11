import { achievement, evaluateTarget, formatTl, localDayHour, targetOn, weekdayIndex } from './targets';

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('şube ciro hedefi', () => {
  it('haftanın günü pazartesi=0', () => {
    expect(weekdayIndex(day('2026-12-07'))).toBe(0);
    expect(weekdayIndex(day('2026-12-13'))).toBe(6);
  });

  it('günün hedefi; 0 hedef yok demek', () => {
    const amounts = [100, 100, 100, 100, 200, 300, 0];
    expect(targetOn(amounts, day('2026-12-11'))).toBe(200); // cuma
    expect(targetOn(amounts, day('2026-12-13'))).toBeNull(); // pazar
  });

  it('sonuç: veri yoksa NO_DATA, eşik altıysa MISSED', () => {
    expect(evaluateTarget({ target: 1000, net: 0, receipts: 0, thresholdPct: 100 })).toBe('NO_DATA');
    expect(evaluateTarget({ target: 1000, net: 999, receipts: 3, thresholdPct: 100 })).toBe('MISSED');
    expect(evaluateTarget({ target: 1000, net: 1000, receipts: 3, thresholdPct: 100 })).toBe('MET');
    expect(evaluateTarget({ target: 1000, net: 850, receipts: 3, thresholdPct: 80 })).toBe('MET');
    expect(evaluateTarget({ target: 1000, net: 799, receipts: 3, thresholdPct: 80 })).toBe('MISSED');
    // Yalnızca iade: fiş yok ama ciro eksi.
    expect(evaluateTarget({ target: 1000, net: -50, receipts: 0, thresholdPct: 100 })).toBe('MISSED');
  });

  it('yüzde ve TL biçimi', () => {
    expect(achievement(600_000, 1_000_000)).toBe(60);
    expect(achievement(1, 3)).toBe(33.3);
    expect(formatTl(1_845_000)).toBe('18.450 TL');
    expect(formatTl(1_845_050)).toBe('18.450,50 TL');
  });

  it('yerel gün ve saat', () => {
    expect(localDayHour(new Date('2026-12-10T22:30:00Z'), 'Europe/Istanbul')).toEqual({ day: '2026-12-11', hour: 1 });
    expect(localDayHour(new Date('2026-12-10T22:30:00Z'), 'UTC')).toEqual({ day: '2026-12-10', hour: 22 });
  });
});
