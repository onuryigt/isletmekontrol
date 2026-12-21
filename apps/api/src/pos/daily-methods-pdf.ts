/**
 * Günlük hesap tablosunun PDF çıktısı (denetim-b madde 22).
 *
 * Yatay A4: üstte dönem özeti (adisyon, satış, tahsilat, ödenmez, ortalama
 * adisyon), ardından gün gün tablo. Ödeme yöntemleri sütun olur; sayfaya
 * sığması için en büyük altı yöntem ayrı, kalanı "Diğer" sütununda toplanır
 * (her yöntemin tutarı ve payı alttaki yöntem tablosunda eksiksiz durur).
 * Alt satır dönem toplamıdır. Açık adisyon varsa uyarı yazılır: o adisyonlar
 * kapanana kadar iş gününe girmez.
 */
import type { DailyMethod, ReportOut } from './payment-reports.service';
import { t } from '../i18n/dictionary';
import type { Lang } from '../i18n/language';
import { fileSlug, PdfColumn, pdfDate, pdfMoney, PdfReport } from '../pdf/pdf';

type Day = Record<string, unknown> & { methods?: Record<string, number> };

/** Ayrı sütun olarak gösterilecek en çok yöntem sayısı (kalanı "Diğer"). */
export const PDF_METHOD_COLUMNS = 6;

const n = (v: unknown) => Number(v ?? 0);

/** Yöntemleri sütunlara böler: ilk `max` tahsilat yöntemi ayrı, kalanı "Diğer". Ödenmez her zaman ayrıdır. */
export function splitMethods(methods: DailyMethod[], max = PDF_METHOD_COLUMNS) {
  const paid = methods.filter((m) => !m.unpaid);
  const unpaid = methods.filter((m) => m.unpaid);
  if (paid.length <= max) return { shown: [...paid, ...unpaid], other: [] as DailyMethod[] };
  return { shown: [...paid.slice(0, max - 1), ...unpaid], other: paid.slice(max - 1) };
}

export function dailyMethodsPdfName(out: Pick<ReportOut, 'range'>, scopeLabel: string) {
  const range = out.range ? `-${out.range.fromDay}_${out.range.toDay}` : '';
  return `gunluk-hesap-${fileSlug(scopeLabel)}${range}.pdf`;
}

