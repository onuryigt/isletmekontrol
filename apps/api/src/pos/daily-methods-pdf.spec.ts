import { dailyMethodsPdf, dailyMethodsPdfName, PDF_METHOD_COLUMNS, splitMethods } from './daily-methods-pdf';
import type { DailyMethod, ReportOut } from './payment-reports.service';

const method = (i: number, over: Partial<DailyMethod> = {}): DailyMethod => ({ key: `m${i}`, methodId: `m${i}`, name: `Yöntem ${i}`, kind: 'CARD', amount: 1_000 * (10 - i), count: 1, share: 10, unpaid: false, ...over });

describe('günlük hesap PDF', () => {
  it('az yöntem: hepsi ayrı sütun, ödenmez sonda', () => {
    const r = splitMethods([method(1), method(9, { unpaid: true, kind: 'UNPAID', name: 'Ödenmez' }), method(2)]);
    expect(r.shown.map((m) => m.key)).toEqual(['m1', 'm2', 'm9']);
    expect(r.other).toEqual([]);
  });

  it('çok yöntem: ilk beşi ayrı, kalanı "Diğer"; ödenmez her zaman ayrı', () => {
    const many = Array.from({ length: 8 }, (_, i) => method(i + 1));
    const r = splitMethods([...many, method(20, { unpaid: true })]);
    expect(r.shown.filter((m) => !m.unpaid)).toHaveLength(PDF_METHOD_COLUMNS - 1);
    expect(r.other.map((m) => m.key)).toEqual(['m6', 'm7', 'm8']);
    expect(r.shown.at(-1)?.key).toBe('m20');
  });

  it('dosya adı Türkçe harfleri sadeleştirir', () => {
    expect(dailyMethodsPdfName({ range: { fromDay: '2026-12-01', toDay: '2026-12-07' } }, 'Kadıköy Şube')).toBe('gunluk-hesap-kadikoy-sube-2026-12-01_2026-12-07.pdf');
  });

  it('çok yöntemli ve boş dönem PDF olarak üretilir', async () => {
    const methods = Array.from({ length: 9 }, (_, i) => method(i + 1));
    const row = { businessDate: '2026-12-05', ticketCount: 3, sales: 45_000, collected: 45_000, unpaid: 0, tax: 4_000, net: 41_000, discount: 0, treat: 0, serviceCharge: 0, refunded: 0, voided: 0, waste: 0, methods: Object.fromEntries(methods.map((m) => [m.key, m.amount])) };
    const out: ReportOut = { report: 'daily-methods', range: { fromDay: '2026-12-01', toDay: '2026-12-07' }, count: 1, rows: [row], methods, totals: { ...row }, openTickets: 2 };
    const pdf = await dailyMethodsPdf(out, { scopeLabel: 'Kadıköy', timeZone: 'Europe/Istanbul', now: new Date('2026-12-08T10:00:00Z') });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const empty = await dailyMethodsPdf({ report: 'daily-methods', range: { fromDay: '2026-12-01', toDay: '2026-12-01' }, count: 0, rows: [], methods: [], totals: {} }, { scopeLabel: '2 şube', timeZone: 'Europe/Istanbul', now: new Date() });
    expect(empty.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
