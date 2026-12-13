/**
 * Puantaj cetveli PDF'i (46. aşama). Kişi × gün çizelgesi yatay A4'e
 * basılır; 31 günden uzun dönem bloklara bölünür. Ardından kişi başına
 * özet, kısaltmalar, ayarlar, resmi tatiller ve imza alanı gelir.
 */
import { LEAVE_TYPE_LABEL } from '../notifications/format';
import { fileSlug, PdfColumn, pdfDate, pdfHm, PdfReport, PdfTone } from '../pdf/pdf';
import { DayCell, STATUS_CODE } from './timesheet';

const WEEKDAY_SHORT = ['', 'Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct', 'Pz'];
const WEEKDAY_LABEL = ['', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
const BLOCK_DAYS = 31;

/** Puantaj yanıtının PDF için gereken kısmı. */
export interface TimesheetForPdf {
  business: { name: string };
  branches: { name: string }[];
  from: string;
  to: string;
  timeZone: string;
  settings: { dailyLimitMinutes: number | null; weeklyLimitMinutes: number | null; weeklyRestDay: number | null; overtimeRatePct: number; restDayRatePct: number; holidayRatePct: number };
  days: { day: string; weekday: number; holiday: string | null }[];
  rows: {
    personName: string;
    cells: DayCell[];
    totals: {
      workedDays: number;
      netMinutes: number;
      regularMinutes: number;
      overtimeMinutes: number;
      restDayWorkMinutes: number;
      holidayWorkMinutes: number;
      leaveDays: number;
      absentDays: number;
      restDays: number;
      holidayDays: number;
      openDays: number;
      weightedMinutes: number;
    };
    approvedOvertimeMinutes: number;
    pendingOvertimeMinutes: number;
  }[];
}

function cellCode(c: DayCell): string {
  if (c.status === 'WORK') return pdfHm(c.netMinutes) + (c.open ? '*' : '');
  if (c.status === 'LEAVE') return c.leaveType === 'UNPAID' ? 'Üİ' : c.leaveType === 'SICK' ? 'R' : 'İ';
  return STATUS_CODE[c.status];
}

function cellTone(c: DayCell | undefined): PdfTone {
  if (!c) return null;
  if (c.status === 'ABSENT') return 'crit';
  if (c.status === 'LEAVE') return 'info';
  if (c.overtimeMinutes > 0 || c.restDayWorkMinutes > 0 || c.holidayWorkMinutes > 0) return 'warn';
  if (c.status === 'HOLIDAY' || c.status === 'REST') return 'muted';
  return null;
}

const pct = (v: number) => (v / 100).toLocaleString('tr-TR');

export function timesheetFilename(r: Pick<TimesheetForPdf, 'business' | 'from' | 'to'>): string {
  return `puantaj-cetveli_${fileSlug(r.business.name)}_${r.from}_${r.to}.pdf`;
}

export async function timesheetPdf(r: TimesheetForPdf, now: Date): Promise<Buffer> {
  const pdf = new PdfReport({
    title: 'Puantaj cetveli',
    subtitle: `${pdfDate(r.from)} – ${pdfDate(r.to)}`,
    meta: [
      ['İşletme', r.business.name],
      ['Şubeler', r.branches.map((b) => b.name).join(', ') || '–'],
      ['Kişi', String(r.rows.length)],
    ],
    landscape: true,
    footerNote: 'Giriş-çıkış kayıtlarından hesaplanmıştır',
    generatedAt: now,
    timeZone: r.timeZone,
  });

  type Row = TimesheetForPdf['rows'][number] | 'weekdays';
  for (let start = 0; start < r.days.length; start += BLOCK_DAYS) {
    const block = r.days.slice(start, start + BLOCK_DAYS);
    const last = start + BLOCK_DAYS >= r.days.length;
    if (r.days.length > BLOCK_DAYS) pdf.heading(`${pdfDate(block[0].day, false)} – ${pdfDate(block[block.length - 1].day, false)}`);
    const cols: PdfColumn<Row>[] = [
      { header: 'Kişi', width: 100, value: (x) => (x === 'weekdays' ? '' : x.personName) },
      ...block.map((d, j) => ({
        header: d.day.slice(8, 10),
        width: 17.5,
        align: 'center' as const,
        value: (x: Row) => (x === 'weekdays' ? WEEKDAY_SHORT[d.weekday] : cellCode(x.cells[start + j])),
      })),
    ];
    if (last) {
      cols.push(
        { header: 'Gün', width: 22, align: 'right', value: (x) => (x === 'weekdays' ? '' : String(x.totals.workedDays)) },
        { header: 'Net', width: 30, align: 'right', value: (x) => (x === 'weekdays' ? '' : pdfHm(x.totals.netMinutes, '0:00')) },
        { header: 'F.M.', width: 28, align: 'right', value: (x) => (x === 'weekdays' ? '' : pdfHm(x.totals.overtimeMinutes)) },
        { header: 'İzin', width: 22, align: 'right', value: (x) => (x === 'weekdays' ? '' : x.totals.leaveDays ? String(x.totals.leaveDays) : '') },
        { header: 'Dev.', width: 22, align: 'right', value: (x) => (x === 'weekdays' ? '' : x.totals.absentDays ? String(x.totals.absentDays) : '') },
      );
    }
    pdf.table<Row>(cols, ['weekdays', ...r.rows], {
      fontSize: 6.5,
      tone: (x) => (x === 'weekdays' ? 'muted' : null),
      cellTone: (x, i) => {
        if (x === 'weekdays' || i === 0 || i > block.length) return null;
        return cellTone(x.cells[start + i - 1]);
      },
      empty: 'Bu dönemde puantaja giren kişi yok.',
    });
  }

  pdf.legend([
    ['7:30', 'net çalışma (ücretsiz molalar düşülmüş)'],
    ['*', 'çıkışı yapılmamış kayıt'],
    ['İ', 'ücretli izin'],
    ['Üİ', 'ücretsiz izin'],
    ['R', 'raporlu'],
    ['D', 'devamsız'],
    ['HT', 'hafta tatili'],
    ['RT', 'resmi tatil'],
  ]);

  pdf.heading('Kişi özeti');
  type R = TimesheetForPdf['rows'][number];
  pdf.table<R>(
    [
      { header: 'Kişi', width: 120, value: (x) => x.personName },
      { header: 'Çalışılan gün', width: 50, align: 'right', value: (x) => String(x.totals.workedDays) },
      { header: 'Net', width: 45, align: 'right', value: (x) => pdfHm(x.totals.netMinutes, '0:00') },
      { header: 'Normal', width: 45, align: 'right', value: (x) => pdfHm(x.totals.regularMinutes, '0:00') },
      { header: 'Fazla mesai', width: 50, align: 'right', value: (x) => pdfHm(x.totals.overtimeMinutes) },
      { header: 'Onaylı F.M.', width: 50, align: 'right', value: (x) => pdfHm(x.approvedOvertimeMinutes) },
      { header: 'H.T. çalışma', width: 50, align: 'right', value: (x) => pdfHm(x.totals.restDayWorkMinutes) },
      { header: 'R.T. çalışma', width: 50, align: 'right', value: (x) => pdfHm(x.totals.holidayWorkMinutes) },
      { header: 'Katsayılı', width: 50, align: 'right', value: (x) => pdfHm(x.totals.weightedMinutes, '0:00') },
      { header: 'İzin', width: 32, align: 'right', value: (x) => String(x.totals.leaveDays) },
      { header: 'Devamsız', width: 40, align: 'right', value: (x) => String(x.totals.absentDays) },
      { header: 'Açık kayıt', width: 40, align: 'right', value: (x) => String(x.totals.openDays) },
    ],
    r.rows,
    {
      fontSize: 7.5,
      cellTone: (x, i) => (i === 10 && x.totals.absentDays > 0 ? 'crit' : i === 11 && x.totals.openDays > 0 ? 'warn' : null),
      totals: [
        'Toplam',
        String(r.rows.reduce((s, x) => s + x.totals.workedDays, 0)),
        pdfHm(r.rows.reduce((s, x) => s + x.totals.netMinutes, 0), '0:00'),
        pdfHm(r.rows.reduce((s, x) => s + x.totals.regularMinutes, 0), '0:00'),
        pdfHm(r.rows.reduce((s, x) => s + x.totals.overtimeMinutes, 0)),
        pdfHm(r.rows.reduce((s, x) => s + x.approvedOvertimeMinutes, 0)),
        pdfHm(r.rows.reduce((s, x) => s + x.totals.restDayWorkMinutes, 0)),
        pdfHm(r.rows.reduce((s, x) => s + x.totals.holidayWorkMinutes, 0)),
        pdfHm(r.rows.reduce((s, x) => s + x.totals.weightedMinutes, 0), '0:00'),
        String(r.rows.reduce((s, x) => s + x.totals.leaveDays, 0)),
        String(r.rows.reduce((s, x) => s + x.totals.absentDays, 0)),
        String(r.rows.reduce((s, x) => s + x.totals.openDays, 0)),
      ],
    },
  );

  const s = r.settings;
  pdf.heading('Hesap ayarları');
  pdf.keyValues([
    ['Günlük normal çalışma', s.dailyLimitMinutes === null ? 'Sınır yok' : `${pdfHm(s.dailyLimitMinutes)} saat`],
    ['Haftalık normal çalışma', s.weeklyLimitMinutes === null ? 'Sınır yok' : `${pdfHm(s.weeklyLimitMinutes)} saat`],
    ['Hafta tatili (işletme)', s.weeklyRestDay ? WEEKDAY_LABEL[s.weeklyRestDay] : 'Yok'],
    ['Katsayılar', `Fazla mesai ${pct(s.overtimeRatePct)} · hafta tatili ${pct(s.restDayRatePct)} · resmi tatil ${pct(s.holidayRatePct)}`],
  ]);
  const holidays = r.days.filter((d) => d.holiday);
  if (holidays.length) pdf.paragraph(`Resmi tatiller: ${holidays.map((d) => `${pdfDate(d.day, false)} (${d.holiday})`).join(', ')}`, { muted: true });
  pdf.paragraph(
    `İzin türleri: ${Object.values(LEAVE_TYPE_LABEL).join(', ')}. Fazla mesai, günlük ve haftalık normal çalışmayı aşan süredir; "Onaylı F.M." yöneticinin onayladığı fazla mesai kayıtlarıdır.`,
    { muted: true },
  );

  pdf.ensure(70);
  const d = pdf.doc;
  const y = d.y + 18;
  const w = (pdf.width - 40) / 2;
  for (const [i, label] of ['Düzenleyen (ad, imza)', 'İşveren / yetkili (ad, imza)'].entries()) {
    const x = pdf.left + i * (w + 40);
    d.moveTo(x, y + 30).lineTo(x + w, y + 30).lineWidth(0.6).strokeColor('#D3D0C9').stroke();
    d.font('R').fontSize(7.5).fillColor('#6E6B65').text(label, x, y + 34, { width: w, lineBreak: false });
  }
  d.y = y + 50;
  return pdf.toBuffer();
}
