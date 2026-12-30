/**
 * Teslim farkı iade tutanağı (PDF): teslimde eksik ya da hasarlı gelen
 * satırlar, gönderen tarafa (tedarik eden depo/şube ya da işletme) iade ve
 * düzeltme için belge olarak çıkar. Kayıt yazmaz; transferin teslim
 * farkından üretilir. Faturalı (işletmeler arası) transferde fark faturası
 * kendiliğinden kesilmez; bu belge elle düzeltmeye dayanaktır.
 */
import { ConflictException } from '@nestjs/common';

import { fileSlug, pdfDate, pdfMoney, PdfReport } from '../pdf/pdf';
import type { ExportFile } from './stock-products.service';
import { REASON_LABEL, SHORTAGE_LABEL } from './stock-shipping';
import type { DifferenceReason } from './stock-shipping.dto';

type Line = {
  productName: string;
  productCode: string;
  quantity: number;
  unit: string;
  receivedQuantity: number | null;
  damagedQuantity: number | null;
  /** Kod; tutanak kişinin ekran dilinden bağımsız Türkçe yazılır. */
  differenceReason: string | null;
  differenceNote: string | null;
  lossAmount: number | null;
};

export interface DifferenceNoteInput {
  id: string;
  documentNo: string;
  status: string;
  transferDate: string;
  sourceBusinessName: string;
  sourceBranchName: string;
  sourceWarehouseName: string;
  targetBusinessName: string;
  targetBranchName: string;
  targetWarehouseName: string;
  crossBusiness: boolean;
  invoiced: boolean;
  receivedByName: string | null;
  shortageAction: string | null;
  receiveNote: string | null;
  lines: Line[];
}

const qty = (n: number) => n.toLocaleString('tr-TR', { maximumFractionDigits: 4 });

/** Satırın eksik ve hasarlı miktarı (gönderilen birimle). */
export function differenceOf(l: Pick<Line, 'quantity' | 'receivedQuantity' | 'damagedQuantity'>) {
  const received = l.receivedQuantity ?? l.quantity;
  const missing = Math.max(Math.round((l.quantity - received) * 10_000) / 10_000, 0);
  const extra = Math.max(Math.round((received - l.quantity) * 10_000) / 10_000, 0);
  const damaged = l.damagedQuantity ?? 0;
  return { missing, extra, damaged };
}

export async function differenceNotePdf(t: DifferenceNoteInput, opts: { showValue: boolean; timeZone: string }): Promise<ExportFile> {
  if (t.status !== 'RECEIVED') throw new ConflictException('İade tutanağı yalnız teslim alınmış transferde çıkar.');
  const rows = t.lines.map((l) => ({ l, ...differenceOf(l) })).filter((r) => r.missing > 0 || r.damaged > 0 || r.extra > 0);
  if (!rows.length) throw new ConflictException('Bu transferde teslim farkı yok.');
  const pdf = new PdfReport({
    title: `Teslim farkı iade tutanağı · ${t.documentNo}`,
    subtitle: `${t.sourceBusinessName} → ${t.targetBusinessName}`,
    meta: [
      ['Gönderen (iade edilecek taraf)', `${t.sourceBranchName} · ${t.sourceWarehouseName}`],
      ['Teslim alan', `${t.targetBranchName} · ${t.targetWarehouseName}`],
      ['Transfer tarihi', pdfDate(t.transferDate)],
      ['Teslim alan kişi', t.receivedByName ?? '–'],
      ['Eksik için yapılan', (t.shortageAction && SHORTAGE_LABEL[t.shortageAction as keyof typeof SHORTAGE_LABEL]) || '–'],
    ],
    footerNote: t.crossBusiness && t.invoiced ? 'Transfer faturalı: fark faturaya kendiliğinden yansımaz; bu tutanak düzeltme faturasına dayanaktır' : 'Belge stok kaydı yazmaz; stok düzeltmesi teslimde yapıldı',
    generatedAt: new Date(),
    timeZone: opts.timeZone,
  });
  type R = (typeof rows)[number];
  pdf.table<R>(
    [
      { header: 'Ürün', width: opts.showValue ? 140 : 180, value: (r) => `${r.l.productName} (${r.l.productCode})` },
      { header: 'Gönderilen', width: 60, align: 'right', value: (r) => `${qty(r.l.quantity)} ${r.l.unit}` },
      { header: 'Eksik', width: 50, align: 'right', value: (r) => (r.missing ? qty(r.missing) : '') },
      { header: 'Hasarlı (iade)', width: 60, align: 'right', value: (r) => (r.damaged ? qty(r.damaged) : '') },
      { header: 'Fazla', width: 45, align: 'right', value: (r) => (r.extra ? qty(r.extra) : '') },
      { header: 'Neden', width: opts.showValue ? 80 : 120, value: (r) => [r.l.differenceReason && REASON_LABEL[r.l.differenceReason as DifferenceReason], r.l.differenceNote].filter(Boolean).join(' · ') },
      ...(opts.showValue ? [{ header: 'Kayıp değeri', width: 60, align: 'right' as const, value: (r: R) => (r.l.lossAmount ? pdfMoney(r.l.lossAmount) : '') }] : []),
    ],
    rows,
    { empty: 'Fark yok' },
  );
  if (t.receiveNote) {
    pdf.heading('Teslim notu');
    pdf.paragraph(t.receiveNote);
  }
  pdf.paragraph('Hasarlı kalemler gönderene iade edilir; eksik kalemler için gönderen taraf kaydını düzeltir ya da eksik malı yeniden gönderir.', { muted: true });
  pdf.signatures(['Teslim eden', 'Teslim alan']);
  return {
    filename: `iade-tutanagi_${t.documentNo}_${fileSlug(t.sourceBranchName)}.pdf`,
    mime: 'application/pdf',
    body: await pdf.toBuffer(),
    meta: { transferId: t.id, documentNo: t.documentNo, lines: rows.length },
  };
}
