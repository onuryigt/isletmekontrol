/**
 * s-ai: asistan sohbetine yüklenen faturadan taslak (saf mantık).
 *
 * Okuyucunun (`finance/e-belge`) döndüğü taslak, fatura servisinin beklediği
 * gövdeye çevrilir. Belgede numara ya da tarih okunamadıysa yer tutucu
 * verilir ve uyarıya yazılır: taslak kesinleşmez, kişi formda düzeltir.
 */
import { type InvoiceDraft, VAT_ROUNDED } from '../finance/e-belge/ubl';
import { applyResolved, type ResolvedLine } from '../finance/line-matches.service';
import { fmtTl } from './write-tools';

export interface AssistantDraftInput {
  draft: InvoiceDraft;
  branchId: string;
  kind: 'PURCHASE' | 'SALES';
  /** Vergi numarasından bulunan tedarikçi (yalnız alışta kullanılır). */
  partyId: string | null;
  fileName: string;
  /** Bugün, işletmenin saat diliminde (YYYY-AA-GG). */
  today: string;
  /** Kalemlerin stok kartı eşleşmesi (alışta, Stok modülü açıksa); sıra taslaktaki sıradır. */
  resolved?: ResolvedLine[] | null;
  /** Yer tutucu belge numarası için zaman damgası. */
  now: Date;
}

export interface AssistantDraftBody {
  payload: Record<string, unknown>;
  summary: string;
  notes: string[];
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function placeholderDocNo(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `OKUNAN-${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}-${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}`;
}

export function draftToInvoiceBody(i: AssistantDraftInput): AssistantDraftBody {
  const d = i.draft;
  if (!d.lines.length) throw new Error('Belgede kalem okunamadı.');
  const notes = [...d.warnings];
  const documentNo = d.documentNo?.trim().slice(0, 60) || placeholderDocNo(i.now);
  if (!d.documentNo?.trim()) notes.push('Belge numarası okunamadı; geçici numara verildi, düzeltin.');
  const documentDate = d.documentDate && DAY_RE.test(d.documentDate) ? d.documentDate : i.today;
  if (documentDate !== d.documentDate) notes.push('Belge tarihi okunamadı; bugünün tarihi yazıldı, düzeltin.');
  const dueDate = d.dueDate && DAY_RE.test(d.dueDate) ? d.dueDate : null;
  const purchase = i.kind === 'PURCHASE';
  if (purchase && !i.partyId) notes.push(d.supplierName ? `Tedarikçi cari kartı bulunamadı (${d.supplierName}); taslakta cariyi seçin.` : 'Tedarikçi okunamadı; taslakta cariyi seçin.');
  const base = d.lines.map((l) => ({
    productName: l.productName.trim().slice(0, 160) || 'Kalem',
    quantity: Math.max(0.001, Math.round(l.quantity * 1000) / 1000),
    unit: (l.unit || 'Adet').slice(0, 20),
    unitPrice: Math.max(0, Math.round(l.unitPrice * 100) / 100),
    vatRate: Math.min(100, Math.max(0, Math.round(l.vatRate))),
    vatIncluded: !!l.vatIncluded,
    discount: Math.max(0, Math.round(l.discount || 0)),
  }));
  if (d.lines.some((l) => !Number.isInteger(l.vatRate))) notes.push(VAT_ROUNDED);
  const lines = base.map((l, n) => (i.resolved?.[n] ? applyResolved(l, i.resolved[n]) : l));
  const unmatched = i.resolved?.filter((r) => !r.match).length ?? 0;
  if (unmatched) notes.push(`${unmatched} kalem stok kartıyla eşleşmedi; stoğa girmesi için taslakta kart seçin.`);
  const payload: Record<string, unknown> = {
    branchId: i.branchId,
    kind: i.kind,
    partyType: purchase ? 'SUPPLIER' : 'CUSTOMER',
    partyId: purchase ? i.partyId : null,
    documentNo,
    documentDate,
    dueDate,
    isReturn: !!d.isReturn,
    description: `Asistana yüklenen belgeden okundu: ${i.fileName}`.slice(0, 500),
    discount: Math.max(0, Math.round(d.discount || 0)),
    // Fatura servisi en çok ±1 TL yuvarlama kabul eder (MAX_ROUNDING).
    rounding: Math.max(-100, Math.min(100, Math.round(d.rounding || 0))),
    lines,
  };
  const net = lines.reduce((s, l) => s + Math.round(l.quantity * l.unitPrice) - l.discount, 0);
  const summary = `${purchase ? 'Alış' : 'Satış'} faturası taslağı (asistana yüklenen belge), ${lines.length} satır, yaklaşık ${fmtTl(net)}`;
  return { payload, summary, notes };
}
