/**
 * cari2: belge PDF'i (fatura, irsaliye, ödeme, tahsilat). Kendi düzenimiz;
 * resmi e-belge görüntüsü değildir.
 *
 * İrsaliyede fiyat sütunu yoktur: sevk tarihi, gönderen / alıcı, kalemler,
 * miktar ve birim ile "Teslim eden / Teslim alan" imza alanları basılır.
 */
import { fileSlug, PdfColumn, pdfDate, pdfMoney, PdfReport } from '../pdf/pdf';
import { INVOICE_KIND_LABEL, INVOICE_STATUS_LABEL, InvoiceKind, InvoiceStatus, isMoneyDoc } from './ledger';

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

export async function buildInvoicePdf(d: InvoicePdfData): Promise<Buffer> {
  const dispatch = d.kind === 'DISPATCH';
  const title = `${INVOICE_KIND_LABEL[d.kind]}${d.isReturn ? ' (iade)' : ''}`;
  const pdf = new PdfReport({
    title,
    subtitle: `Belge no ${d.documentNo}`,
    meta: [
      [dispatch ? 'Sevk tarihi' : 'Belge tarihi', pdfDate(d.documentDate)],
      ...(d.dueDate ? ([['Vade', pdfDate(d.dueDate)]] as [string, string][]) : []),
      ['Şube', d.branchName],
      ['Durum', INVOICE_STATUS_LABEL[d.status]],
    ],
    footerNote: 'Bilgi amaçlı belge çıktısıdır; e-fatura / e-irsaliye yerine geçmez.',
    generatedAt: d.generatedAt,
    timeZone: d.timeZone,
  });

  pdf.heading(dispatch ? 'Gönderen ve alıcı' : 'Taraflar');
  pdf.keyValues([
    [dispatch ? 'Gönderen' : 'Düzenleyen', partyText(d.sender)],
    [dispatch ? 'Alıcı' : 'Alıcı', partyText(d.receiver)],
  ]);
  if (d.description) pdf.paragraph(`Açıklama: ${d.description}`);

  if (isMoneyDoc(d.kind)) {
    pdf.heading('Tutar');
    const pairs: [string, string][] = [[d.kind === 'COLLECTION' ? 'Tahsil edilen' : 'Ödenen', pdfMoney(d.grandTotal)]];
    if (d.paymentMethodLabel) pairs.push(['Ödeme şekli', d.paymentMethodLabel]);
    if (d.settlementDiscount > 0) {
      pairs.push(['İskonto', pdfMoney(d.settlementDiscount)]);
      pairs.push(['Hesaptan kapanan', pdfMoney(d.grandTotal + d.settlementDiscount)]);
    }
    pdf.keyValues(pairs);
    pdf.signatures(['Teslim eden (ödeyen)', 'Teslim alan']);
    return pdf.toBuffer();
  }

  type Row = InvoicePdfLine & { no: number };
  const rows: Row[] = d.lines.map((l, i) => ({ ...l, no: i + 1 }));
  const columns: PdfColumn<Row>[] = dispatch
    ? [
        { header: '#', width: 4, align: 'right', value: (r) => String(r.no) },
        { header: 'Ürün / hizmet', width: 60, value: (r) => r.productName },
        { header: 'Miktar', width: 14, align: 'right', value: (r) => qtyFmt.format(r.quantity) },
        { header: 'Birim', width: 12, value: (r) => r.unit },
      ]
    : [
        { header: '#', width: 4, align: 'right', value: (r) => String(r.no) },
        { header: 'Ürün / hizmet', width: 34, value: (r) => r.productName },
        { header: 'Miktar', width: 9, align: 'right', value: (r) => qtyFmt.format(r.quantity) },
        { header: 'Birim', width: 7, value: (r) => r.unit },
        { header: 'Birim fiyat', width: 11, align: 'right', value: (r) => unitPriceTl(r.unitPrice) },
        { header: 'İskonto', width: 9, align: 'right', value: (r) => (r.discount ? pdfMoney(r.discount) : '') },
        { header: 'KDV %', width: 6, align: 'right', value: (r) => String(r.vatRate) },
        { header: 'Matrah', width: 11, align: 'right', value: (r) => pdfMoney(r.base) },
        { header: 'Toplam', width: 11, align: 'right', value: (r) => pdfMoney(r.total) },
      ];
  pdf.heading(dispatch ? 'Sevk edilen kalemler' : 'Kalemler');
  pdf.table(columns, rows, {
    empty: 'Kalem yok.',
    ...(dispatch ? { totals: ['', `${rows.length} kalem`, '', ''] } : {}),
  });

  if (!dispatch) {
    const pairs: [string, string][] = [['Ara toplam (KDV hariç)', pdfMoney(d.subtotal)]];
    if (d.discount) pairs.push(['Fatura iskontosu', pdfMoney(d.discount)]);
    if (d.shipping) pairs.push(['Kargo / nakliye', pdfMoney(d.shipping)]);
    pairs.push(['KDV', pdfMoney(d.vatTotal)]);
    if (d.rounding) pairs.push(['Yuvarlama', pdfMoney(d.rounding)]);
    pairs.push(['Genel toplam', pdfMoney(d.grandTotal)]);
    pdf.keyValues(pairs);
  }
  pdf.signatures(dispatch ? ['Teslim eden', 'Teslim alan'] : ['Düzenleyen', 'Teslim alan']);
  return pdf.toBuffer();
}
