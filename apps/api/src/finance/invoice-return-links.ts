/** Faturaya bağlı iadelerin okunması ve korunması; hesap `invoice-returns.ts` içindedir. */
import { ConflictException } from '@nestjs/common';
import type { LedgerInvoice, LedgerInvoiceLine } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { ReturnRemaining, ReturnSource, returnState, TakenReturn } from './invoice-returns';
import { INVOICE_STATUS_LABEL, InvoiceStatus } from './ledger';
import { dayOf } from './ledger-common';
import type { InvoiceLineDto, UpdateInvoiceDto } from './ledger.dto';
import { labelText } from '../i18n/label-text';

type Header = Pick<LedgerInvoice, 'id' | 'shipping' | 'shippingVat' | 'shippingVatRate' | 'rounding' | 'grandTotal'>;

export const sourceOf = (i: Header, lines: LedgerInvoiceLine[]): ReturnSource => ({ ...i, lines: lines.map((l) => ({ ...l, quantity: Number(l.quantity) })) });

/** Asıl faturayı tutan iadeler: iptal edilenler ve silinenler dışında hepsi. */
export async function liveReturns(tx: Tx, invoiceIds: string[]) {
  if (!invoiceIds.length) return [];
  return tx.ledgerInvoice.findMany({
    where: { returnOfId: { in: invoiceIds }, deletedAt: null, status: { not: 'CANCELLED' } },
    include: { lines: true },
    orderBy: { createdAt: 'asc' },
  });
}
export type LiveReturn = Awaited<ReturnType<typeof liveReturns>>[number];

export const takenOf = (rows: LiveReturn[]): TakenReturn[] => rows.map((r) => ({ ...r, linked: r.returnSource === 'LINKED', lines: r.lines.map((l) => ({ ...l, lineId: l.returnOfLineId ?? l.differenceOfLineId, difference: !!l.differenceOfLineId, quantity: Number(l.quantity) })) }));

export interface InvoiceReturns {
  remaining: ReturnRemaining;
  returns: LiveReturn[];
}

/** İadesi olan faturaların kalanı. İadesi olmayan fatura sonuçta yer almaz. */
export async function returnsOf(tx: Tx, invoices: Header[]): Promise<Map<string, InvoiceReturns>> {
  const all = await liveReturns(tx, invoices.map((i) => i.id));
  const ids = new Set(all.map((r) => r.returnOfId));
  if (!ids.size) return new Map();
  const lines = await tx.ledgerInvoiceLine.findMany({ where: { invoiceId: { in: [...ids] as string[] } } });
  return new Map(
    invoices.filter((i) => ids.has(i.id)).map((i) => {
      const returns = all.filter((r) => r.returnOfId === i.id);
      return [i.id, { returns, remaining: returnState(sourceOf(i, lines.filter((l) => l.invoiceId === i.id)), takenOf(returns)) }];
    }),
  );
}

export const returnRef = (r: Pick<LedgerInvoice, 'id' | 'documentNo' | 'documentDate' | 'status' | 'grandTotal' | 'returnSource'>) => ({
  id: r.id,
  documentNo: r.documentNo,
  documentDate: dayOf(r.documentDate),
  status: r.status,
  statusLabel: labelText(INVOICE_STATUS_LABEL[r.status as InvoiceStatus]),
  grandTotal: r.grandTotal,
  link: r.returnSource,
});

/** İadesi duran faturanın onayı kaldırılırsa iade karşılıksız kalırdı. Asıl fatura kilitliyken çağrılır. */
export async function assertNoReturns(tx: Tx, invoiceId: string) {
  const rows = await liveReturns(tx, [invoiceId]);
  if (!rows.length) return;
  throw new ConflictException({
    statusCode: 409,
    code: 'INVOICE_HAS_RETURNS',
    message: tmsg('Bu faturanın {count} iadesi var ({list}). Önce iadeleri iptal edin ya da silin; elle bağlanan iadenin bağını kaldırmanız yeter.', { count: rows.length, list: rows.map((r) => r.documentNo).join(', ') }),
    returns: rows.map(returnRef),
  });
}

/**
 * Para birimi ve e-belge bilgisi: iadede asıl faturanınki izlenir. İade
 * e-Faturası temel fatura senaryosuyla kesilir; e-Arşiv e-Arşiv kalır.
 */
export async function eDocumentOf(tx: Tx, i: Pick<LedgerInvoice, 'id' | 'isReturn' | 'returnOfId'>, forReturn = i.isReturn) {
  const doc = await tx.incomingEInvoice.findFirst({
    where: { invoiceId: i.returnOfId ?? i.id },
    select: { uuid: true, documentNo: true, issueDate: true, profile: true, typeCode: true, currency: true },
  });
  if (!doc) return { currency: 'TRY', eDocument: null };
  const { currency, issueDate, ...rest } = doc;
  const own = { ...rest, issueDate: dayOf(issueDate) };
  if (!forReturn || (i.isReturn && !i.returnOfId)) return { currency, eDocument: { typeCode: doc.typeCode, profile: doc.profile, original: null, uuid: doc.uuid } };
  return { currency, eDocument: { typeCode: 'IADE', profile: doc.profile?.toUpperCase().startsWith('EARSIV') ? doc.profile : 'TEMELFATURA', original: own } };
}

export function returnLocked(message = 'Bu iade asıl faturaya bağlı; kalemleri, tutarları ve carisi değişmez. Değiştirmek için iadeyi silip asıl faturadan yeniden açın; elle bağlandıysa önce bağını kaldırın.'): never {
  throw new ConflictException({ statusCode: 409, code: 'RETURN_LOCKED', message });
}

/**
 * Bağlı iadede yalnız belge bilgisi (numara, tarih, açıklama, etiket) düzeltilir.
 * Ekran bütün formu geri gönderir: değişmeyen alan sorun değildir.
 */
export function linkedReturnEdit(row: LedgerInvoice, lines: LedgerInvoiceLine[], dto: UpdateInvoiceDto): UpdateInvoiceDto {
  const same = <K extends keyof UpdateInvoiceDto & keyof LedgerInvoice>(...keys: K[]) => keys.every((k) => dto[k] === undefined || dto[k] === (row[k] as unknown));
  // Birim fiyat ekranda tam kuruşa yuvarlanabilir; tutarlar zaten yeniden hesaplanmaz.
  const sameLine = (a: InvoiceLineDto, b: LedgerInvoiceLine | undefined) =>
    !!b && a.productName.trim() === b.productName && a.quantity === Number(b.quantity) && Math.abs(a.unitPrice - Number(b.unitPrice)) < 1 && a.vatRate === b.vatRate && (a.discount ?? 0) === b.discount && (a.otv ?? 0) === b.otv &&
    (['withholdingCode', 'withholdingRate', 'exemptionCode'] as const).every((k) => a[k] === undefined || a[k] === b[k]);
  const kept =
    same('isReturn', 'partyType', 'partyId', 'counterBranchId', 'stockWarehouseId', 'discount', 'shipping', 'rounding') &&
    (!row.shipping || same('shippingVatRate')) &&
    (!dto.lines || (dto.lines.length === lines.length && dto.lines.every((l, i) => sameLine(l, lines[i]))));
  if (!kept) returnLocked();
  const { documentNo, documentDate, dueDate, description, tagIds, submit } = dto;
  return { documentNo, documentDate, dueDate, description, tagIds, submit };
}
