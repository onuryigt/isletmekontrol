/**
 * Ödemeler listesinin PDF çıktısı: süzgeçler, durum toplamları ve ödemeler.
 *
 * Toplamlar ekrandaki yanıtın `totals` alanından gelir (durum başına adet,
 * tutar, bahşiş), dosyada yeniden toplanmaz. Liste `PDF_ROWS` satırla
 * sınırlıdır; kesilirse yazılır, toplamlar bütün listeyi anlatmayı sürdürür.
 */
import { t } from '../i18n/dictionary';
import type { Lang } from '../i18n/language';
import { pdfDate, pdfMoney, PdfReport, pdfStamp } from '../pdf/pdf';
import type { PaymentReportQuery, ReportOut } from './payment-reports.service';

export const PDF_ROWS = 5_000;

type Row = Record<string, unknown>;
interface Total {
  count: number;
  amount: number;
  tip: number;
}
export interface PaymentsPdfLabels {
  status: Record<string, string>;
  source: Record<string, string>;
  match: Record<string, string>;
  kind: Record<string, string>;
}

/** Uygulanan süzgeçler, okunur biçimde; kimlik yerine ad yazılır. */
export function paymentFilters(q: PaymentReportQuery, out: ReportOut, labels: PaymentsPdfLabels, L: Lang): [string, string][] {
  const methods = ((out.options as { methods?: { id: string | null; name: string }[] } | undefined)?.methods ?? []) as { id: string | null; name: string }[];
  const only = (v: string | undefined, label: string): [string, string][] => (v === 'only' || v === 'exclude' ? [[t(L, label), t(L, v === 'only' ? 'Yalnız bunlar' : 'Hariç')]] : []);
  const one = (label: string, v: string | undefined): [string, string][] => (v?.trim() ? [[t(L, label), v.trim()]] : []);
  return [
    ...one('Durum', q.status?.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean).map((s) => t(L, labels.status[s] ?? s)).join(', ')),
    ...one('Ödeme yöntemi', q.methodId ? (methods.find((m) => m.id === q.methodId)?.name ?? '—') : undefined),
    ...one('Tür', q.kind ? t(L, labels.kind[q.kind] ?? q.kind) : undefined),
    ...one('Banka', q.bank),
    ...one('Kaynak', q.source ? t(L, labels.source[q.source] ?? q.source) : undefined),
    ...one('Sağlayıcı', q.provider),
    ...only(q.deleted, 'Silinen ödemeler'),
    ...only(q.offline, 'Çevrimdışı alınanlar'),
    ...one('Kart eşleme', q.match ? t(L, labels.match[q.match] ?? q.match) : undefined),
    ...one('Arama', q.q),
  ];
}

export async function paymentsPdf(out: ReportOut, q: PaymentReportQuery, opts: { scopeLabel: string; timeZone: string; now: Date; labels: PaymentsPdfLabels; lang?: Lang }): Promise<Buffer> {
  const L: Lang = opts.lang ?? 'tr';
  const { labels } = opts;
  const range = out.range!;
  const filters = paymentFilters(q, out, labels, L);
  const pdf = new PdfReport({
    title: t(L, 'Ödemeler'),
    subtitle: range.fromDay === range.toDay ? pdfDate(range.fromDay, true, L) : `${pdfDate(range.fromDay, true, L)} – ${pdfDate(range.toDay, true, L)}`,
    meta: [[t(L, 'Kapsam'), opts.scopeLabel], ...(filters.length ? filters : ([[t(L, 'Süzgeç'), t(L, 'Yok')]] as [string, string][]))],
    landscape: true,
    generatedAt: opts.now,
    timeZone: opts.timeZone,
    lang: L,
  });
  const totals = Object.entries((out.totals ?? {}) as Record<string, Total>);
  pdf.table<[string, Total]>(
    [
      { header: t(L, 'Durum'), width: 3, value: ([k]) => t(L, labels.status[k] ?? k) },
      { header: t(L, 'Ödeme'), width: 1, align: 'right', value: ([, v]) => String(v.count) },
      { header: t(L, 'Tutar'), width: 1.5, align: 'right', value: ([, v]) => pdfMoney(v.amount) },
      { header: t(L, 'Bahşiş'), width: 1.5, align: 'right', value: ([, v]) => pdfMoney(v.tip) },
    ],
    totals,
    { fontSize: 8.5, empty: t(L, 'Bu süzgeçlerle ödeme yok.') },
  );
  if (out.count > out.rows.length) pdf.paragraph(t(L, 'Listede en yeni {n} ödeme var; toplamlar {toplam} ödemenin tamamıdır. Bütün satırlar için Excel ya da CSV indirin.', { n: out.rows.length, toplam: out.count }), { muted: true });
  if (!out.rows.length) return pdf.toBuffer();
  const s = (k: string) => (r: Row) => String(r[k] ?? '');
  pdf.heading(t(L, 'Ödemeler'));
  pdf.table<Row>(
    [
      { header: t(L, 'Tarih'), width: 1.9, value: (r) => (r.createdAt instanceof Date ? pdfStamp(r.createdAt, opts.timeZone, L) : '') },
      { header: t(L, 'Şube'), width: 1.3, value: s('branchName') },
      { header: t(L, 'Fiş no'), width: 0.6, align: 'right', value: s('ticketNumber') },
      { header: t(L, 'Ödeme yöntemi'), width: 1.4, value: s('methodName') },
      { header: t(L, 'Tutar'), width: 1.1, align: 'right', value: (r) => pdfMoney(Number(r.amount ?? 0)) },
      { header: t(L, 'Bahşiş'), width: 0.9, align: 'right', value: (r) => (r.tip ? pdfMoney(Number(r.tip)) : '') },
      { header: t(L, 'Durum'), width: 1.1, value: (r) => t(L, String(r.statusLabel ?? '')) },
      { header: t(L, 'Banka'), width: 1.1, value: s('bankName') },
      { header: t(L, 'Kart son 4'), width: 0.7, value: s('cardLast4') },
      { header: t(L, 'Yetki kodu'), width: 0.9, value: s('authCode') },
      { header: t(L, 'Kaynak'), width: 1, value: (r) => t(L, String(r.sourceLabel ?? '')) },
      { header: t(L, 'Alan'), width: 1.2, value: s('takenByName') },
    ],
    out.rows,
    { fontSize: 7, tone: (r) => (r.deleted ? 'muted' : r.status === 'FAILED' ? 'crit' : null) },
  );
  return pdf.toBuffer();
}
