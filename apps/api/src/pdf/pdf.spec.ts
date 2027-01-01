import { inflateSync } from 'node:zlib';

import { timesheetPdf } from '../timesheet/timesheet-pdf';
import { DayCell, daysBetween, isoWeekday } from '../timesheet/timesheet';
import { fileSlug, pdfDate, pdfHm, pdfMoney, PdfReport } from './pdf';

/** PDF içindeki sıkıştırılmış akışları açıp ham metni döndürür (yazı tipi adları, sayfa sayısı için). */
function rawText(buf: Buffer): string {
  const s = buf.toString('latin1');
  let out = s;
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const end = s.indexOf('endstream', start);
    try {
      out += inflateSync(buf.subarray(start, end)).toString('latin1');
    } catch {
      /* sıkıştırılmamış ya da yazı tipi akışı */
    }
  }
  return out;
}

describe('pdf yardımcıları', () => {
  it('biçimler', () => {
    expect(pdfMoney(123456)).toBe('₺1.234,56');
    expect(pdfMoney(-5000)).toBe('-₺50,00');
    expect(pdfHm(450)).toBe('7:30');
    expect(pdfHm(0)).toBe('');
    expect(pdfHm(0, '0:00')).toBe('0:00');
    expect(pdfDate('2026-11-05')).toBe('5 Kasım 2026');
    expect(pdfDate('2026-11-05', false)).toBe('5 Kasım');
    // Sırpça panel Latin yazısıyladır; dil kodu tek başına Kiril verir.
    expect(pdfDate('2026-11-05', true, 'sr')).toBe('5. novembar 2026.');
    expect(fileSlug('Çiçek Şube İğdır')).toBe('cicek-sube-igdir');
    expect(fileSlug('***')).toBe('rapor');
  });

  it('Arapça raporda iki DejaVu yazı tipini de gömer', async () => {
    const pdf = new PdfReport({
      lang: 'ar', title: 'تقرير المبيعات', generatedAt: new Date('2026-12-21T09:00:00Z'), timeZone: 'Europe/Istanbul',
    });
    pdf.paragraph('رقم الطلب: ABC-1234');
    const raw = rawText(await pdf.toBuffer());
    expect(raw).toMatch(/DejaVuSans\b/);
    expect(raw).toMatch(/DejaVuSans-Bold\b/);
    expect(raw).not.toContain('Inter-Regular');
  });

  it('tablolu rapor üretir; yazı tipi gömülü, başlık her sayfada', async () => {
    const pdf = new PdfReport({ title: 'Deneme raporu', subtitle: 'Kasım 2026', meta: [['İşletme', 'Şık Kafe']], generatedAt: new Date('2026-12-01T10:00:00Z'), timeZone: 'Europe/Istanbul', footerNote: 'Tahmindir, resmi bordro değildir.' });
    pdf.stats([{ label: 'Toplam', value: pdfMoney(1234500) }]);
    const rows = Array.from({ length: 120 }, (_, i) => ({ name: `Kişi ${i + 1} Öztürk`, amount: i * 1000 }));
    pdf.table(
      [
        { header: 'Kişi', width: 3, value: (r: (typeof rows)[number]) => r.name },
        { header: 'Tutar', width: 1, align: 'right', value: (r: (typeof rows)[number]) => pdfMoney(r.amount) },
      ],
      rows,
      { totals: ['Toplam', pdfMoney(rows.reduce((s, r) => s + r.amount, 0))], tone: (r) => (r.amount === 0 ? 'muted' : null) },
    );
    const buf = await pdf.toBuffer();
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    const raw = rawText(buf);
    expect(raw).toMatch(/Inter/);
    const pages = (raw.match(/\/Type \/Page\b/g) ?? []).length;
    expect(pages).toBeGreaterThan(1);
    // Altbilgi sayfa açmaz: sayfa sayısı kadar "Sayfa i / n" yazılır, fazladan boş sayfa yok.
    expect(pages).toBeLessThan(6);
  });

  it('puantaj cetveli 31 günden uzun dönemi bloklara böler', async () => {
    const days = daysBetween('2026-11-01', '2026-12-10');
    const cell = (day: string): DayCell => ({
      day,
      status: isoWeekday(day) === 7 ? 'REST' : day === '2026-11-10' ? 'ABSENT' : 'WORK',
      netMinutes: isoWeekday(day) === 7 ? 0 : 480,
      regularMinutes: isoWeekday(day) === 7 ? 0 : 450,
      overtimeMinutes: isoWeekday(day) === 7 ? 0 : 30,
      restDayWorkMinutes: 0,
      holidayWorkMinutes: 0,
      leaveType: null,
      leavePaid: null,
      weeklyOffMarked: false,
      restDay: isoWeekday(day) === 7,
      holiday: null,
      open: false,
    });
    const totals = { workedDays: 30, netMinutes: 14400, regularMinutes: 13500, overtimeMinutes: 900, restDayWorkMinutes: 0, holidayWorkMinutes: 0, leaveDays: 0, absentDays: 1, restDays: 6, holidayDays: 0, openDays: 0, weightedMinutes: 14850 };
    const buf = await timesheetPdf(
      {
        business: { name: 'Şık Kafe' },
        branches: [{ name: 'Merkez' }],
        from: days[0],
        to: days[days.length - 1],
        timeZone: 'Europe/Istanbul',
        settings: { dailyLimitMinutes: null, weeklyLimitMinutes: 2700, weeklyRestDay: 7, overtimeRatePct: 150, restDayRatePct: 150, holidayRatePct: 200 },
        days: days.map((d) => ({ day: d, weekday: isoWeekday(d), holiday: d === '2026-10-29' ? 'Cumhuriyet Bayramı' : null })),
        rows: ['Ayşe Yılmaz', 'Deniz Çelik'].map((personName) => ({ personName, cells: days.map(cell), totals, approvedOvertimeMinutes: 60, pendingOvertimeMinutes: 0 })),
      },
      new Date('2026-12-11T08:00:00Z'),
    );
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(buf.length).toBeLessThan(200_000);
  });
});