export async function dailyMethodsPdf(out: ReportOut, opts: { scopeLabel: string; timeZone: string; now: Date; lang?: Lang }): Promise<Buffer> {
  const L: Lang = opts.lang ?? 'tr';
  const methods = (out.methods ?? []) as DailyMethod[];
  const rows = out.rows as Day[];
  const totals = (out.totals ?? {}) as Record<string, number>;
  const { shown, other } = splitMethods(methods);
  const otherKeys = new Set(other.map((m) => m.key));
  const range = out.range;
  const pdf = new PdfReport({
    title: t(L, 'Günlük hesap'),
    subtitle: range ? (range.fromDay === range.toDay ? pdfDate(range.fromDay) : `${pdfDate(range.fromDay)} – ${pdfDate(range.toDay)}`) : undefined,
    meta: [
      [t(L, 'Kapsam'), opts.scopeLabel],
      [t(L, 'Gün'), String(rows.length)],
    ],
    landscape: true,
    footerNote: t(L, 'Kapanmış adisyonlar iş gününe göre; tutarlar KDV dahil, iadeler düşülmüş tahsilattır.'),
    generatedAt: opts.now,
    timeZone: opts.timeZone,
  });

  const tickets = n(totals.ticketCount);
  pdf.stats([
    { label: t(L, 'Adisyon'), value: String(tickets) },
    { label: t(L, 'Satış'), value: pdfMoney(n(totals.sales)) },
    { label: t(L, 'Tahsilat'), value: pdfMoney(n(totals.collected)) },
    { label: t(L, 'Ortalama adisyon'), value: tickets > 0 ? pdfMoney(Math.round(n(totals.sales) / tickets)) : '—' },
    { label: t(L, 'KDV'), value: pdfMoney(n(totals.tax)) },
    { label: t(L, 'Ödenmez'), value: pdfMoney(n(totals.unpaid)) },
    { label: t(L, 'İade'), value: pdfMoney(n(totals.refunded)) },
    { label: t(L, 'İptal + atık'), value: pdfMoney(n(totals.voided) + n(totals.waste)) },
  ]);
  const open = n(out.openTickets);
  if (open > 0) pdf.paragraph(t(L, 'Şu an {open} açık adisyon var; kapanana kadar bu tabloya girmez.', { open }), { muted: true });

  const money = (k: string): PdfColumn<Day>['value'] => (r) => pdfMoney(n(r[k]));
  const methodOf = (r: Day, key: string) => n(r.methods?.[key]);
  const columns: PdfColumn<Day>[] = [
    { header: t(L, 'İş günü'), width: 1.5, value: (r) => pdfDate(String(r.businessDate), false) },
    { header: t(L, 'Adisyon'), width: 0.8, align: 'right', value: (r) => String(n(r.ticketCount)) },
    { header: t(L, 'Satış'), width: 1.3, align: 'right', value: money('sales') },
    ...shown.map((m) => ({ header: m.name, width: 1.2, align: 'right' as const, value: (r: Day) => pdfMoney(methodOf(r, m.key)) })),
    ...(other.length ? [{ header: t(L, 'Diğer'), width: 1.1, align: 'right' as const, value: (r: Day) => pdfMoney([...otherKeys].reduce((a, k) => a + methodOf(r, k), 0)) }] : []),
    { header: t(L, 'Tahsilat'), width: 1.3, align: 'right', value: money('collected') },
    { header: t(L, 'KDV'), width: 1.1, align: 'right', value: money('tax') },
    { header: t(L, 'İndirim'), width: 1.1, align: 'right', value: money('discount') },
    { header: t(L, 'İkram'), width: 1.1, align: 'right', value: money('treat') },
    { header: t(L, 'İade'), width: 1.1, align: 'right', value: money('refunded') },
    { header: t(L, 'İptal'), width: 1.1, align: 'right', value: money('voided') },
    { header: t(L, 'Atık'), width: 1.1, align: 'right', value: money('waste') },
  ];
  const methodTotal = (m: DailyMethod) => pdfMoney(m.amount);
  const totalsRow = [
    t(L, 'Toplam'),
    String(tickets),
    pdfMoney(n(totals.sales)),
    ...shown.map(methodTotal),
    ...(other.length ? [pdfMoney(other.reduce((a, m) => a + m.amount, 0))] : []),
    pdfMoney(n(totals.collected)),
    pdfMoney(n(totals.tax)),
    pdfMoney(n(totals.discount)),
    pdfMoney(n(totals.treat)),
    pdfMoney(n(totals.refunded)),
    pdfMoney(n(totals.voided)),
    pdfMoney(n(totals.waste)),
  ];
  pdf.heading(t(L, 'Günler'));
  pdf.table<Day>(columns, rows, { fontSize: 7.5, totals: totalsRow, empty: t(L, 'Bu dönemde kapanmış adisyon yok.') });

  if (methods.length) {
    pdf.heading(t(L, 'Ödeme yöntemleri'));
    pdf.table<DailyMethod>(
      [
        { header: t(L, 'Yöntem'), width: 3, value: (m) => (m.unpaid ? t(L, '{name} (ödenmez)', { name: m.name }) : m.name) },
        { header: t(L, 'İşlem'), width: 1, align: 'right', value: (m) => String(m.count) },
        { header: t(L, 'Tutar'), width: 1.5, align: 'right', value: (m) => pdfMoney(m.amount) },
        { header: t(L, 'Tahsilattaki pay'), width: 1.5, align: 'right', value: (m) => (m.unpaid ? '—' : `%${m.share.toLocaleString('tr-TR')}`) },
      ],
      methods,
      { fontSize: 8.5, tone: (m) => (m.unpaid ? 'muted' : null) },
    );
  }
  return pdf.toBuffer();
}
