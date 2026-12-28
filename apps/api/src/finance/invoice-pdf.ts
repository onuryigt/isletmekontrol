/**
 * cari2: belge PDF'i (fatura, irsaliye, ödeme, tahsilat). Kendi düzenimiz;
 * resmi e-belge görüntüsü değildir.
 *
 * İrsaliyede fiyat sütunu yoktur: sevk tarihi, gönderen / alıcı, kalemler,
 * miktar ve birim ile "Teslim eden / Teslim alan" imza alanları basılır.
 */
import { fileSlug, PdfColumn, pdfDate, pdfMoney, PdfReport } from '../pdf/pdf';
import { t, type Lang } from '../i18n/dictionary';
import { invoiceKindL, invoiceStatusL } from './finance-i18n';
import { InvoiceKind, InvoiceStatus, isMoneyDoc } from './ledger';

export interface InvoicePdfParty {
  name: string;
  taxId?: string | null;
  taxOffice?: string | null;
  address?: string | null;
}

export interface InvoicePdfLine {
  productName: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  vatRate: number;
  discount: number;
  base: number;
  vat: number;
  total: number;
}

export interface InvoicePdfData {
  kind: InvoiceKind;
  isReturn: boolean;
  status: InvoiceStatus;
  documentNo: string;
  documentDate: string;
  dueDate: string | null;
  description: string | null;
  branchName: string;
  /** Belgeyi kesen / gönderen taraf (alışta tedarikçi, satışta işletme). */
  sender: InvoicePdfParty;
  receiver: InvoicePdfParty;
  lines: InvoicePdfLine[];
  subtotal: number;
  discount: number;
  vatTotal: number;
  withheldVat: number;
  shipping: number;
  rounding: number;
  grandTotal: number;
  settlementDiscount: number;
  paymentMethodLabel: string | null;
  generatedAt: Date;
  timeZone: string;
}

const qtyFmt = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 });
const unitPriceTl = (kurus: number) => pdfMoney(Math.round(kurus));

/** Dosya adı (ASCII, HTTP başlığına girer). */
export function invoicePdfFilename(d: Pick<InvoicePdfData, 'kind' | 'documentNo'>): string {
  const prefix: Record<InvoiceKind, string> = { SALES: 'fatura', PURCHASE: 'fatura', PAYMENT: 'odeme', COLLECTION: 'tahsilat', DISPATCH: 'irsaliye' };
  return `${prefix[d.kind]}-${fileSlug(d.documentNo) || 'belge'}.pdf`;
}

const partyText = (p: InvoicePdfParty) => [p.name, p.taxId ? `VKN/TCKN ${p.taxId}${p.taxOffice ? ` (${p.taxOffice})` : ''}` : null, p.address].filter(Boolean).join(' · ');

