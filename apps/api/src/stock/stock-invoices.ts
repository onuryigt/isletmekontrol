/**
 * Stok 2 (50. aşama): alış faturasının stok etkisi.
 *
 * Tedarikçiden alış faturası onaylanınca stok kartına bağlı kalemleri stoğa
 * girer: bir stok girişi (fatura ve tedarikçi bağlantılı) yazılır, kartların
 * son alış fiyatı ve maliyet geçmişi güncellenir. İade faturası stoktan
 * düşer. Onay kalkınca ya da fatura iptal edilince bu etkiler ters çevrilir.
 * Taslak, onay bekleyen ve reddedilen fatura stoğa dokunmaz; irsaliye stok
 * hareketi yazmaz; karşı tarafı şube olan belge (depo transferinin
 * belgeleri) stoğu transferin kendisi yönettiği için hiçbir şey yazmaz.
 * Stok modülü kapalıysa etki yoktur (sonradan açılınca geriye dönük
 * yazılmaz). Satırları siparişlere bağlanan faturada, teslimle giren miktar
 * ikinci kez girmez (`purchasing/order-line-links.ts`).
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import type { AppliedEffect, EffectInvoice } from '../finance/invoice-effects';
import { isModuleEnabled } from '../modules/module-state';
import { notStockedByLine, planStocked, skippedBase } from '../purchasing/order-line-links';
import { enterUnbackedReceipts, invoiceStock, ordersOfInvoice } from '../purchasing/unbacked-receipts';
import { convertQuantity, Dec, dec, roundCost, roundQty, ZERO } from './stock';
import { unitsFor, unitMap } from './stock-common';
import { StockEntriesService } from './stock-entries.service';
import { LedgerActor, StockLedger } from './stock-ledger';
import { lockRows } from './stock-locks';

@Injectable()
export class StockInvoiceEffect {
  constructor(
    private readonly entries: StockEntriesService,
    private readonly ledger: StockLedger,
  ) {}

  private applies(inv: EffectInvoice) {
    return inv.kind === 'PURCHASE' && inv.partyType === 'SUPPLIER' && !inv.stockTransferId && inv.lines.some((l) => l.stockProductId);
  }

  private async warehouseOf(tx: Tx, inv: EffectInvoice) {
    if (inv.stockWarehouseId) {
      const w = await tx.stockWarehouse.findUnique({ where: { id: inv.stockWarehouseId }, select: { id: true, name: true, businessId: true, branchId: true } });
      if (w) return w;
    }
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "stock_warehouses" ("id", "account_id", "business_id", "branch_id", "name", "is_sales", "sort_order", "updated_at")
      SELECT gen_random_uuid(), b."account_id", b."business_id", b."id", 'Ana Depo', true, 0, now()
      FROM "branches" b WHERE b."id" = ${inv.branchId}::uuid
        AND NOT EXISTS (SELECT 1 FROM "stock_warehouses" w WHERE w."branch_id" = b."id")
      ON CONFLICT ("branch_id") WHERE "is_sales" AND "archived_at" IS NULL DO NOTHING`);
    return tx.stockWarehouse.findFirst({ where: { branchId: inv.branchId, isSales: true, archivedAt: null }, select: { id: true, name: true, businessId: true, branchId: true } });
  }

  /** Malı teslimle stoğa girmiş sipariş. */
  private async orderStockedByReceipt(tx: Tx, orderId: string): Promise<{ number: number } | null> {
    const receipt = await tx.purchaseReceipt.findFirst({ where: { orderId, status: 'ACTIVE', stockEntryId: { not: null } }, select: { order: { select: { number: true } } } });
    return receipt?.order ?? null;
  }

  /**
   * Bütün eşli (ya da korumalı) siparişte malı geri çevrilen ürün faturayla
   * girmez, yerine geleni teslim yazar. Yalnız teslimlerin bu faturaya sayıp
   * artık karşılıksız kalan miktarı girer. Dönen: kalem başına girmeyecek miktar.
   */
  private async refusedInvoiceLines(tx: Tx, orderId: string, inv: EffectInvoice): Promise<Map<string, Dec>> {
    const out = new Map<string, Dec>();
    const receipts = await tx.purchaseReceiptLine.findMany({ where: { receipt: { orderId, status: 'ACTIVE' } }, select: { orderLineId: true, productId: true, stockSkipped: true, rejectedQuantity: true, rejectedStocked: true } });
    const refused = new Set(receipts.filter((l) => l.rejectedQuantity.gt(0)).map((l) => l.productId));
    if (!refused.size) return out;
    const others = await invoiceStock(tx, orderId);
    const productOf = new Map(receipts.map((l) => [l.orderLineId, l.productId]));
    const room = new Map<string, Dec>();
    for (const [orderLineId, used] of await skippedBase(tx, receipts)) {
      const productId = productOf.get(orderLineId)!;
      room.set(productId, (room.get(productId) ?? ZERO).add(used).sub(others.take({ orderLineId, productId }, used)));
    }
    const units = await unitMap(tx);
    const cards = new Map((await tx.stockProduct.findMany({ where: { id: { in: [...refused] } }, select: { id: true, unitId: true } })).map((c) => [c.id, c.unitId]));
    for (const l of inv.lines) {
      const card = l.stockProductId && refused.has(l.stockProductId) ? cards.get(l.stockProductId) : undefined;
      if (!card) continue;
      const { from, to } = unitsFor(units, l.stockUnitId ?? card, card, l.productName);
      const base = convertQuantity(l.quantity, from, to), left = room.get(l.stockProductId!) ?? ZERO;
      const enters = left.lt(base) ? left : base;
      room.set(l.stockProductId!, left.sub(enters));
      const not = enters.isZero() ? dec(l.quantity) : dec(l.quantity).sub(convertQuantity(enters, to, from));
      if (not.gt(0)) out.set(l.id, not);
    }
    return out;
  }

  async onApproved(tx: Tx, access: Access, inv: EffectInvoice, actor: string): Promise<AppliedEffect | null> {
    if (!this.applies(inv) || !(await isModuleEnabled(tx, 'STOCK'))) return null;
    // Satın alma: fatura, teslim alınmış (stoğa girmiş) bir siparişle eşliyse mal ikinci kez girmez.
    let refused = new Map<string, Dec>();
    if (!inv.isReturn) {
      const match = await tx.purchaseInvoiceMatch.findUnique({ where: { invoiceId: inv.id }, select: { orderId: true } });
      // Sipariş o sırada teslim alınıyorsa sonucu beklenir (faturayı onaylayan işlem zaten kilitledi).
      if (match) await lockRows(tx, 'purchase_orders', [match.orderId]);
      const receipt = match ? await this.orderStockedByReceipt(tx, match.orderId) : null;
      if (receipt) {
        // Onay kalkıkken gelen teslim stoğa yazdıysa, önceki teslimin atladığı miktar artık faturayla dönmez.
        await this.settleOrders(tx, access, inv, actor, [match!.orderId]);
        return { key: 'STOCK', text: `Kalemler S-${String(receipt.number).padStart(5, '0')} siparişinin teslim alımıyla stoğa girmişti; ikinci kez girilmedi.`, meta: { purchaseOrderMatched: true } };
      }
      // Eşleme kaldırılmış ama mal teslimle girmişti (koruma): yine girmez.
      if (!match) {
        const guard = await tx.purchaseInvoiceStockGuard.findUnique({ where: { invoiceId: inv.id }, select: { orderId: true } });
        if (guard) await lockRows(tx, 'purchase_orders', [guard.orderId]);
        const guarded = guard ? await this.orderStockedByReceipt(tx, guard.orderId) : null;
        if (guarded) {
          await this.settleOrders(tx, access, inv, actor, [guard!.orderId]);
          return {
            key: 'STOCK',
            text: `Kalemler S-${String(guarded.number).padStart(5, '0')} siparişinin teslim alımıyla stoğa girmişti (eşleme kaldırılmış, stok koruması açık); ikinci kez girilmedi.`,
            meta: { purchaseOrderGuard: true },
          };
        }
        if (guard) refused = await this.refusedInvoiceLines(tx, guard.orderId, inv);
      } else refused = await this.refusedInvoiceLines(tx, match.orderId, inv);
    }
    const byReceipt = inv.isReturn || refused.size ? refused : await this.settleLinks(tx, inv.id);
    const warehouse = await this.warehouseOf(tx, inv);
    if (!warehouse) return null;
    const who: LedgerActor = { accountId: inv.accountId, userId: access.userId, name: actor };
    const cards = await tx.stockProduct.findMany({ where: { id: { in: inv.lines.map((l) => l.stockProductId).filter((x): x is string => !!x) } }, select: { id: true, unitId: true } });
    const unitOf = new Map(cards.map((c) => [c.id, c.unitId]));
    const lines = inv.lines
      .filter((l) => l.stockProductId && unitOf.has(l.stockProductId))
      .map((l) => ({
        productId: l.stockProductId!,
        // Siparişe bağlı ve teslimle stoğa girmiş miktar düşülür.
        quantity: byReceipt.has(l.id) ? Number(roundQty(dec(l.quantity).sub(byReceipt.get(l.id)!))) : l.quantity,
        unitId: l.stockUnitId ?? unitOf.get(l.stockProductId!)!,
        // Birim fiyat: iskontolar düşülmüş KDV hariç matrah / miktar. Kuruşa
        // yuvarlanmaz: gramla yazılan kalemin maliyeti 0 olurdu.
        unitPrice: l.quantity > 0 ? roundCost(dec(l.base).div(l.quantity)) : ZERO,
      }))
      .filter((l) => l.quantity > 0);
    if (!lines.length && refused.size) return { key: 'STOCK', text: 'Siparişte geri çevrilen kalemler stoğa girilmedi.', meta: { refusedLines: refused.size } };
    if (!lines.length) return byReceipt.size ? { key: 'STOCK', text: 'Kalemler bağlı siparişlerin teslim alımıyla stoğa girmişti; ikinci kez girilmedi.', meta: { orderLinesLinked: byReceipt.size } } : null;
    if (!inv.isReturn) {
      const entry = await this.entries.createIn(tx, who, {
        warehouse,
        branchId: warehouse.branchId,
        entryDate: inv.documentDate,
        supplierName: inv.partyName,
        supplierId: inv.partyId,
        invoiceId: inv.id,
        invoiceNo: inv.documentNo,
        note: `Alış faturası ${inv.documentNo}`,
        lines,
      });
      return { key: 'STOCK', text: `${lines.length} kalem ${warehouse.name} deposuna girdi; son alış fiyatları güncellendi.`, meta: { entryId: entry.id, warehouseId: warehouse.id, lines: lines.length } };
    }
    // İade faturası: kalemler stoktan düşülür.
    const units = await unitMap(tx);
    const inputs = lines.map((l) => {
      const { from, to } = unitsFor(units, l.unitId, unitOf.get(l.productId)!, l.productId);
      return {
        warehouseId: warehouse.id,
        productId: l.productId,
        type: 'PURCHASE_REVERSAL' as const,
        quantity: convertQuantity(l.quantity, from, to).neg(),
        enteredUnitId: l.unitId,
        businessDate: inv.documentDate,
        sourceType: 'INVOICE',
        sourceId: inv.id,
        note: `İade faturası ${inv.documentNo}`,
      };
    });
    await this.ledger.post(tx, who, inputs, { allowNegative: true });
    return { key: 'STOCK', text: `${lines.length} kalem ${warehouse.name} deposundan iade olarak düşüldü.`, meta: { warehouseId: warehouse.id, lines: lines.length } };
  }

  /** Sipariş bağlarının stok payını yazar; dönen: satır başına teslimle girmiş (ya da girecek) miktar. */
  private async settleLinks(tx: Tx, invoiceId: string) {
    const links = await tx.purchaseInvoiceLineLink.findMany({ where: { invoiceId }, orderBy: { id: 'asc' } });
    await lockRows(tx, 'purchase_orders', links.map((l) => l.orderId));
    const stocked = await planStocked(tx, invoiceId, links);
    for (const [id, q] of stocked) await tx.purchaseInvoiceLineLink.update({ where: { id }, data: { stockedQuantity: q } });
    return notStockedByLine(links, stocked);
  }

  /**
   * Fatura siparişten ayrıldı (iptal, silme, bağın ya da eşlemenin kalkması):
   * teslim alınıp faturayla girdiği için atlanmış mal teslim adına yazılır.
   * Faturanın girişi modül kapalıyken de geri alındığı için modüle bakılmaz.
   */
  async settleOrders(tx: Tx, access: Access, inv: { accountId: string; documentNo: string }, actor: string, orderIds: readonly string[]): Promise<AppliedEffect | null> {
    const lines = await enterUnbackedReceipts(tx, this.entries, { accountId: inv.accountId, userId: access.userId, name: actor }, orderIds, `mal artık ${inv.documentNo} faturasıyla girmiyor`);
    return lines ? { key: 'STOCK', text: `Siparişle teslim alınmış ${lines} kalem stokta kaldı; teslim adına stoğa yazıldı.`, meta: { receiptLinesEntered: lines } } : null;
  }

  async onReverted(tx: Tx, access: Access, inv: EffectInvoice, actor: string): Promise<AppliedEffect | null> {
    if (inv.kind !== 'PURCHASE' || inv.partyType !== 'SUPPLIER') return null;
    // Siparişler stoktan önce kilitlenir (teslim de bu sırayı izler).
    const orderIds = await ordersOfInvoice(tx, inv.id);
    await lockRows(tx, 'purchase_orders', orderIds);
    await tx.purchaseInvoiceLineLink.updateMany({ where: { invoiceId: inv.id, stockedQuantity: { gt: 0 } }, data: { stockedQuantity: 0 } });
    const who: LedgerActor = { accountId: inv.accountId, userId: access.userId, name: actor };
    const entry = await tx.stockEntry.findFirst({ where: { invoiceId: inv.id, status: 'ACTIVE' }, select: { id: true } });
    if (entry) {
      await enterUnbackedReceipts(tx, this.entries, who, orderIds, `Fatura ${inv.documentNo} onayı kaldırıldı`, { refusedOnly: true, except: inv.id });
      await this.entries.cancelIn(tx, who, entry.id, `Fatura ${inv.documentNo} onayı kaldırıldı`);
      return { key: 'STOCK', text: 'Faturadan gelen stok girişi iptal edildi; kalemler stoktan düşüldü.', meta: { entryId: entry.id } };
    }
    const net = await tx.stockMovement.groupBy({ by: ['warehouseId', 'productId'], where: { sourceType: 'INVOICE', sourceId: inv.id }, _sum: { quantity: true } });
    const inputs = net
      .filter((n) => !(n._sum.quantity ?? ZERO).isZero())
      .map((n) => {
        const q = (n._sum.quantity ?? ZERO).neg();
        return { warehouseId: n.warehouseId, productId: n.productId, type: q.isNegative() ? ('PURCHASE_REVERSAL' as const) : ('PURCHASE' as const), quantity: q, businessDate: inv.documentDate, sourceType: 'INVOICE', sourceId: inv.id, note: `Fatura ${inv.documentNo} onayı kaldırıldı` };
      });
    if (!inputs.length) return null;
    await this.ledger.post(tx, who, inputs, { allowNegative: true });
    return { key: 'STOCK', text: 'İade faturasının stok etkisi geri alındı.', meta: { lines: inputs.length } };
  }
}
