/**
 * İK raporu PDF'i (46. aşama): özet kutuları, kişi bazında çalışma ve
 * devam tablosu, izin türleri, dönemde işe giren ve ayrılanlar; yetkili
 * ücretleri görebiliyorsa tahmini maaş ve ödemeler.
 */
import { LEAVE_TYPE_LABEL } from '../notifications/format';
import { fileSlug, pdfDate, pdfHm, pdfMoney, PdfReport } from '../pdf/pdf';
import type { HrReportService } from './hr-report.service';

type Report = Awaited<ReturnType<HrReportService['report']>>;

export function hrReportFilename(r: Pick<Report, 'business' | 'from' | 'to' | 'rows' | 'membershipId'>) {
  const who = r.membershipId && r.rows[0] ? `_${fileSlug(r.rows[0].personName)}` : '';
  return `ik-raporu_${fileSlug(r.business.name)}${who}_${r.from}_${r.to}.pdf`;
}

export async function hrReportPdf(r: Report, now: Date): Promise<Buffer> {
  const single = r.membershipId && r.rows.length === 1 ? r.rows[0] : null;
  const pdf = new PdfReport({
    title: single ? `İK raporu: ${single.personName}` : 'İK raporu',
    subtitle: `${pdfDate(r.from)} – ${pdfDate(r.to)}`,
    meta: [
      ['İşletme', r.business.name],
      ['Şubeler', r.branches.map((b) => b.name).join(', ') || '–'],
    ],
    landscape: true,
    footerNote: 'Giriş-çıkış, vardiya ve izin kayıtlarından',
    generatedAt: now,
    timeZone: r.timeZone,
  });
  const t = r.totals;
  pdf.stats(
    [
      { label: 'Kişi', value: String(t.people) },
      { label: 'Net çalışma', value: `${pdfHm(t.netMinutes, '0:00')} saat`, note: `${t.workedDays} iş günü` },
      { label: 'Fazla mesai', value: `${pdfHm(t.overtimeMinutes, '0:00')} saat`, note: `Onaylı ${pdfHm(t.approvedOvertimeMinutes, '0:00')}` },
      { label: 'İzin', value: `${t.leaveDays} gün` },
      { label: 'Devamsız', value: `${t.absentDays} gün` },
      { label: 'Geç kalma', value: String(t.late), note: t.shifts ? `${t.shifts} vardiyada, ${t.lateMinutes} dk` : undefined },
    ],
    6,
  );

  pdf.heading('Kişi bazında');
  type Row = Report['rows'][number];
  pdf.table<Row>(
    [
      { header: 'Kişi', width: 120, value: (x) => x.personName },
      { header: 'Gün', width: 30, align: 'right', value: (x) => String(x.workedDays) },
      { header: 'Net', width: 42, align: 'right', value: (x) => pdfHm(x.netMinutes, '0:00') },
      { header: 'Fazla mesai', width: 48, align: 'right', value: (x) => pdfHm(x.overtimeMinutes) },
      { header: 'Onaylı F.M.', width: 48, align: 'right', value: (x) => pdfHm(x.approvedOvertimeMinutes) },
      { header: 'Tatilde çalışma', width: 52, align: 'right', value: (x) => pdfHm(x.restDayWorkMinutes + x.holidayWorkMinutes) },
      { header: 'İzin (gün)', width: 40, align: 'right', value: (x) => (x.leaveDays ? String(x.leaveDays) : '') },
      { header: 'Devamsız', width: 40, align: 'right', value: (x) => (x.absentDays ? String(x.absentDays) : '') },
      { header: 'Vardiya', width: 36, align: 'right', value: (x) => String(x.shifts) },
      { header: 'Geç (dk)', width: 46, align: 'right', value: (x) => (x.late ? `${x.late} (${x.lateMinutes})` : '') },
      { header: 'Erken çıkış', width: 42, align: 'right', value: (x) => (x.earlyLeave ? String(x.earlyLeave) : '') },
      { header: 'Açık kayıt', width: 40, align: 'right', value: (x) => (x.openDays ? String(x.openDays) : '') },
    ],
    r.rows,
    {
      fontSize: 7.5,
      cellTone: (x, i) => (i === 7 && x.absentDays ? 'crit' : i === 9 && x.late ? 'warn' : i === 11 && x.openDays ? 'warn' : null),
      totals: ['Toplam', String(t.workedDays), pdfHm(t.netMinutes, '0:00'), pdfHm(t.overtimeMinutes), pdfHm(t.approvedOvertimeMinutes), '', String(t.leaveDays), String(t.absentDays), String(t.shifts), t.late ? `${t.late} (${t.lateMinutes})` : '', String(t.earlyLeave), String(t.openDays)],
      empty: 'Bu dönemde rapora giren kişi yok.',
    },
  );

  pdf.heading('İzinler');
  pdf.keyValues(r.leaveByType.map((l) => [LEAVE_TYPE_LABEL[l.type] ?? l.type, `${l.days} gün`] as [string, string]));

  pdf.heading('Kadro değişiklikleri');
  pdf.keyValues([
    ['İşe girenler', r.staffing.hires.length ? r.staffing.hires.map((h) => `${h.personName} (${pdfDate(h.day, false)})`).join(', ') : 'Yok'],
    ['Ayrılanlar', r.staffing.departures.length ? r.staffing.departures.map((h) => `${h.personName} (${pdfDate(h.day, false)})`).join(', ') : 'Yok'],
  ]);

  if (r.pay) {
    pdf.heading('Tahmini maaş ve ödemeler');
    type PayRow = NonNullable<Report['pay']>['rows'][number];
    pdf.table<PayRow>(
      [
        { header: 'Kişi', width: 3, value: (x) => x.personName },
        { header: 'Tahmini maaş', width: 1.4, align: 'right', value: (x) => (x.priced ? pdfMoney(x.total) : 'Ücret yok') },
        { header: 'Dönemde hak ediş', width: 1.4, align: 'right', value: (x) => pdfMoney(x.accruedInPeriod) },
        { header: 'Dönemde ödeme', width: 1.4, align: 'right', value: (x) => pdfMoney(x.paidInPeriod) },
        { header: 'Kalan bakiye', width: 1.4, align: 'right', value: (x) => pdfMoney(x.balance) },
      ],
      r.pay.rows,
      { fontSize: 7.5, totals: ['Toplam', pdfMoney(r.pay.total), pdfMoney(r.pay.rows.reduce((s, x) => s + x.accruedInPeriod, 0)), pdfMoney(r.pay.paidInPeriod), pdfMoney(r.pay.rows.reduce((s, x) => s + x.balance, 0))] },
    );
    pdf.paragraph('Tahmini maaş resmi bordro değildir; vergi, SGK ve yasal kesintiler hesaplanmaz.', { muted: true });
  }
  pdf.paragraph('Geç kalma, vardiya başlangıcından 5 dakika sonrası sayılır (geç kalma raporunun varsayılanı). Devamsız: planlı vardiyasına gelmediği ve izinli olmadığı gün.', { muted: true });
  return pdf.toBuffer();
}
