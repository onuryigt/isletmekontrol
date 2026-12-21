/**
 * Vardiya listesinin sunucuda üretilen PDF'i (kapanış turu, k-egitim).
 *
 * Yatay A4. Üstte dönem özeti (kişi, vardiya, toplam saat, günlük en çok
 * kişi), ardından kişi × gün tablosu: hücrede vardiya saatleri, sağda kişinin
 * toplamı, altta günlük çalışan kişi ve saat. İsteğe bağlı olarak:
 *
 * - `weekly`: uzun dönem haftalara bölünür (her hafta ayrı tablo; aylık liste
 *   panoya asılırken okunur kalır). 10 günden uzun dönemde varsayılan budur.
 * - `signatures`: altta "Hazırlayan" ve "Şube müdürü" imza kutuları.
 *
 * Saatler şubenin saat dilimindedir; gece yarısını geçen vardiya başladığı
 * günde yazılır.
 */
import { fileSlug, PdfColumn, pdfDate, PdfReport } from '../pdf/pdf';

export interface ShiftListForPdf {
  from: string;
  to: string;
  timeZone: string;
  days: string[];
  title: string;
  rows: { membershipId: string; personName: string; roleName: string; shiftCount: number; totalMinutes: number; cells: Record<string, { text: string; minutes: number }> }[];
  dayTotals: Record<string, { people: number; minutes: number }>;
  totals: { people: number; shiftCount: number; totalMinutes: number };
}

const WEEKDAY = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];

/** Dakika → "7,5 sa" (0 ise boş). */
export function hoursText(minutes: number): string {
  if (!minutes) return '';
  const h = Math.round((minutes / 60) * 100) / 100;
  return `${h.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} sa`;
}

/** Günleri pazartesi başlangıçlı haftalara böler (ilk ve son hafta eksik olabilir). */
export function splitWeeks(days: string[]): string[][] {
  const weeks: string[][] = [];
  for (const d of days) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (weeks.length === 0 || wd === 1) weeks.push([]);
    weeks[weeks.length - 1].push(d);
  }
  return weeks;
}

export function shiftListPdfName(r: Pick<ShiftListForPdf, 'from' | 'to' | 'title'>): string {
  return `vardiya-listesi-${fileSlug(r.title)}-${r.from}_${r.to}.pdf`;
}

export async function shiftListPdf(r: ShiftListForPdf, opts: { now: Date; weekly?: boolean; signatures?: boolean }): Promise<Buffer> {
  const weekly = opts.weekly ?? r.days.length > 10;
  const pdf = new PdfReport({
    title: 'Vardiya listesi',
    subtitle: r.from === r.to ? pdfDate(r.from) : `${pdfDate(r.from)} – ${pdfDate(r.to)}`,
    meta: [
      ['Kapsam', r.title],
      ['Saat dilimi', r.timeZone],
    ],
    landscape: true,
    footerNote: 'Planlanan vardiyalardır; gerçekleşen giriş-çıkış için puantaj cetveline bakın.',
    generatedAt: opts.now,
    timeZone: r.timeZone,
  });
  const dayTotal = (d: string) => r.dayTotals[d] ?? { people: 0, minutes: 0 };
  const busiest = r.days.reduce((best, d) => (dayTotal(d).people > (best ? dayTotal(best).people : -1) ? d : best), '' as string);
  pdf.stats([
    { label: 'Kişi', value: String(r.totals.people) },
    { label: 'Vardiya', value: String(r.totals.shiftCount) },
    { label: 'Toplam saat', value: hoursText(r.totals.totalMinutes) || '0 sa' },
    { label: 'En kalabalık gün', value: busiest && dayTotal(busiest).people ? `${dayTotal(busiest).people} kişi` : '—', note: busiest && dayTotal(busiest).people ? pdfDate(busiest, false) : undefined },
  ]);

  type Row = ShiftListForPdf['rows'][number];
  const groups = weekly ? splitWeeks(r.days) : [r.days];
  groups.forEach((days, i) => {
    if (groups.length > 1) pdf.heading(`${i + 1}. hafta · ${pdfDate(days[0], false)} – ${pdfDate(days[days.length - 1], false)}`);
    const rows = r.rows.filter((x) => days.some((d) => x.cells[d]));
    const minutesIn = (x: Row) => days.reduce((s, d) => s + (x.cells[d]?.minutes ?? 0), 0);
    const columns: PdfColumn<Row>[] = [
      { header: 'Kişi', width: 2.2, value: (x) => x.personName },
      { header: 'Rol', width: 1.4, value: (x) => x.roleName },
      ...days.map((d) => {
        const date = new Date(`${d}T00:00:00Z`);
        return { header: `${d.slice(8, 10)} ${WEEKDAY[date.getUTCDay()]}`, width: 1.25, align: 'center' as const, value: (x: Row) => x.cells[d]?.text ?? '' };
      }),
      { header: 'Toplam', width: 1, align: 'right', value: (x) => hoursText(minutesIn(x)) },
    ];
    const total = days.reduce((s, d) => s + dayTotal(d).minutes, 0);
    pdf.table(columns, rows, {
      fontSize: days.length > 10 ? 6 : 7.5,
      empty: 'Bu dönemde planlanmış vardiya yok.',
      totals: ['Günlük toplam', '', ...days.map((d) => (dayTotal(d).people ? `${dayTotal(d).people} kişi · ${hoursText(dayTotal(d).minutes)}` : '')), hoursText(total)],
    });
  });
  if (opts.signatures) pdf.signatures(['Hazırlayan', 'Şube müdürü']);
  return pdf.toBuffer();
}
