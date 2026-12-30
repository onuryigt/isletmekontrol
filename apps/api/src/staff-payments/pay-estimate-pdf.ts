/**
 * Tahmini maaş PDF'leri (46. aşama): dönem özeti (yatay, kişi başına bir
 * satır) ve kişi dökümü (dikey, kalemler, gün gün tablo, dönem kayıtları).
 * Her sayfanın altında "Tahmindir, resmi bordro değildir." yazar.
 */
import { LEAVE_TYPE_LABEL } from '../notifications/format';
import { fileSlug, pdfDate, pdfHm, pdfMoney, PdfReport, PdfTone } from '../pdf/pdf';
import { type EstimateDay, OVERTIME_MODE_LABEL } from './pay-estimate';
import type { PayEstimatesService } from './pay-estimates.service';
import { CATEGORY_LABEL, KIND_LABEL, METHOD_LABEL } from './staff-payments';

type Summary = Awaited<ReturnType<PayEstimatesService['summary']>>;
type Person = Awaited<ReturnType<PayEstimatesService['person']>>;

const NOTE = 'Tahmindir, resmi bordro değildir';
const WEEKDAY_SHORT = ['', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

function rateText(rate: Summary['rows'][number]['rate']): string {
  if (!rate) return 'Ücret kaydı yok';
  return rate.payType === 'MONTHLY' ? `Aylık ${pdfMoney(rate.amount)}` : `Saatlik ${pdfMoney(rate.amount)}`;
}

function explanation(r: Pick<Summary, 'conditions' | 'settings' | 'overtimeMode'>): string[] {
  const pct = (v: number) => (v / 100).toLocaleString('tr-TR');
  const paid = r.conditions.paidLeaveTypes.map((t) => LEAVE_TYPE_LABEL[t] ?? t).join(', ');
  return [
    'Aylık ücrette her gün, ücretin o ayın gün sayısına bölünmüş payıdır. Devamsız gün ve ücretsiz izin günü bu pay kadar kesilir; hafta tatili, resmi tatil ve ücretli izin maaşa dahildir.',
    `Saatlik ücrette olağan çalışma süresi ödenir. Ücretli izin günü ile o hafta çalışıldıysa hafta tatili ve resmi tatil, günlük olağan süre (${pdfHm(r.conditions.dailyMinutes)} saat) kadar ödenir.`,
    `Fazla mesai: ${OVERTIME_MODE_LABEL[r.overtimeMode].toLocaleLowerCase('tr')}, saat ücreti × ${pct(r.settings.overtimeRatePct)}. Hafta tatilinde çalışma × ${pct(r.settings.restDayRatePct)}, resmi tatilde çalışma × ${pct(r.settings.holidayRatePct)}.`,
    `Ücretli sayılan izinler: ${paid}. Diğer izinler ücretsiz sayılır.`,
    'Vergi, SGK primi ve yasal kesintiler hesaplanmaz. Tutarlar ücret kaydına girilen tutar üzerindendir.',
  ];
}

export function estimateSummaryFilename(r: Pick<Summary, 'business' | 'from' | 'to'>) {
  return `tahmini-maas_${fileSlug(r.business.name)}_${r.from}_${r.to}.pdf`;
}

export function estimatePersonFilename(r: Pick<Person, 'from' | 'to'> & { person: { personName: string } }) {
  return `maas-dokumu_${fileSlug(r.person.personName)}_${r.from}_${r.to}.pdf`;
}

export async function estimateSummaryPdf(r: Summary, now: Date): Promise<Buffer> {
  const pdf = new PdfReport({
    title: 'Tahmini maaş özeti',
    subtitle: `${pdfDate(r.from)} – ${pdfDate(r.to)}`,
    meta: [
      ['İşletme', r.business.name],
      ['Şubeler', r.branches.map((b) => b.name).join(', ') || '–'],
      ['Fazla mesai', OVERTIME_MODE_LABEL[r.overtimeMode]],
    ],
    landscape: true,
    footerNote: NOTE,
    generatedAt: now,
    timeZone: r.timeZone,
  });
  pdf.stats(
    [
      { label: 'Tahmini toplam', value: pdfMoney(r.totals.total), note: `${r.totals.priced} / ${r.totals.people} kişi fiyatlandı` },
      { label: 'Kesintiler', value: pdfMoney(r.totals.deductions), note: 'Devamsızlık ve ücretsiz izin' },
      { label: 'Fazla mesai', value: pdfMoney(r.totals.overtimePay) },
      { label: 'Dönemde ödenen', value: pdfMoney(r.totals.paidInPeriod) },
      { label: 'Kalan bakiye', value: pdfMoney(r.totals.balance), note: 'Dönem sonuna kadarki bütün kayıtlarla' },
    ],
    5,
  );
  type Row = Summary['rows'][number];
  pdf.table<Row>(
    [
      { header: 'Kişi', width: 110, value: (x) => x.personName },
      { header: 'Ücret', width: 80, value: (x) => rateText(x.rate) },
      { header: 'Gün', width: 26, align: 'right', value: (x) => String(x.totals.workedDays) },
      { header: 'Net', width: 36, align: 'right', value: (x) => pdfHm(x.totals.netMinutes, '0:00') },
      { header: 'Taban', width: 58, align: 'right', value: (x) => pdfMoney(x.totals.base) },
      { header: 'Kesinti', width: 54, align: 'right', value: (x) => (x.totals.absenceDeduction + x.totals.unpaidLeaveDeduction ? pdfMoney(-(x.totals.absenceDeduction + x.totals.unpaidLeaveDeduction)) : '') },
      { header: 'Fazla mesai', width: 54, align: 'right', value: (x) => (x.totals.overtimePay ? pdfMoney(x.totals.overtimePay) : '') },
      { header: 'Tatil, izin', width: 54, align: 'right', value: (x) => {
        const v = x.totals.restDayWorkPay + x.totals.holidayWorkPay + x.totals.paidLeavePay + x.totals.paidHolidayPay;
        return v ? pdfMoney(v) : '';
      } },
      { header: 'Tahmini', width: 62, align: 'right', value: (x) => pdfMoney(x.totals.total) },
      { header: 'Ödenen', width: 58, align: 'right', value: (x) => (x.ledger.paidInPeriod ? pdfMoney(x.ledger.paidInPeriod) : '') },
      { header: 'Kalan', width: 58, align: 'right', value: (x) => pdfMoney(x.ledger.balance) },
      { header: 'Not', width: 90, value: (x) => x.warnings.join(', ') },
    ],
    r.rows,
    {
      fontSize: 7.5,
      tone: (x): PdfTone => (!x.rate ? 'muted' : null),
      cellTone: (x, i) => (i === 11 && x.warnings.length ? 'warn' : i === 10 && x.ledger.balance < 0 ? 'info' : null),
      totals: [
        'Toplam',
        '',
        '',
        '',
        pdfMoney(r.totals.base),
        r.totals.deductions ? pdfMoney(-r.totals.deductions) : '',
        pdfMoney(r.totals.overtimePay),
        pdfMoney(r.totals.extraPay),
        pdfMoney(r.totals.total),
        pdfMoney(r.totals.paidInPeriod),
        pdfMoney(r.totals.balance),
        '',
      ],
      empty: 'Bu dönemde tahmine giren kişi yok.',
    },
  );
  pdf.heading('Nasıl hesaplandı?');
  for (const line of explanation(r)) pdf.paragraph(line, { muted: true });
  pdf.paragraph('Kalan: personel ödemelerindeki bütün hak edişler eksi ödemeler (dönem sonuna kadar). Eksi kalan avans ya da fazla ödemedir.', { muted: true });
  return pdf.toBuffer();
}

function statusText(d: EstimateDay): string {
  if (d.outside) return '–';
  switch (d.status) {
    case 'WORK':
      return `Çalıştı${d.open ? ' (çıkış yok)' : ''}`;
    case 'LEAVE':
      return `${LEAVE_TYPE_LABEL[d.leaveType ?? ''] ?? 'İzin'}${d.leavePaid === false ? ' (ücretsiz)' : ''}`;
    case 'ABSENT':
      return 'Devamsız';
    case 'HOLIDAY':
      return d.holiday ?? 'Resmi tatil';
    case 'REST':
      return 'Hafta tatili';
    default:
      return '';
  }
}

export async function estimatePersonPdf(r: Person, now: Date): Promise<Buffer> {
  const p = r.person;
  const t = p.totals;
  const pdf = new PdfReport({
    title: 'Maaş dökümü (tahmini)',
    subtitle: `${p.personName} · ${pdfDate(r.from)} – ${pdfDate(r.to)}`,
    meta: [
      ['İşletme', r.business.name],
      ['Ücret', rateText(p.rate)],
      ['Fazla mesai', OVERTIME_MODE_LABEL[r.overtimeMode]],
    ],
    footerNote: NOTE,
    generatedAt: now,
    timeZone: r.timeZone,
  });
  pdf.stats([
    { label: 'Tahmini toplam', value: pdfMoney(t.total) },
    { label: 'Dönemde hak ediş', value: pdfMoney(p.ledger.accruedInPeriod) },
    { label: 'Dönemde ödenen', value: pdfMoney(p.ledger.paidInPeriod), note: p.ledger.advancesInPeriod ? `${pdfMoney(p.ledger.advancesInPeriod)} avans` : undefined },
    { label: 'Kalan bakiye', value: pdfMoney(p.ledger.balance) },
  ]);
  if (p.warnings.length) pdf.paragraph(`Dikkat: ${p.warnings.join(' · ')}`, { size: 8 });

  pdf.heading('Kalemler');
  type Line = { label: string; detail: string; amount: number; bold?: boolean };
  const lines: Line[] = [
    { label: 'Taban', detail: p.rate?.payType === 'HOURLY' ? `${pdfHm(t.regularMinutes, '0:00')} saat olağan çalışma` : 'Günlük paylar toplamı', amount: t.base },
    { label: 'Devamsızlık kesintisi', detail: `${t.absentDays} gün`, amount: -t.absenceDeduction },
    { label: 'Ücretsiz izin kesintisi', detail: `${t.unpaidLeaveDays} gün`, amount: -t.unpaidLeaveDeduction },
    { label: 'Fazla mesai', detail: `${pdfHm(t.overtimeMinutes, '0:00')} saat`, amount: t.overtimePay },
    { label: 'Hafta tatilinde çalışma', detail: `${pdfHm(t.restDayWorkMinutes, '0:00')} saat`, amount: t.restDayWorkPay },
    { label: 'Resmi tatilde çalışma', detail: `${pdfHm(t.holidayWorkMinutes, '0:00')} saat`, amount: t.holidayWorkPay },
    { label: 'Ücretli izin', detail: `${t.paidLeaveDays} gün`, amount: t.paidLeavePay },
    { label: 'Ücretli hafta tatili ve resmi tatil', detail: `${t.paidHolidayDays} gün`, amount: t.paidHolidayPay },
  ].filter((l) => l.amount !== 0 || l.label === 'Taban');
  pdf.table<Line>(
    [
      { header: 'Kalem', width: 3, value: (l) => l.label },
      { header: 'Ayrıntı', width: 3, value: (l) => l.detail },
      { header: 'Tutar', width: 2, align: 'right', value: (l) => pdfMoney(l.amount) },
    ],
    lines,
    { totals: ['Tahmini toplam', '', pdfMoney(t.total)] },
  );

  pdf.heading('Gün gün');
  pdf.table<EstimateDay>(
    [
      { header: 'Gün', width: 52, value: (d) => `${pdfDate(d.day, false)} ${WEEKDAY_SHORT[d.weekday]}` },
      { header: 'Durum', width: 78, value: statusText },
      { header: 'Plan', width: 30, align: 'right', value: (d) => pdfHm(d.plannedMinutes) },
      { header: 'Net', width: 30, align: 'right', value: (d) => pdfHm(d.netMinutes) },
      { header: 'F.M.', width: 30, align: 'right', value: (d) => pdfHm(d.overtimeMinutes) },
      { header: 'Tutar', width: 50, align: 'right', value: (d) => (d.outside || d.unpriced ? '' : pdfMoney(d.total)) },
      { header: 'Not', width: 160, value: (d) => d.note ?? '' },
    ],
    p.days,
    {
      fontSize: 7,
      tone: (d) => (d.status === 'ABSENT' ? 'crit' : d.status === 'LEAVE' ? 'info' : d.status === 'REST' || d.status === 'HOLIDAY' || d.outside ? 'muted' : d.overtimeMinutes > 0 ? 'warn' : null),
    },
  );

  pdf.heading('Dönemdeki hak ediş ve ödemeler');
  type Entry = Person['entries'][number];
  pdf.table<Entry>(
    [
      { header: 'Tarih', width: 2, value: (e) => pdfDate(e.entryDate) },
      { header: 'Tür', width: 1.5, value: (e) => KIND_LABEL[e.kind] },
      { header: 'Kalem', width: 1.5, value: (e) => CATEGORY_LABEL[e.category] },
      { header: 'Ödeme şekli', width: 1.5, value: (e) => (e.method ? METHOD_LABEL[e.method] : '') },
      { header: 'Açıklama', width: 4, value: (e) => e.description ?? '' },
      { header: 'Tutar', width: 2, align: 'right', value: (e) => pdfMoney(e.kind === 'PAYMENT' ? -e.amount : e.amount) },
    ],
    r.entries,
    { empty: 'Bu dönemde kayıt yok.' },
  );

  pdf.heading('Nasıl hesaplandı?');
  for (const line of explanation(r)) pdf.paragraph(line, { muted: true });
  return pdf.toBuffer();
}
