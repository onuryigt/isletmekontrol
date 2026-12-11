import { expectedShare, formatDuration, formatMinute, isBehind, isOpenDay, localMinute, noSalesGap } from './intraday';

const hours = { openHour: 9, closeHour: 21 };

describe('gün içi beklenen pay', () => {
  it('açılıştan önce 0, kapanıştan sonra 1', () => {
    expect(expectedShare(hours, 8 * 60, null, 0)).toBe(0);
    expect(expectedShare(hours, 21 * 60, null, 0)).toBe(1);
  });

  it('geçmiş yoksa açık saatlere eşit dağılır', () => {
    expect(expectedShare(hours, 15 * 60, null, 0)).toBeCloseTo(0.5);
  });

  it('yeterli gün yoksa geçmiş kullanılmaz', () => {
    const hourly = new Array(24).fill(0);
    hourly[20] = 1000;
    expect(expectedShare(hours, 15 * 60, hourly, 1)).toBeCloseTo(0.5);
  });

  it('geçmişin saatlik dağılımına göre, saatin içi doğrusal', () => {
    const hourly = new Array(24).fill(0);
    hourly[12] = 100; // öğle
    hourly[19] = 300; // akşam
    expect(expectedShare(hours, 12 * 60, hourly, 4)).toBe(0);
    expect(expectedShare(hours, 12 * 60 + 30, hourly, 4)).toBeCloseTo(0.125);
    expect(expectedShare(hours, 15 * 60, hourly, 4)).toBeCloseTo(0.25);
    expect(expectedShare(hours, 20 * 60, hourly, 4)).toBeCloseTo(1);
  });

  it('açık saat dışındaki satışlar ve iadeler hesaba katılmaz', () => {
    const hourly = new Array(24).fill(0);
    hourly[2] = 9999;
    hourly[10] = -50;
    hourly[14] = 100;
    expect(expectedShare(hours, 15 * 60, hourly, 3)).toBeCloseTo(1);
  });
});

describe('hedefin gerisinde', () => {
  it('eşiğin altındaysa uyarı', () => {
    expect(isBehind({ net: 700, receipts: 5, expected: 1000, thresholdPct: 80 })).toBe(true);
    expect(isBehind({ net: 800, receipts: 5, expected: 1000, thresholdPct: 80 })).toBe(false);
  });
  it('hiç satış yoksa ya da beklenen 0 ise uyarı yok', () => {
    expect(isBehind({ net: 0, receipts: 0, expected: 1000, thresholdPct: 80 })).toBe(false);
    expect(isBehind({ net: 0, receipts: 3, expected: 0, thresholdPct: 80 })).toBe(false);
  });
});

describe('satış yok', () => {
  const base = { hours, limitMinutes: 90, lastSaleAt: null as Date | null, lastSaleMinute: null as number | null };
  it('açılıştan beri satış yoksa açılıştan sayılır', () => {
    expect(noSalesGap({ ...base, minuteOfDay: 10 * 60 })).toBeNull();
    expect(noSalesGap({ ...base, minuteOfDay: 10 * 60 + 30 })).toEqual({ silentMinutes: 90, since: 'open', ref: 'open' });
  });
  it('son satıştan sayılır; anahtar son satışın anı', () => {
    const at = new Date('2026-12-11T09:40:00Z');
    const r = noSalesGap({ ...base, lastSaleAt: at, lastSaleMinute: 12 * 60 + 40, minuteOfDay: 14 * 60 + 15 });
    expect(r).toEqual({ silentMinutes: 95, since: 'sale', ref: at.toISOString() });
  });
  it('kapalı saatte ve kapalıyken uyarı yok', () => {
    expect(noSalesGap({ ...base, minuteOfDay: 22 * 60 })).toBeNull();
    expect(noSalesGap({ ...base, minuteOfDay: 7 * 60 })).toBeNull();
    expect(noSalesGap({ ...base, limitMinutes: 0, minuteOfDay: 15 * 60 })).toBeNull();
  });
  it('açılıştan önceki satış sayılmaz', () => {
    const r = noSalesGap({ ...base, lastSaleAt: new Date(), lastSaleMinute: 8 * 60, minuteOfDay: 10 * 60 + 30 });
    expect(r).toMatchObject({ since: 'open', ref: 'open' });
  });
});

describe('yardımcılar', () => {
  it('açık gün', () => {
    expect(isOpenDay([1, 1, 1, 1, 1, 1, 0], 6)).toBe(false);
    expect(isOpenDay([1, 1, 1, 1, 1, 1, 0], 2)).toBe(true);
    expect(isOpenDay([0, 0, 0, 0, 0, 0, 0], 6)).toBe(true);
  });
  it('biçimler', () => {
    expect(formatMinute(14 * 60 + 5)).toBe('14:05');
    expect(formatDuration(95)).toBe('95 dakika');
    expect(formatDuration(130)).toBe('2 saat 10 dakika');
    expect(formatDuration(180)).toBe('3 saat');
  });
  it('yerel dakika', () => {
    expect(localMinute(new Date('2026-12-11T11:30:00Z'), 'Europe/Istanbul')).toEqual({ day: '2026-12-11', minute: 14 * 60 + 30 });
    expect(localMinute(new Date('2026-12-11T22:30:00Z'), 'Europe/Istanbul')).toEqual({ day: '2026-12-12', minute: 90 });
  });
});

describe('gece yarısını geçen şube (18:00–02:00)', () => {
  const night = { openHour: 18, closeHour: 2 };

  it('beklenen pay iş günü dakikasıyla hesaplanır', () => {
    expect(expectedShare(night, 17 * 60, null, 0)).toBe(0);
    expect(expectedShare(night, 22 * 60, null, 0)).toBeCloseTo(0.5);
    // ertesi gün 01:00 = iş gününün 1500. dakikası
    expect(expectedShare(night, 1500, null, 0)).toBeCloseTo(7 / 8);
    expect(expectedShare(night, 1560, null, 0)).toBe(1);
  });

  it('geçmiş dağılımı gece saatlerini de içerir (48 dilim)', () => {
    const hourly = new Array(48).fill(0);
    hourly[20] = 100;
    hourly[25] = 300; // ertesi gün 01:00
    expect(expectedShare(night, 21 * 60, hourly, 4)).toBeCloseTo(0.25);
    expect(expectedShare(night, 1530, hourly, 4)).toBeCloseTo(0.625);
  });
});

describe('gece yarısını geçen şubede satış yok', () => {
  it('gece 01:00 açık saattir, 03:00 değildir', () => {
    const night = { openHour: 18, closeHour: 2 };
    expect(noSalesGap({ hours: night, minuteOfDay: 1500, lastSaleMinute: 1380, lastSaleAt: new Date('2026-12-11T20:00:00Z'), limitMinutes: 60 })).toMatchObject({
      silentMinutes: 120,
      since: 'sale',
    });
    expect(noSalesGap({ hours: night, minuteOfDay: 1620, lastSaleMinute: null, lastSaleAt: null, limitMinutes: 60 })).toBeNull();
  });
});
