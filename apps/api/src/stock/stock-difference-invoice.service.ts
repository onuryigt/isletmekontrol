/**
 * Faturalı transferde teslim farkı: tam miktar üzerinden kesilmiş faturaya
 * karşılık, eksik ve hasarlı gelen kalemler için iki taraflı **taslak** iade
 * faturası açılır (hedefte alış iadesi, kaynakta satış iadesi). Kendiliğinden
 * onaylanmaz; kullanıcı fatura ekranından inceleyip onaylar. Kalemler stok
 * kartına bağlanmaz: stok düzeltmesi teslimde zaten yapıldı, onay ikinci kez
 * stok hareketi yazmaz. Teslim farkı tutanağı (PDF) iki taslağa da belge olarak
 * eklenir. Transfer başına iptal edilmemiş bir taslak çifti olur.
 */
import { ConflictException, ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { FinanceDocumentStorage } from '../finance/finance-document-storage';
import { computeInvoice, LineInput } from '../finance/ledger';
import { isModuleEnabled } from '../modules/module-state';
import { actorName, requireAny } from './stock-common';
import { seesTransferCost } from './cost-access';
import { differenceNotePdf, differenceOf } from './stock-difference-note';
import { dec } from './stock';
import { transferLineTotal } from './stock-calc';
import { lockRows } from './stock-locks';
import { tmsg } from '../i18n/msg';
import { invoiceUnitPrice, StockTransfersService } from './stock-transfers.service';

@Injectable()
export class StockDifferenceInvoiceService {
  constructor(
    private readonly db: PrismaService,
    private readonly transfers: StockTransfersService,
    @Optional() private readonly docs?: FinanceDocumentStorage,
  ) {}

  async createDraft(access: Access, transferId: string) {
    requireAny(access, ['STOCK_TRANSFER']);
    const t = await this.transfers.fullDetail(access, transferId);
    if (!access.coversBranch('STOCK_TRANSFER', { id: t.targetBranchId, businessId: t.targetBusinessId }))
      throw new ForbiddenException('Fark faturası taslağını teslim alan şube açar.');
    if (t.status !== 'RECEIVED') throw new ConflictException('Fark faturası yalnız teslim alınmış transferde açılır.');
    if (t.differenceDecision === 'PENDING') throw new ConflictException({ statusCode: 409, code: 'DIFFERENCE_PENDING', message: tmsg('Teslim farkı gönderenin kararını bekliyor; fark faturası karardan sonra açılır.') });
    if (!t.invoiced) throw new ConflictException('Transfer faturalı değil; fark için yalnız iade tutanağı çıkar.');
    const rows = t.lines.map((l) => ({ l, d: differenceOf(l) })).filter((r) => r.d.missing + r.d.damaged > 0);
    if (!rows.length) throw new ConflictException('Faturaya yansıyacak eksik ya da hasarlı kalem yok.');
    const pdfFile = await differenceNotePdf({ ...t, transferDate: String(t.transferDate).slice(0, 10) }, { showValue: true, timeZone: 'Europe/Istanbul' });
    const pdf = Buffer.isBuffer(pdfFile.body) ? pdfFile.body : Buffer.from(pdfFile.body);
    const written: string[] = [];
    try {
      return await this.db.run(access, async (tx) => {
        if (!(await isModuleEnabled(tx, 'FINANCE'))) throw new ConflictException({ statusCode: 409, code: 'MODULE_DISABLED', message: 'Fark faturası için ön muhasebe modülü açık olmalı.' });
        // Aynı transfere iki taslak açılmasın; transfer bu arada iptal edildiyse açılmaz.
        await lockRows(tx, 'stock_transfers', [transferId]);
        const now = await tx.stockTransfer.findUniqueOrThrow({ where: { id: transferId }, select: { status: true } });
        if (now.status !== 'RECEIVED') throw new ConflictException('Fark faturası yalnız teslim alınmış transferde açılır.');
        const open = await tx.ledgerInvoice.findFirst({ where: { differenceOfTransferId: transferId, deletedAt: null, status: { not: 'CANCELLED' } }, select: { id: true } });
        if (open) throw new ConflictException({ statusCode: 409, code: 'DIFFERENCE_DRAFT_EXISTS', message: 'Bu transfer için açık bir fark faturası taslağı zaten var.' });
        const inputs: LineInput[] = rows.map(({ l, d }) => {
          const q = d.missing + d.damaged;
          if (l.exactUnitPrice !== null) {
            // Kuruşun altı olan fiyat: tutar asıl fiyattan, faturadaki yuvarlama farkı iskontoya.
            const unitPrice = invoiceUnitPrice({ unitPrice: l.unitPrice ?? 0, exactUnitPrice: l.exactUnitPrice });
            return { quantity: q, unitPrice, vatRate: t.vatRate, discount: Math.max(0, Math.round(q * unitPrice) - transferLineTotal(q, dec(l.exactUnitPrice), l.discountBp)) };
          }
          const unitPrice = l.unitPrice ?? 0;
          const gross = Math.round(q * unitPrice);
          return { quantity: q, unitPrice, vatRate: t.vatRate, discount: Math.round((gross * l.discountBp) / 10_000) };
        });
        const calc = computeInvoice(inputs);
        const name = await actorName(tx, access);
        const make = async (kind: 'SALES' | 'PURCHASE', businessId: string, branchId: string, counterBranchId: string) => {
          const inv = await tx.ledgerInvoice.create({
            data: {
              accountId: access.accountId,
              businessId,
              branchId,
              kind,
              status: 'DRAFT',
              isReturn: true,
              partyType: 'BRANCH',
              counterBranchId,
              documentNo: `${t.documentNo}-F`,
              documentDate: new Date(`${String(t.transferDate).slice(0, 10)}T00:00:00Z`),
              description: `Teslim farkı (eksik/hasarlı) iadesi: ${t.documentNo}. Taslaktır; onaylayınca cariye yansır, stok hareketi yazmaz.`.slice(0, 300),
              differenceOfTransferId: transferId,
              subtotal: calc.subtotal,
              lineDiscountTotal: calc.lineDiscountTotal,
              discount: calc.discount,
              otvTotal: calc.otvTotal,
              vatTotal: calc.vatTotal,
              grandTotal: calc.grandTotal,
              vatBreakdown: calc.vatBreakdown as unknown as Prisma.InputJsonValue,
              createdById: access.membershipId,
              createdByName: name,
            },
          });
          await tx.ledgerInvoiceLine.createMany({
            data: rows.map(({ l, d }, i) => ({
              accountId: access.accountId,
              invoiceId: inv.id,
              sortOrder: i,
              productName: `${kind === 'PURCHASE' ? l.targetProductName : l.productName} (${[d.missing ? `eksik ${d.missing}` : '', d.damaged ? `hasarlı ${d.damaged}` : ''].filter(Boolean).join(', ')})`.slice(0, 200),
              quantity: inputs[i].quantity,
              unit: l.unit,
              unitPrice: inputs[i].unitPrice,
              vatRate: t.vatRate,
              ...calc.lines[i],
            })),
          });
          // Tutanak taslağa belge olarak bağlanır.
          if (this.docs) {
            const docId = randomUUID();
            const key = FinanceDocumentStorage.keyFor(access.accountId, inv.id, docId, 'pdf');
            await tx.financeDocument.create({ data: { id: docId, accountId: access.accountId, ownerType: 'INVOICE', ownerId: inv.id, storageKey: key, mimeType: 'application/pdf', sizeBytes: pdf.length, uploadedById: access.membershipId, uploadedByName: name } });
            await this.docs.save(key, pdf);
            written.push(key);
          }
          return { id: inv.id, kind, branchId, grandTotal: calc.grandTotal, status: 'DRAFT' as const };
        };
        const purchase = await make('PURCHASE', t.targetBusinessId, t.targetBranchId, t.sourceBranchId);
        const sales = await make('SALES', t.sourceBusinessId, t.sourceBranchId, t.targetBranchId);
        await audit(tx, access, { action: 'stock.transfer_difference_invoice_drafted', entityType: 'STOCK_TRANSFER', entityId: transferId, meta: { documentNo: t.documentNo, grandTotal: calc.grandTotal, invoices: [purchase.id, sales.id], lines: rows.length } });
        // Fatura tutarı transfer fiyatından gelir; maliyeti görmeyene dönmez.
        const showCost = seesTransferCost(access, t);
        return { invoices: [purchase, sales].map((i) => ({ ...i, grandTotal: showCost ? i.grandTotal : null })), documentAttached: written.length > 0 };
      });
    } catch (e) {
      if (written.length && this.docs) await this.docs.remove(written);
      throw e;
    }
  }
}
