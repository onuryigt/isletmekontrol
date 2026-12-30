import type { StockPeriodRow } from '../stock/stock-digest';
import { addDays, chartAttachmentName, chartSeries, type DigestData, digestSheets, nextRunAt, periodFor, renderDigest, salesChartSvg, scheduleLabel, SECTION_KEYS, validTimeZone, zonedInstant } from './digest';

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

describe('u-rapor-satis: grafik eki ve eşik uyarıları', () => {
  const base: DigestData = {
    period: { from: '2026-12-20', to: '2026-12-20' },
    compare: { from: '2026-12-19', to: '2026-12-19', change: { net: null, receipts: null, avgBasket: null } },
    totals: { net: 123450, gross: 130000, receipts: 12, avgBasket: 10288, discount: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0 },
    branches: [],
    products: [],
    categories: [],
    payments: [],
    hours: [{ hour: 9, net: 23450, receipts: 4 }, { hour: 12, net: -1000, receipts: 1 }],
  };

  it('günlükte saat saat, haftalıkta gün gün (boş gün sıfır) sütun grafiği; metin kaçışlı SVG', () => {
    expect(chartSeries(base).points.map((p) => p.label)).toEqual(['09:00', '12:00']);
    const weekly = { ...base, period: { from: '2026-12-14', to: '2026-12-20' }, days: [{ day: '2026-12-15', net: 5000 }] };
    const ch = chartSeries(weekly);
    expect(ch.title).toBe('Gün gün net ciro');
    expect(ch.points).toHaveLength(7);
    expect(ch.points[1]).toEqual({ label: '15.12', value: 5000 });
    expect(ch.points[0].value).toBe(0);
    const svg = salesChartSvg('Özet <&>', base);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('Özet &lt;&amp;&gt;');
    expect(svg).not.toContain('Özet <&>');
    expect((svg.match(/<rect /g) ?? []).length).toBe(3); // zemin + 2 sütun
    expect(chartAttachmentName('Günlük özet', base.period)).toMatch(/_grafik\.svg$/);
  });

  it('grafik bölümü e-postada tablo olarak, uyarılar bölümü satırlarıyla ya da "uyarı yok" diye yazılır', () => {
    const alerts = { limits: 'ikram 2 kat', rows: [{ kind: 'Olağandışı ikram', day: '2026-12-20', branch: 'Merkez', staff: 'Ali', detail: 'Ortalamanın 3 katı' }], skipped: [] };
    const out = renderDigest({ name: 'Özet', sections: ['chart', 'alerts'], scopeLabel: 'x', appName: 'Panel', link: 'l' }, { ...base, alerts });
    expect(out.text).toMatch(/SAAT SAAT NET C.RO/);
    expect(out.text).toContain('Ortalamanın 3 katı');
    const none = renderDigest({ name: 'Özet', sections: ['alerts'], scopeLabel: 'x', appName: 'Panel', link: 'l' }, { ...base, alerts: { ...alerts, rows: [], skipped: ['Personel-saat alt eşiği tanımlı değil.'] } });
    expect(none.text).toContain('Uyarı yok. (Personel-saat alt eşiği tanımlı değil.)');
    const denied = renderDigest({ name: 'Özet', sections: ['alerts'], scopeLabel: 'x', appName: 'Panel', link: 'l' }, { ...base, alerts: null });
    expect(denied.text).toContain('hesaplanamadı');
  });
});

