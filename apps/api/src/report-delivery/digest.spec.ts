import { addDays, type DigestData, nextRunAt, periodFor, renderDigest, scheduleLabel, validTimeZone, zonedInstant } from './digest';

const IST = 'Europe/Istanbul';

describe('rapor aboneliği zamanlaması', () => {
  it('yerel saati gerçek ana çevirir', () => {
    expect(zonedInstant(2026, 12, 21, 8, IST).toISOString()).toBe('2026-12-21T05:00:00.000Z');
    expect(zonedInstant(2026, 7, 1, 8, 'Europe/Berlin').toISOString()).toBe('2026-07-01T06:00:00.000Z');
    expect(zonedInstant(2026, 1, 1, 8, 'Europe/Berlin').toISOString()).toBe('2026-01-01T07:00:00.000Z');
  });

  it('günlükte saat geçmişse ertesi güne, geçmemişse bugüne kurar', () => {
    const daily = { frequency: 'DAILY' as const, weekday: null, sendHour: 8, timeZone: IST };
    expect(nextRunAt(daily, new Date('2026-12-21T04:59:00Z')).toISOString()).toBe('2026-12-21T05:00:00.000Z');
    expect(nextRunAt(daily, new Date('2026-12-21T05:00:00Z')).toISOString()).toBe('2026-12-22T05:00:00.000Z');
  });

  it('haftalıkta seçilen güne kurar (1 = Pazartesi)', () => {
    // 2026-12-21 Pazartesi.
    const weekly = { frequency: 'WEEKLY' as const, weekday: 1, sendHour: 9, timeZone: IST };
    expect(nextRunAt(weekly, new Date('2026-12-21T07:00:00Z')).toISOString()).toBe('2026-12-28T06:00:00.000Z');
    expect(nextRunAt({ ...weekly, weekday: 7 }, new Date('2026-12-21T07:00:00Z')).toISOString()).toBe('2026-12-27T06:00:00.000Z');
  });

  it('dönem: günlükte dün, haftalıkta önceki yedi gün; anahtar dönemi tekil kılar', () => {
    const at = new Date('2026-12-21T05:00:00Z');
    expect(periodFor({ frequency: 'DAILY', timeZone: IST }, at)).toEqual({ from: '2026-12-20', to: '2026-12-20', key: 'D:2026-12-20' });
    expect(periodFor({ frequency: 'WEEKLY', timeZone: IST }, at)).toEqual({ from: '2026-12-14', to: '2026-12-20', key: 'W:2026-12-14' });
    // Gece yarısını geçen an yerel güne göre değerlendirilir.
    expect(periodFor({ frequency: 'DAILY', timeZone: IST }, new Date('2026-12-20T22:30:00Z')).to).toBe('2026-12-20');
  });

  it('yardımcılar', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(validTimeZone('Europe/Istanbul')).toBe(true);
    expect(validTimeZone('Olmayan/Yer')).toBe(false);
    expect(scheduleLabel({ frequency: 'WEEKLY', weekday: 1, sendHour: 9, timeZone: IST })).toBe('Her Pazartesi 09:00');
    expect(scheduleLabel({ frequency: 'DAILY', weekday: null, sendHour: 7, timeZone: IST })).toBe('Her gün 07:00');
  });
});

describe('rapor e-postası', () => {
  const data: DigestData = {
    period: { from: '2026-12-20', to: '2026-12-20' },
    compare: { from: '2026-12-19', to: '2026-12-19', change: { net: 12.5, receipts: -3, avgBasket: null } },
    totals: { net: 123450, gross: 130000, receipts: 12, avgBasket: 10288, discount: 500, cancelledCount: 1, cancelledTotal: 2000, returnCount: 0 },
    branches: [{ branchId: 'b', businessId: 'i', branchName: 'Merkez <&>', businessName: 'Kafe', net: 123450, receipts: 12, change: 12.5 }],
    products: [{ name: 'Latte', quantity: 4, revenue: 32000 }],
    categories: [],
    payments: [{ label: 'Nakit', amount: 123450, share: 100 }],
    hours: [{ hour: 12, net: 100000, receipts: 8 }, { hour: 9, net: 23450, receipts: 4 }],
  };

  it('seçilen bölümleri sırayla yazar, HTML kaçışı yapar', () => {
    const out = renderDigest({ name: 'Günlük özet', sections: ['payments', 'totals', 'branches'], scopeLabel: 'Kafe › Merkez', appName: 'Panel', link: 'https://panel/x' }, data);
    expect(out.subject).toBe('Günlük özet · 20.12.2026');
    expect(out.text.indexOf('CIRO ÖZETİ')).toBeLessThan(out.text.indexOf('ÖDEME TİPLERİ'));
    expect(out.text).toContain('Net ciro · 1.234,50 TL · +12,5%');
    expect(out.text).not.toContain('EN ÇOK SATAN');
    expect(out.html).toContain('Merkez &lt;&amp;&gt;');
    expect(out.html).not.toContain('Merkez <&>');
  });

  it('deneme gönderiminde konu ve gövde işaretlenir; satış yoksa söylenir', () => {
    const empty = { ...data, totals: { ...data.totals, net: 0, receipts: 0 } };
    const out = renderDigest({ name: 'Özet', sections: ['totals'], scopeLabel: 'x', appName: 'Panel', link: 'l', test: true }, empty);
    expect(out.subject.startsWith('[Deneme] ')).toBe(true);
    expect(out.text).toContain('Bu bir deneme gönderimidir.');
    expect(out.text).toContain('Bu dönemde satış kaydı yok.');
  });
});