export async function buildInvoicePdf(d: InvoicePdfData, lang: Lang = 'tr'): Promise<Buffer> {
  const dispatch = d.kind === 'DISPATCH';
  const title = d.isReturn ? t(lang, '{kind} (iade)', { kind: invoiceKindL(lang, d.kind) }) : invoiceKindL(lang, d.kind);
  const pdf = new PdfReport({
    title,
    subtitle: t(lang, 'Belge no {no}', { no: d.documentNo }),
    meta: [
      [dispatch ? t(lang, 'Sevk tarihi') : t(lang, 'Belge tarihi'), pdfDate(d.documentDate, true, lang)],
      ...(d.dueDate ? ([[t(lang, 'Vade'), pdfDate(d.dueDate, true, lang)]] as [string, string][]) : []),
      [t(lang, 'Şube'), d.branchName],
      [t(lang, 'Durum'), invoiceStatusL(lang, d.status)],
    ],
    footerNote: t(lang, 'Bilgi amaçlı belge çıktısıdır; e-fatura / e-irsaliye yerine geçmez.'),
    generatedAt: d.generatedAt,
    timeZone: d.timeZone,
    lang,
  });

  pdf.heading(dispatch ? t(lang, 'Gönderen ve alıcı') : t(lang, 'Taraflar'));
  pdf.keyValues([
    [dispatch ? t(lang, 'Gönderen') : t(lang, 'Düzenleyen'), partyText(d.sender)],
    [t(lang, 'Alıcı'), partyText(d.receiver)],
  ]);
  if (d.description) pdf.paragraph(t(lang, 'Açıklama: {text}', { text: d.description }));

  if (isMoneyDoc(d.kind)) {
    pdf.heading(t(lang, 'Tutar'));
    const pairs: [string, string][] = [[d.kind === 'COLLECTION' ? t(lang, 'Tahsil edilen') : t(lang, 'Ödenen'), pdfMoney(d.grandTotal)]];
    if (d.paymentMethodLabel) pairs.push([t(lang, 'Ödeme şekli'), d.paymentMethodLabel]);
    if (d.settlementDiscount > 0) {
      pairs.push([t(lang, 'İskonto'), pdfMoney(d.settlementDiscount)]);
      pairs.push([t(lang, 'Hesaptan kapanan'), pdfMoney(d.grandTotal + d.settlementDiscount)]);
    }
    pdf.keyValues(pairs);
    pdf.signatures([t(lang, 'Teslim eden (ödeyen)'), t(lang, 'Teslim alan')]);
    return pdf.toBuffer();
  }

  type Row = InvoicePdfLine & { no: number };
  const rows: Row[] = d.lines.map((l, i) => ({ ...l, no: i + 1 }));
  const columns: PdfColumn<Row>[] = dispatch
    ? [
        { header: '#', width: 4, align: 'right', value: (r) => String(r.no) },
        { header: t(lang, 'Ürün / hizmet'), width: 60, value: (r) => r.productName },
        { header: t(lang, 'Miktar'), width: 14, align: 'right', value: (r) => qtyFmt.format(r.quantity) },
        { header: t(lang, 'Birim'), width: 12, value: (r) => r.unit },
      ]
    : [
        { header: '#', width: 4, align: 'right', value: (r) => String(r.no) },
        { header: t(lang, 'Ürün / hizmet'), width: 34, value: (r) => r.productName },
        { header: t(lang, 'Miktar'), width: 9, align: 'right', value: (r) => qtyFmt.format(r.quantity) },
        { header: t(lang, 'Birim'), width: 7, value: (r) => r.unit },
        { header: t(lang, 'Birim fiyat'), width: 11, align: 'right', value: (r) => unitPriceTl(r.unitPrice) },
        { header: t(lang, 'İskonto'), width: 9, align: 'right', value: (r) => (r.discount ? pdfMoney(r.discount) : '') },
        { header: t(lang, 'KDV %'), width: 6, align: 'right', value: (r) => String(r.vatRate) },
        { header: t(lang, 'Matrah'), width: 11, align: 'right', value: (r) => pdfMoney(r.base) },
        { header: t(lang, 'Toplam'), width: 11, align: 'right', value: (r) => pdfMoney(r.total) },
      ];
  pdf.heading(dispatch ? t(lang, 'Sevk edilen kalemler') : t(lang, 'Kalemler'));
  pdf.table(columns, rows, {
    empty: t(lang, 'Kalem yok.'),
    ...(dispatch ? { totals: ['', t(lang, '{n} kalem', { n: rows.length }), '', ''] } : {}),
  });

  if (!dispatch) {
    const pairs: [string, string][] = [[t(lang, 'Ara toplam (KDV hariç)'), pdfMoney(d.subtotal)]];
    if (d.discount) pairs.push([t(lang, 'Fatura iskontosu'), pdfMoney(d.discount)]);
    if (d.shipping) pairs.push([t(lang, 'Kargo / nakliye'), pdfMoney(d.shipping)]);
    pairs.push([t(lang, 'KDV'), pdfMoney(d.vatTotal)]);
    if (d.withheldVat) pairs.push([t(lang, 'Tevkif edilen KDV'), `-${pdfMoney(d.withheldVat)}`]);
    if (d.rounding) pairs.push([t(lang, 'Yuvarlama'), pdfMoney(d.rounding)]);
    pairs.push([d.withheldVat ? t(lang, 'Ödenecek tutar') : t(lang, 'Genel toplam'), pdfMoney(d.grandTotal)]);
    pdf.keyValues(pairs);
  }
  pdf.signatures(dispatch ? [t(lang, 'Teslim eden'), t(lang, 'Teslim alan')] : [t(lang, 'Düzenleyen'), t(lang, 'Teslim alan')]);
  return pdf.toBuffer();
}