describe('özetin para birimi', () => {
  const figures = { activeMembers: 1, installs: 0, notificationsSent: 0, openRate: null, inAppOrders: 2, inAppOrderTotal: 4000, ratingAvg: null };
  const data: DigestData = {
    period: { from: '2026-12-20', to: '2026-12-20' },
    compare: null,
    totals: { net: 123450, gross: 130000, receipts: 12, avgBasket: 10288, discount: 500, cancelledCount: 1, cancelledTotal: 2000, returnCount: 0 },
    branches: [{ branchId: 'b', businessId: 'i', branchName: 'Merkez', businessName: 'Kafe', net: 123450, receipts: 12, change: null }],
    products: [{ name: 'Latte', quantity: 4, revenue: 32000 }],
    categories: [{ category: 'Kahve', quantity: 4, revenue: 32000 }],
    payments: [{ label: 'Nakit', amount: 123450, share: 100 }],
    hours: [{ hour: 12, net: 100000, receipts: 8 }],
    franchise: { day: '2026-12-20', compareDay: '2026-12-13', rows: [{ branch: 'Merkez', net: 123450, receipts: 12, avgBasket: 10288, prevNet: 100000, change: 23.5, alerts: [] }] },
    budget: { month: 'Aralık 2026', rows: [{ branch: 'Merkez', budget: 500000, actual: 123450, progressPct: 24.7, expectedPct: 64.5, forecast: 191347, behind: true }] },
    mobile: [{ business: 'Kafe', current: figures, previous: { ...figures, inAppOrderTotal: 2000 } }],
  };
  const input = { name: 'Özet', sections: [...SECTION_KEYS], scopeLabel: 'x', appName: 'Panel', link: 'l' };
  const all = (d: DigestData) => JSON.stringify([renderDigest(input, d), digestSheets(input, d), salesChartSvg('Özet', d)]);

  it('metin, tablo ve grafik aynı birimi yazar; lira çıktısı değişmez', () => {
    const lira = all({ ...data, currency: 'TRY' });
    const euro = all({ ...data, currency: 'EUR' });
    expect(lira).toBe(all(data));
    expect(euro).not.toMatch(/\bTL\b/);
    expect(euro.replace(/\bEUR\b/g, 'TL')).toBe(lira);
    expect(euro).toContain('Sipariş tutarı (EUR)');
  });

  it('kıyaslanamayan tutar çizgi olur, gizlenen bütçe bölümü hiç yazılmaz', () => {
    const f = data.franchise!;
    const d: DigestData = { ...data, currency: 'EUR', budgetHidden: true, franchise: { ...f, rows: [{ ...f.rows[0], prevNet: null, change: null }] }, mobile: [{ business: 'Kafe', current: { ...figures, inAppOrderTotal: null }, previous: { ...figures, inAppOrderTotal: null } }] };
    const { text } = renderDigest(input, d);
    expect(text).toContain('Merkez · 1.234,50 EUR · 12 · 102,88 EUR · — · — · —');
    expect(text).toContain('Uygulamadan sipariş · 2 · — · —');
    expect(text).not.toMatch(/BÜTÇE/);
    expect(digestSheets(input, d).map((s) => s.name)).not.toContain('Bütçe');
  });
});

describe('aylık gönderim', () => {
  const on = (monthDay: number) => ({ frequency: 'MONTHLY' as const, weekday: null, monthDay, sendHour: 8, timeZone: 'Europe/Istanbul' });

  it('kısa ayda son güne iner, dönem önceki takvim ayıdır', () => {
    expect(nextRunAt(on(31), new Date('2027-02-01T00:00:00Z')).toISOString()).toBe('2027-02-28T05:00:00.000Z');
    expect(nextRunAt(on(31), new Date('2027-02-28T05:00:00Z')).toISOString()).toBe('2027-03-31T05:00:00.000Z');
    expect(nextRunAt(on(1), new Date('2026-12-01T05:00:00Z')).toISOString()).toBe('2027-01-01T05:00:00.000Z');
    expect(periodFor(on(5), new Date('2027-01-05T05:00:00Z'))).toEqual({ from: '2026-12-01', to: '2026-12-31', key: 'M:2026-12-01' });
    expect(scheduleLabel(on(5))).toBe('Her ayın 5. günü 08:00');
    expect(scheduleLabel(on(31))).toBe('Her ayın son günü 08:00');
  });
});

