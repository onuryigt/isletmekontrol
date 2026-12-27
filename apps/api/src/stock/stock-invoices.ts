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
import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import type { AppliedEffect, EffectInvoice } from '../finance/invoice-effects';
import { isModuleEnabled } from '../modules/module-state';
import { receiptsOfInvoice } from '../purchasing/open-orders';
import { notStockedByLine, orderLineUnits, planStocked, skippedBase } from '../purchasing/order-line-links';
import { enterUnbackedReceipts, invoiceStock, ordersOfInvoice, REFUSED } from '../purchasing/unbacked-receipts';
import { convertQuantity, convertUnitPrice, Dec, dec, roundCost, roundQty, ZERO } from './stock';
import { unitsFor, unitMap } from './stock-common';
import { StockEntriesService } from './stock-entries.service';
import { LedgerActor, MovementInput, StockLedger } from './stock-ledger';
import { lockProducts, lockRows } from './stock-locks';

/** Ürünün birden çok teslimi varsa miktara göre ağırlıklı maliyeti. */
function averageCost(lines: { baseQuantity: Dec; baseCost: Dec | null }[]): Dec | undefined {
  const priced = lines.filter((l) => l.baseCost && l.baseQuantity.gt(0));
  if (!priced.length) return undefined;
  const total = priced.reduce((a, l) => a.add(l.baseQuantity), ZERO);
  return priced.reduce((a, l) => a.add(l.baseCost!.mul(l.baseQuantity)), ZERO).div(total);
}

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
      // Eski belgede başka şubenin deposu kalmış olabilir; stok o şubeye yazılmaz.
      if (w && w.branchId !== inv.branchId) throw new ConflictException('Belgenin deposu başka şubeye ait. Belgeyi düzenleyip kendi şubesindeki bir depoyu seçin.');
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
    if (inv.isReturn && inv.returnOfId) return this.linkedReturn(tx, access, inv, inv.returnOfId, actor);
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

  /**
   * Asıl faturaya bağlı iade: mal, asıl faturanın girdiği depodan, o girişin
   * maliyetiyle ve o girişin partilerinden çıkar. Asıl faturanın malı stoğa
   * hiç girmediyse iade de stoktan düşmez.
   */
  private async linkedReturn(tx: Tx, access: Access, inv: EffectInvoice, originalId: string, actor: string): Promise<AppliedEffect> {
    const own = await tx.stockEntry.findMany({ where: { invoiceId: originalId, status: 'ACTIVE' }, select: { id: true } });
    const byOrder = await receiptsOfInvoice(tx, originalId);
    const ownIds = new Set(own.map((e) => e.id));
    // Satır bağlı faturada malın bir bölümü faturayla, bir bölümü teslimle girmiş olabilir; önce faturanın kendi girişi.
    const ids = [...ownIds, ...byOrder.entryIds];
    const found = await tx.stockEntry.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, include: { lines: true, warehouse: { select: { id: true, name: true } } }, orderBy: { createdAt: 'asc' } });
    const entries = [...found.filter((e) => ownIds.has(e.id)), ...found.filter((e) => !ownIds.has(e.id))];
    if (!entries.length) return { key: 'STOCK', text: 'Asıl faturanın malı stoğa girmemişti; iade stoktan düşülmedi.', meta: { originalNotStocked: true } };
    const products = [...new Set(inv.lines.map((l) => l.stockProductId).filter((x): x is string => !!x))];
    await lockProducts(tx, products);
    const [cards, units, lotRows, originals, gone] = await Promise.all([
      tx.stockProduct.findMany({ where: { id: { in: products } }, select: { id: true, unitId: true } }),
      unitMap(tx),
      tx.stockLotAllocation.findMany({ where: { sourceType: 'STOCK_ENTRY', sourceId: { in: entries.map((e) => e.id) }, productId: { in: products }, quantity: { gt: 0 } }, select: { lot: { select: { id: true, productId: true, warehouseId: true, remaining: true } } } }),
      tx.ledgerInvoiceLine.findMany({ where: { invoiceId: originalId }, select: { id: true, base: true, quantity: true, stockProductId: true, stockUnitId: true, productName: true } }),
      tx.ledgerInvoice.findMany({ where: { returnOfId: originalId }, select: { id: true } }).then((rows) =>
        tx.stockMovement.groupBy({ by: ['productId'], where: { sourceType: 'INVOICE', sourceId: { in: rows.map((r) => r.id) }, productId: { in: products } }, _sum: { quantity: true } }),
      ),
    ]);
    // Eksik teslim alınan siparişin faturasında gelmeyen mal stoktan düşmez: en çok girenin kalanı çıkar.
    const goneOf = (id: string) => gone.find((g) => g.productId === id)?._sum.quantity ?? ZERO;
    const refused = await this.refusedOfOriginal(tx, inv, originalId, { products, cards, units, originals, entries, rejected: byOrder.rejected });
    const left = new Map(products.map((id) => [id, entries.flatMap((e) => e.lines).filter((l) => l.productId === id).reduce((a, l) => a.add(l.baseQuantity), goneOf(id)).add(refused.removed.get(id) ?? ZERO)]));
    // Teslimde geri çevrilen mal zaten stokta değildir: iade önce onu karşılar, kalanı stoktan düşer.
    const missing = new Map(products.map((id) => [id, Prisma.Decimal.max(ZERO, (refused.missing.get(id) ?? ZERO).sub(Prisma.Decimal.max(ZERO, (refused.returned.get(id) ?? ZERO).add(goneOf(id)))))]));
    const lots = [...new Map(lotRows.map((r) => [r.lot.id, { ...r.lot }])).values()];
    const ownProducts = new Set(entries.filter((e) => ownIds.has(e.id)).flatMap((e) => e.lines.map((l) => l.productId)));
    const inputs: MovementInput[] = [];
    for (const l of inv.lines) {
      const card = cards.find((c) => c.id === l.stockProductId);
      if (!card) continue;
      const entered = entries.flatMap((e) => e.lines.filter((x) => x.productId === card.id).map((x) => ({ ...x, warehouse: e.warehouse })));
      if (!entered.length) continue;
      const unitId = l.stockUnitId ?? card.unitId;
      const { from, to } = unitsFor(units, unitId, card.unitId, l.productName);
      const asked = convertQuantity(l.quantity, from, to);
      const absent = Prisma.Decimal.min(asked, missing.get(card.id)!);
      missing.set(card.id, missing.get(card.id)!.sub(absent));
      const quantity = Prisma.Decimal.max(ZERO, Prisma.Decimal.min(asked.sub(absent), left.get(card.id)!));
      left.set(card.id, left.get(card.id)!.sub(quantity));
      const { warehouse } = entered[0];
      const original = originals.find((o) => o.id === l.returnOfLineId);
      const post = (qty: Dec, lotId?: string) =>
        inputs.push({
          warehouseId: warehouse.id,
          productId: card.id,
          type: 'PURCHASE_REVERSAL',
          quantity: qty.neg(),
          enteredUnitId: unitId,
          // Faturayla girdiyse kalemin kendi fiyatı, siparişle girdiyse teslimin fiyatı.
          unitCost: original && ownProducts.has(card.id) ? convertUnitPrice(dec(original.base).div(original.quantity), from, to) : averageCost(entered),
          businessDate: inv.documentDate,
          sourceType: 'INVOICE',
          sourceId: inv.id,
          lotId,
          note: `İade faturası ${inv.documentNo}`,
        });
      let rest = quantity;
      for (const lot of lots.filter((x) => x.productId === card.id && x.warehouseId === warehouse.id)) {
        const part = Prisma.Decimal.min(rest, lot.remaining);
        if (part.lte(0)) continue;
        post(part, lot.id);
        lot.remaining = lot.remaining.sub(part);
        rest = rest.sub(part);
      }
      if (rest.gt(0)) post(rest);
    }
    if (!inputs.length) return { key: 'STOCK', text: 'Bu iadenin malı stoğa girmemişti; stoktan düşülmedi.', meta: { originalNotStocked: true } };
    await this.ledger.post(tx, { accountId: inv.accountId, userId: access.userId, name: actor }, inputs, { allowNegative: true });
    const lines = new Set(inputs.map((i) => i.productId)).size;
    return { key: 'STOCK', text: `${lines} kalem ${entries[0].warehouse.name} deposundan iade olarak düşüldü.`, meta: { warehouseId: entries[0].warehouse.id, lines } };
  }

  /**
   * Asıl faturanın teslimde geri çevrilen malı, ürün başına stok birimiyle. `removed`: girip sonradan düşülen
   * (eksi), `missing`: yerine yenisi gelmemiş miktar, `returned`: öteki onaylı iadelerin miktarı.
   */
  private async refusedOfOriginal(
    tx: Tx, inv: EffectInvoice, originalId: string,
    d: {
      products: string[]; cards: { id: string; unitId: string }[]; units: Awaited<ReturnType<typeof unitMap>>;
      originals: { stockProductId: string | null; stockUnitId: string | null; quantity: Dec; productName: string }[];
      entries: { id: string; lines: { productId: string; baseQuantity: Dec }[] }[];
      rejected: { orderLineId: string; productId: string; rejectedQuantity: Dec }[];
    },
  ) {
    const removed = new Map<string, Dec>(), missing = new Map<string, Dec>(), returned = new Map<string, Dec>();
    if (!d.rejected.length) return { removed, missing, returned };
    const add = (m: Map<string, Dec>, id: string, q: Dec) => m.set(id, (m.get(id) ?? ZERO).add(q));
    const base = (l: { stockProductId: string | null; stockUnitId: string | null; quantity: Dec; productName: string }) => {
      const card = d.cards.find((c) => c.id === l.stockProductId);
      if (!card) return ZERO;
      const { from, to } = unitsFor(d.units, l.stockUnitId ?? card.unitId, card.unitId, l.productName);
      return convertQuantity(l.quantity, from, to);
    };
    const origins = await tx.stockMovement.findMany({ where: { sourceType: 'STOCK_ENTRY', sourceId: { in: d.entries.map((e) => e.id) }, productId: { in: d.products } }, select: { id: true } });
    const moves = await tx.stockMovement.groupBy({ by: ['productId'], where: { sourceType: REFUSED, originId: { in: origins.map((o) => o.id) } }, _sum: { quantity: true } });
    for (const m of moves) add(removed, m.productId, m._sum.quantity ?? ZERO);
    const others = await tx.ledgerInvoiceLine.findMany({
      where: { stockProductId: { in: d.products }, invoice: { returnOfId: originalId, id: { not: inv.id }, status: 'APPROVED', deletedAt: null } },
      select: { stockProductId: true, stockUnitId: true, quantity: true, productName: true },
    });
    for (const l of others) add(returned, l.stockProductId!, base(l));
    const units = await orderLineUnits(tx, d.rejected.map((r) => r.orderLineId));
    for (const id of d.products) {
      const refused = d.rejected.filter((r) => r.productId === id && units.has(r.orderLineId)).reduce((a, r) => a.add(convertQuantity(r.rejectedQuantity, units.get(r.orderLineId)!.from, units.get(r.orderLineId)!.to)), ZERO);
      const invoiced = d.originals.filter((o) => o.stockProductId === id).reduce((a, o) => a.add(base(o)), ZERO);
      const entered = d.entries.flatMap((e) => e.lines).filter((l) => l.productId === id).reduce((a, l) => a.add(l.baseQuantity), removed.get(id) ?? ZERO);
      missing.set(id, Prisma.Decimal.min(refused, Prisma.Decimal.max(ZERO, invoiced.sub(entered))));
    }
    return { removed, missing, returned };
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
    // Bağlı iade kendi maliyetiyle çıktı, aynı maliyetle döner.
    const moves = inv.returnOfId ? await tx.stockMovement.groupBy({ by: ['warehouseId', 'productId', 'unitCost'], where: { sourceType: 'INVOICE', sourceId: inv.id }, _sum: { quantity: true } }) : [];
    // Bağlanmadan önce başka maliyetle geri alınmışsa aşağıdaki net hesap kullanılır.
    if (inv.returnOfId && moves.every((m) => !m._sum.quantity?.isPositive() || m._sum.quantity.isZero())) {
      const back = moves.filter((m) => (m._sum.quantity ?? ZERO).isNegative()).map((m) => ({ warehouseId: m.warehouseId, productId: m.productId, type: 'PURCHASE' as const, quantity: m._sum.quantity!.neg(), unitCost: m.unitCost, businessDate: inv.documentDate, sourceType: 'INVOICE', sourceId: inv.id, note: `Fatura ${inv.documentNo} onayı kaldırıldı` }));
      if (!back.length) return null;
      await this.ledger.post(tx, who, back, { allowNegative: true });
      return { key: 'STOCK', text: 'İade faturasının stok etkisi geri alındı.', meta: { lines: back.length } };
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