describe('stok bölümleri', () => {
  const totals = { net: 0, gross: 0, receipts: 0, avgBasket: 0, discount: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0 };
  const row = (i: number) => ({ business: 'Kafe', branch: 'Merkez', name: `Ürün ${i}`, code: `U${i}`, category: 'Kuru', unit: 'kg', quantity: i, criticalLevel: 60, critical: i <= 60, value: i === 1 ? null : i * 100, currency: 'EUR' });
  const base: DigestData = { period: { from: '2026-12-01', to: '2026-12-31' }, compare: null, totals, branches: [], products: [], categories: [], payments: [], hours: [], stock: Array.from({ length: 70 }, (_, i) => row(i + 1)) };
  const input = { name: 'Stok', sections: ['totals' as const, 'stockCritical' as const, 'stockOnHand' as const], scopeLabel: 'x', appName: 'Panel', link: 'l' };

  it('e-posta kısalır ve kalanı söyler, ek tamamını taşır; gizlenen bölüm hiçbirinde yoktur', () => {
    const { text } = renderDigest(input, base);
    expect(text).toContain('Merkez · Ürün 1 · 1 kg · 60 kg');
    expect(text).toContain('10 satır daha var');
    expect(text).toContain('20 satır daha var');
    const sheets = digestSheets(input, base);
    expect(sheets.map((s) => [s.name, s.rows.length])).toEqual([['Özet', expect.any(Number)], ['Kritik stok', 61], ['Eldeki stok', 71]]);

    const hidden: DigestData = { ...base, hidden: ['totals', 'stockCritical'] };
    expect(renderDigest(input, hidden).text).not.toMatch(/ciro|kritik|satış kaydı/i);
    expect(digestSheets(input, hidden).map((s) => s.name)).toEqual(['Eldeki stok']);
  });
});

describe('dönemin stok bölümleri', () => {
  const totals = { net: 0, gross: 0, receipts: 0, avgBasket: 0, discount: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0 };
  const row = (name: string, over: Partial<StockPeriodRow>): StockPeriodRow => ({ business: 'Kafe', branch: 'Merkez', name, code: name, category: 'Kuru', unit: 'kg', sold: 0, waste: 0, counted: 0, usedValue: 0, countedValue: 0, currency: 'TRY', ...over });
  const data: DigestData = {
    period: { from: '2026-12-01', to: '2026-12-31' }, compare: null, totals, branches: [], products: [], categories: [], payments: [], hours: [],
    stockPeriod: [
      row('Un', { sold: 3, waste: 0.5, counted: -1.5, usedValue: 5000, countedValue: -1500 }),
      row('Süt', { sold: 10, counted: 2, usedValue: 8000, countedValue: 2000 }),
      row('Tuz', { waste: 1, usedValue: null }),
      row('Şeker', { counted: -1, usedValue: null, countedValue: null }),
    ],
  };
  const input = { name: 'Stok', sections: ['stockUsage' as const, 'stockCounts' as const], scopeLabel: 'x', appName: 'Panel', link: 'l' };

  it('tüketim satış, zayi ve sayım farkından oluşur; tutarı bilinmeyen ürün toplama girmez', () => {
    const { text } = renderDigest(input, data);
    const [usage, counts] = [text.slice(text.indexOf('STOK TÜKETİMİ'), text.indexOf('SAYIM FARKLARI')), text.slice(text.indexOf('SAYIM FARKLARI'))].map((x) => x.split('\n').map((l) => l.trim()));
    expect(usage.slice(1, 6)).toEqual(['Toplam · fiyatı bilinmeyen 2 ürün hariç · 130,00 TL', 'Merkez · Süt · 8 kg · 80,00 TL', 'Merkez · Un · 5 kg · 50,00 TL', 'Merkez · Şeker · 1 kg · —', 'Merkez · Tuz · 1 kg · —']);
    // En çok eksilen önce; sayımda farkı olmayan ürün yazılmaz.
    expect(counts.slice(1, 5)).toEqual(['Toplam · fiyatı bilinmeyen 1 ürün hariç · 5,00 TL', 'Merkez · Un · -1,5 kg · -15,00 TL', 'Merkez · Süt · +2 kg · 20,00 TL', 'Merkez · Şeker · -1 kg · —']);
    expect(text).not.toContain('satış kaydı');
  });

  it('ekte iki sayfa vardır; dönemde hareket yoksa söylenir', () => {
    const sheets = digestSheets(input, data);
    expect(sheets.map((s) => s.name)).toEqual(['Stok tüketimi', 'Sayım farkları']);
    expect(sheets[0].rows[2].slice(6)).toEqual([3, 0.5, -1.5, 5, 50, 'TRY']);
    const none = renderDigest(input, { ...data, stockPeriod: [] }).text;
    expect(none).toContain('Bu dönemde stok tüketimi yok.');
    expect(none).toContain('Bu dönemde sayım farkı yok.');
  });
});
