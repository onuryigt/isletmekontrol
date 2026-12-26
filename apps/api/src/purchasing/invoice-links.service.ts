/**
 * Alış faturasının satırlarını siparişlerin satırlarına elle bağlama. Bir
 * fatura birden çok siparişe, bir sipariş satırı birden çok faturaya bölünür.
 *
 * - Bağların tamamı tek istekle yazılır (`save`): gönderilmeyen bağ kalkar.
 * - Bir fatura satırına kendi miktarından, bir sipariş satırına sipariş edilen
 *   (fazla geldiyse teslim alınan, sipariş kapandıysa yalnız teslim alınan)
 *   miktardan fazlası bağlanmaz.
 * - Onaylı faturada bağ değişince faturanın stok girişi yeniden hesaplanır;
 *   mal ikinci kez girmez (`order-line-links.ts`).
 * - Bütün faturayı tek siparişe bağlayan eşleme (`PurchasingService.match`) ile
 *   aynı fatura ya da sipariş için birlikte kullanılmaz.
 *
 * Yetki: faturanın ve bağlanan her siparişin şubesinde stok yönetimi.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import type { EffectInvoice } from '../finance/invoice-effects';
import { tmsg } from '../i18n/msg';
import { NotificationsService } from '../notifications/notifications.service';
import { convertQuantity, convertUnitPrice, Dec, dec, ZERO } from '../stock/stock';
import { actorName, coveredBranch, iso, requireAny, UnitRow, unitMap, unitsFor, visibleBranches } from '../stock/stock-common';
import { StockInvoiceEffect } from '../stock/stock-invoices';
import { lockRows } from '../stock/stock-locks';
import { notStockedByLine, planStocked } from './order-line-links';
import { ordersOfInvoice, lockSettled } from './unbacked-receipts';
import { orderNo } from './purchasing';
import type { SaveInvoiceLinksDto } from './purchasing.dto';
import { checkScoreAlert } from './purchasing-score';
import { linePrice, PurchasingService } from './purchasing.service';

const LINKABLE = ['APPROVED', 'SENT', 'PARTIAL', 'RECEIVED', 'CLOSED'];
const EPS = dec('0.0001');
const CANDIDATE_ORDERS = 100;

const INVOICE_SELECT = {
  id: true, accountId: true, businessId: true, branchId: true, kind: true, partyType: true, partyId: true, isReturn: true, status: true, documentNo: true, documentDate: true, description: true,
  grandTotal: true, expenseCategoryId: true, stockWarehouseId: true, stockTransferId: true, deletedAt: true, party: { select: { name: true } },
} as const;

/** Bağların sürümü: ekran gösterdiği sürümü geri gönderir, arada değiştiyse 409. */
const revisionOf = (links: readonly { id: string }[]) => (links.length ? createHash('sha256').update(links.map((l) => l.id).sort().join()).digest('hex').slice(0, 16) : 'none');

@Injectable()
export class InvoiceLinksService {
  constructor(
    private readonly db: PrismaService,
    private readonly purchasing: PurchasingService,
    private readonly stock: StockInvoiceEffect,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  private async load(tx: Tx, access: Access, id: string) {
    requireAny(access, ['STOCK_MANAGE']);
    const inv = await tx.ledgerInvoice.findUnique({ where: { id }, select: INVOICE_SELECT });
    if (!inv || inv.deletedAt) throw new NotFoundException('Fatura bulunamadı.');
    await coveredBranch(tx, access, inv.branchId, ['STOCK_MANAGE']);
    if (inv.kind !== 'PURCHASE' || inv.partyType !== 'SUPPLIER' || inv.isReturn || inv.stockTransferId || !inv.partyId) throw new BadRequestException('Yalnız tedarikçiden alış faturası eşlenebilir.');
    return { ...inv, partyId: inv.partyId };
  }

  private invoiceLines(tx: Tx, invoiceId: string) {
    return tx.ledgerInvoiceLine.findMany({ where: { invoiceId }, orderBy: { sortOrder: 'asc' } });
  }

  private async cards(tx: Tx, ids: (string | null)[]) {
    const rows = await tx.stockProduct.findMany({ where: { id: { in: [...new Set(ids.filter((x): x is string => !!x))] } }, select: { id: true, name: true, unitId: true } });
    return new Map(rows.map((p) => [p.id, p]));
  }

  /** Sipariş satırına bağlanabilecek en çok miktar (stok birimiyle). */
  private limitOf(status: string, line: { quantity: Dec; receivedQuantity: Dec }, refused: Dec, from: UnitRow, to: UnitRow) {
    const most = status === 'CLOSED' || line.receivedQuantity.gt(line.quantity) ? line.receivedQuantity : line.quantity;
    // Geri çevrilen mal da faturalanmış olabilir, yerine gelen ikinci kez faturalanır.
    return convertQuantity(most.add(refused), from, to);
  }

  /** Sipariş satırı başına geri çevrilen miktar (sipariş birimiyle). */
  private async refusedOf(tx: Tx, orderIds: string[]) {
    const rows = await tx.purchaseReceiptLine.groupBy({ by: ['orderLineId'], where: { rejectedQuantity: { gt: 0 }, receipt: { orderId: { in: orderIds }, status: 'ACTIVE' } }, _sum: { rejectedQuantity: true } });
    return new Map(rows.map((r) => [r.orderLineId, r._sum.rejectedQuantity ?? ZERO]));
  }

  detail(access: Access, invoiceId: string) {
    return this.db.run(access, async (tx) => this.view(tx, access, await this.load(tx, access, invoiceId)));
  }

  private async view(tx: Tx, access: Access, inv: Awaited<ReturnType<InvoiceLinksService['load']>>) {
    const lines = await this.invoiceLines(tx, inv.id);
    const cards = await this.cards(tx, lines.map((l) => l.stockProductId));
    const units = await unitMap(tx);
    const links = await tx.purchaseInvoiceLineLink.findMany({ where: { invoiceId: inv.id }, orderBy: { createdAt: 'asc' } });
    const branches = await visibleBranches(tx, access, ['STOCK_MANAGE'], { businessId: inv.businessId, includeArchived: true });
    const branchOf = new Map(branches.map((b) => [b.id, b]));
    const linkedIds = links.map((l) => l.orderId);
    const visible = { branchId: { in: branches.map((b) => b.id) } };
    const include = { lines: { orderBy: { sortOrder: 'asc' } } } satisfies Prisma.PurchaseOrderInclude;
    const orderBy = [{ orderDate: 'desc' }, { number: 'desc' }] satisfies Prisma.PurchaseOrderOrderByWithRelationInput[];
    // Bağlı siparişler aday sınırına takılmaz: listeden düşen bağ "yetki dışında" sanılırdı.
    const orders = [
      ...(linkedIds.length ? await tx.purchaseOrder.findMany({ where: { ...visible, id: { in: linkedIds } }, include, orderBy }) : []),
      ...(await tx.purchaseOrder.findMany({ where: { ...visible, id: { notIn: linkedIds }, supplierId: inv.partyId, status: { in: LINKABLE }, matches: { none: {} }, lines: { some: { productId: { in: [...cards.keys()] } } } }, include, orderBy, take: CANDIDATE_ORDERS })),
    ];
    const taken = await tx.purchaseInvoiceLineLink.groupBy({ by: ['orderLineId'], where: { orderLineId: { in: orders.flatMap((o) => o.lines.map((l) => l.id)) }, invoiceId: { not: inv.id } }, _sum: { baseQuantity: true } });
    const takenOf = new Map(taken.map((t) => [t.orderLineId, t._sum.baseQuantity ?? ZERO]));
    const refused = await this.refusedOf(tx, orders.map((o) => o.id));
    const wholeMatch = await tx.purchaseInvoiceMatch.findUnique({ where: { invoiceId: inv.id }, select: { id: true, orderId: true, order: { select: { number: true } } } });
    const orderOf = new Map(orders.map((o) => [o.id, o]));
    return {
      invoice: { id: inv.id, documentNo: inv.documentNo, documentDate: iso(inv.documentDate), status: inv.status, partyId: inv.partyId, partyName: inv.party?.name ?? '', branchId: inv.branchId },
      revision: revisionOf(links),
      /** Bütün fatura tek siparişle eşliyse satır bağı kurulamaz; önce o eşleme kaldırılır. */
      wholeMatch: wholeMatch && { id: wholeMatch.id, orderId: wholeMatch.orderId, orderNo: orderNo(wholeMatch.order.number) },
      lines: lines.map((l) => {
        const card = l.stockProductId ? cards.get(l.stockProductId) : undefined;
        const linked = links.filter((x) => x.invoiceLineId === l.id).reduce((s, x) => s.add(x.quantity), ZERO);
        return {
          id: l.id,
          name: l.productName,
          productId: card?.id ?? null,
          productName: card?.name ?? null,
          quantity: Number(l.quantity),
          unit: card ? (units.get(l.stockUnitId ?? card.unitId)?.abbreviation ?? l.unit) : l.unit,
          linkedQuantity: Number(linked),
          remaining: Number(l.quantity.sub(linked)),
          /** Stok kartına bağlı olmayan kalem siparişe bağlanamaz. */
          linkable: !!card,
        };
      }),
      links: links.map((x) => ({
        id: x.id,
        invoiceLineId: x.invoiceLineId,
        orderId: x.orderId,
        orderLineId: x.orderLineId,
        orderNo: orderOf.has(x.orderId) ? orderNo(orderOf.get(x.orderId)!.number) : null,
        quantity: Number(x.quantity),
        /** Bu miktarın faturanın onayıyla stoğa giren kısmı (stok birimiyle). */
        stockedQuantity: Number(x.stockedQuantity),
        priceDiffPermille: x.priceDiffPermille,
        note: x.note,
        linkedByName: x.linkedByName,
        linkedAt: x.createdAt.toISOString(),
      })),
      /** Yetki alanı dışındaki siparişe bağ var: kişi bağları göremez ve değiştiremez. */
      hasHiddenLinks: links.some((x) => !orderOf.has(x.orderId)),
      orders: orders.map((o) => ({
        id: o.id,
        no: orderNo(o.number),
        status: o.status,
        orderDate: iso(o.orderDate),
        branch: { id: o.branchId, name: branchOf.get(o.branchId)?.name ?? '' },
        lines: o.lines.flatMap((ol) => {
          const card = cards.get(ol.productId);
          if (!card) return [];
          const { from, to } = unitsFor(units, ol.unitId, card.unitId, card.name);
          const limit = this.limitOf(o.status, ol, refused.get(ol.id) ?? ZERO, from, to);
          const used = takenOf.get(ol.id) ?? ZERO;
          const price = linePrice(ol);
          return [{
            id: ol.id,
            productId: card.id,
            productName: card.name,
            /** Miktarlar stok kartının birimindedir. */
            unit: to.abbreviation,
            ordered: Number(convertQuantity(ol.quantity, from, to)),
            received: Number(convertQuantity(ol.receivedQuantity, from, to)),
            linkedToOthers: Number(used),
            available: Math.max(0, Number(limit.sub(used))),
            unitPrice: price && Number(convertUnitPrice(price, from, to)),
          }];
        }),
      })),
    };
  }

  save(access: Access, invoiceId: string, dto: SaveInvoiceLinksDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      await lockRows(tx, 'ledger_invoices', [invoiceId]);
      const inv = await this.load(tx, access, invoiceId);
      if (['CANCELLED', 'REJECTED'].includes(inv.status)) throw new BadRequestException('İptal edilmiş ya da reddedilmiş fatura eşlenemez.');
      const old = await tx.purchaseInvoiceLineLink.findMany({ where: { invoiceId } });
      const orderLines = await tx.purchaseOrderLine.findMany({ where: { id: { in: [...new Set(dto.links.map((l) => l.orderLineId))] } }, select: { id: true, orderId: true } });
      const before = await ordersOfInvoice(tx, invoiceId);
      const touched = [...new Set([...before, ...orderLines.map((l) => l.orderId)])];
      await lockRows(tx, 'purchase_orders', touched);
      if (dto.revision !== undefined && dto.revision !== revisionOf(old)) throw new ConflictException('Belge bu arada değişti; sayfayı yenileyip yeniden deneyin.');
      if (await tx.purchaseInvoiceMatch.count({ where: { invoiceId } })) throw new ConflictException({ statusCode: 409, code: 'WHOLE_MATCH_EXISTS', message: 'Bu fatura bütün olarak bir siparişle eşli; satır satır bağlamak için önce o eşlemeyi kaldırın.' });

      // Eski bağların siparişleri de kapsamda olmalı: kişi göremediği bağı silemez.
      const orders = await tx.purchaseOrder.findMany({ where: { id: { in: [...new Set([...old, ...orderLines].map((l) => l.orderId))] } }, include: { lines: true, matches: { select: { id: true } }, receipts: { where: { status: 'ACTIVE', stockEntryId: { not: null } }, select: { id: true } } } });
      const branches = await visibleBranches(tx, access, ['STOCK_MANAGE'], { businessId: inv.businessId, includeArchived: true });
      const covered = new Set(branches.map((b) => b.id));
      const orderOf = new Map(orders.map((o) => [o.id, o]));
      const refused = await this.refusedOf(tx, orders.map((o) => o.id));
      for (const l of old) if (!covered.has(orderOf.get(l.orderId)?.branchId ?? '')) throw new ForbiddenException('Fatura, yetki alanınız dışındaki bir siparişe bağlı.');

      const lines = await this.invoiceLines(tx, invoiceId);
      const lineOf = new Map(lines.map((l) => [l.id, l]));
      const cards = await this.cards(tx, lines.map((l) => l.stockProductId));
      const units = await unitMap(tx);
      const settings = await this.purchasing.settingsOf(tx, inv.businessId);
      const name = await actorName(tx, access);
      const note = dto.note?.trim() || null;
      const seen = new Set<string>();
      const next = dto.links.map((l) => {
        const line = lineOf.get(l.invoiceLineId);
        if (!line) throw new BadRequestException('Satır bu faturaya ait değil.');
        const order = orderOf.get(orderLines.find((x) => x.id === l.orderLineId)?.orderId ?? '');
        if (!order || order.businessId !== inv.businessId || !covered.has(order.branchId)) throw new NotFoundException('Sipariş bulunamadı.');
        const ol = order.lines.find((x) => x.id === l.orderLineId)!;
        if (seen.has(`${l.invoiceLineId}:${l.orderLineId}`)) throw new BadRequestException('Aynı satır iki kez girilmiş.');
        seen.add(`${l.invoiceLineId}:${l.orderLineId}`);
        if (order.supplierId !== inv.partyId) throw new BadRequestException('Fatura başka bir tedarikçiye ait.');
        if (!LINKABLE.includes(order.status)) throw new ConflictException('Taslak ya da iptal edilmiş sipariş faturayla eşlenemez.');
        if (order.matches.length) throw new ConflictException({ statusCode: 409, code: 'WHOLE_MATCH_EXISTS', message: tmsg('{no} siparişi bütün olarak bir faturayla eşli; satır satır bağlamak için önce o eşlemeyi kaldırın.', { no: orderNo(order.number) }) });
        const card = line.stockProductId ? cards.get(line.stockProductId) : undefined;
        if (!card) throw new BadRequestException(tmsg('{ad}: stok kartına bağlı olmayan kalem siparişe bağlanamaz.', { ad: line.productName }));
        if (ol.productId !== card.id) throw new BadRequestException(tmsg('{ad}: sipariş satırı başka bir ürünün.', { ad: line.productName }));
        const invUnit = unitsFor(units, line.stockUnitId ?? card.unitId, card.unitId, card.name);
        const base = convertQuantity(l.quantity, invUnit.from, invUnit.to);
        if (base.lte(0)) throw new BadRequestException(tmsg('{ad}: miktar stok birimine çevrilince 0 kalıyor.', { ad: card.name }));
        const orderUnit = unitsFor(units, ol.unitId, card.unitId, card.name);
        const price = linePrice(ol);
        const orderPrice = price && convertUnitPrice(price, orderUnit.from, orderUnit.to);
        const lineBase = dec(line.quantity).mul(dec(invUnit.from.ratio)).div(dec(invUnit.to.ratio));
        const invoicePrice = lineBase.gt(0) ? dec(line.base).div(lineBase) : null;
        const priceDiffPermille = invoicePrice && orderPrice?.gt(0) ? Math.max(-2_000_000_000, Math.min(2_000_000_000, Math.round(Number(invoicePrice.sub(orderPrice).div(orderPrice).mul(1000))))) : null;
        return { id: randomUUID(), invoiceLineId: line.id, orderId: order.id, orderLineId: ol.id, quantity: dec(l.quantity), baseQuantity: base, priceDiffPermille, line, card, order, ol, unit: orderUnit, invUnit };
      });

      for (const line of lines) {
        const sum = next.filter((x) => x.invoiceLineId === line.id).reduce((s, x) => s.add(x.quantity), ZERO);
        if (sum.gt(dec(line.quantity).add(EPS)))
          throw new BadRequestException({ statusCode: 400, code: 'LINK_QUANTITY_EXCEEDED', message: tmsg('{ad}: faturada {miktar} var; siparişlere {bagli} bağlanamaz.', { ad: line.productName, miktar: Number(line.quantity), bagli: Number(sum) }), side: 'INVOICE', invoiceLineId: line.id, limit: Number(line.quantity), requested: Number(sum) });
      }
      const others = await tx.purchaseInvoiceLineLink.groupBy({ by: ['orderLineId'], where: { orderLineId: { in: next.map((x) => x.orderLineId) }, invoiceId: { not: invoiceId } }, _sum: { baseQuantity: true } });
      for (const id of new Set(next.map((x) => x.orderLineId))) {
        const mine = next.filter((x) => x.orderLineId === id);
        const { order, ol, unit, card } = mine[0];
        const used = others.find((o) => o.orderLineId === id)?._sum.baseQuantity ?? ZERO;
        const available = this.limitOf(order.status, ol, refused.get(id) ?? ZERO, unit.from, unit.to).sub(used);
        const sum = mine.reduce((s, x) => s.add(x.baseQuantity), ZERO);
        if (sum.gt(available.add(EPS)))
          throw new BadRequestException({
            statusCode: 400,
            code: 'LINK_QUANTITY_EXCEEDED',
            message: tmsg('{ad}: {no} siparişinde bağlanabilecek {miktar} {birim} var; {bagli} bağlanamaz.', { ad: card.name, no: orderNo(order.number), miktar: Math.max(0, Number(available)), birim: unit.to.abbreviation, bagli: Number(sum) }),
            side: 'ORDER',
            orderLineId: id,
            limit: Math.max(0, Number(available)),
            requested: Number(sum),
          });
      }
      const priceDiffs = next.filter((x) => x.priceDiffPermille !== null && Math.abs(x.priceDiffPermille) > settings.priceTolerance);
      if (priceDiffs.length && !note) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'DIFF_NOTE_REQUIRED',
          message: 'Faturada miktar ya da fiyat farkı var; eşlemek için farkın nedenini not olarak yazın.',
          differences: priceDiffs.map((x) => ({ invoiceLineId: x.invoiceLineId, orderLineId: x.orderLineId, priceDiffPermille: x.priceDiffPermille })),
        });
      }
      await this.confirmRelease(tx, inv.id, old, next, orderOf, refused, lines, dto.confirm === true);

      // Fatura girişi yenilenir, ardından siparişlerin karşılıksız kalanı yazılır: ürünler baştan birlikte kilitlenir.
      await lockSettled(tx, touched, invoiceId, lines.map((l) => l.stockProductId));
      const stock = await this.write(tx, access, inv, old, next, lines, name, note);
      await tx.purchaseInvoiceStockGuard.deleteMany({ where: { invoiceId } });
      await this.stock.settleOrders(tx, access, inv, name, before);
      await audit(tx, access, {
        action: 'purchase.invoice_lines_linked',
        entityType: 'INVOICE',
        entityId: invoiceId,
        meta: { documentNo: inv.documentNo, orders: [...new Set(next.map((x) => orderNo(x.order.number)))], before: old.length, after: next.length, note, stockRewritten: stock },
      });
      // Karne uyarısı: fatura fiyat sapması puanı değiştirir.
      await checkScoreAlert(tx, access.accountId, inv.businessId, inv.partyId, this.notifications, access.membershipId);
      return { ...(await this.view(tx, access, inv)), stockRewritten: stock };
    });
  }

  /**
   * Teslimle stoğa girmiş malın bağı azalıyorsa o miktar faturayla ikinci kez
   * girebilir; kişi bunu görüp `confirm` ile yineler. Bütün eşlemesi stok
   * korumasıyla kaldırılmış faturada da bağsız kalan miktar için sorulur.
   */
  private async confirmRelease(tx: Tx, invoiceId: string, old: { orderId: string; orderLineId: string; baseQuantity: Dec }[], next: { orderLineId: string; invoiceLineId: string; quantity: Dec; baseQuantity: Dec }[], orderOf: Map<string, { number: number; receipts: { id: string }[] }>, refused: ReadonlyMap<string, Dec>, lines: { id: string; quantity: Dec; stockProductId: string | null }[], confirmed: boolean) {
    if (confirmed) return;
    const total = (rows: { orderLineId: string; baseQuantity: Dec }[], id: string) => rows.filter((r) => r.orderLineId === id).reduce((s, r) => s.add(r.baseQuantity), ZERO);
    const released = old.find((l) => (orderOf.get(l.orderId)?.receipts.length || refused.has(l.orderLineId)) && total(next, l.orderLineId).add(EPS).lt(total(old, l.orderLineId)));
    let number = released && orderOf.get(released.orderId)!.number;
    if (number === undefined) {
      const guard = await tx.purchaseInvoiceStockGuard.findUnique({ where: { invoiceId }, select: { orderId: true } });
      const open = guard && lines.some((l) => l.stockProductId && next.filter((x) => x.invoiceLineId === l.id).reduce((s, x) => s.add(x.quantity), ZERO).add(EPS).lt(l.quantity));
      if (open) number = (await tx.purchaseOrder.findUnique({ where: { id: guard.orderId }, select: { number: true } }))?.number;
    }
    if (number === undefined) return;
    if (released && !orderOf.get(released.orderId)!.receipts.length)
      throw new ConflictException({ statusCode: 409, code: 'UNLINK_STOCK_WARNING', message: tmsg('{no} siparişinde bu mal geri çevrildi. Bağsız kalan miktar bu faturanın onayıyla stoğa girer. Miktar bu siparişin malı değilse onaylayarak devam edin.', { no: orderNo(number) }) });
    throw new ConflictException({
      statusCode: 409,
      code: 'UNLINK_STOCK_WARNING',
      message: tmsg('{no} siparişinin malı teslimle stoğa girdi. Bağsız kalan miktar bu faturanın onayıyla stoğa ayrıca girer; aynı malsa ikinci kez girmiş olur. Miktar bu siparişin malı değilse onaylayarak devam edin.', { no: orderNo(number) }),
    });
  }

  /** Bağları yazar; onaylı faturada stoğa giren miktar değişiyorsa stok girişini yeniler. */
  private async write(
    tx: Tx,
    access: Access,
    inv: Awaited<ReturnType<InvoiceLinksService['load']>>,
    old: { id: string; invoiceLineId: string; orderId: string; orderLineId: string; quantity: Dec; baseQuantity: Dec; stockedQuantity: Dec }[],
    next: { id: string; invoiceLineId: string; orderId: string; orderLineId: string; quantity: Dec; baseQuantity: Dec; priceDiffPermille: number | null }[],
    lines: Awaited<ReturnType<InvoiceLinksService['invoiceLines']>>,
    name: string,
    note: string | null,
  ): Promise<boolean> {
    const guarded = !!(await tx.purchaseInvoiceStockGuard.count({ where: { invoiceId: inv.id } }));
    const replace = async (stocked: ReadonlyMap<string, Dec>) => {
      await tx.purchaseInvoiceLineLink.deleteMany({ where: { invoiceId: inv.id } });
      if (next.length)
        await tx.purchaseInvoiceLineLink.createMany({
          data: next.map((x) => ({ id: x.id, accountId: access.accountId, invoiceId: inv.id, invoiceLineId: x.invoiceLineId, orderId: x.orderId, orderLineId: x.orderLineId, quantity: x.quantity, baseQuantity: x.baseQuantity, stockedQuantity: stocked.get(x.id) ?? 0, priceDiffPermille: x.priceDiffPermille, note, linkedById: access.userId, linkedByName: name })),
        });
    };
    const entry = inv.status === 'APPROVED' ? await tx.stockEntry.count({ where: { invoiceId: inv.id, status: 'ACTIVE' } }) : 0;
    const skippedBefore = notStockedByLine(old, new Map(old.map((l) => [l.id, l.stockedQuantity])));
    // Onaylıyken stoğa hiç yazmamış fatura (stok modülü kapalıydı) sonradan yazmaz.
    if (inv.status !== 'APPROVED' || (!entry && !skippedBefore.size && !guarded)) {
      await replace(new Map());
      return false;
    }
    const planned = await planStocked(tx, inv.id, next);
    const skipped = notStockedByLine(next, planned);
    const same = !guarded && lines.every((l) => (skipped.get(l.id) ?? ZERO).sub(skippedBefore.get(l.id) ?? ZERO).abs().lte(EPS));
    if (same) {
      await replace(planned);
      return false;
    }
    const effect: EffectInvoice = {
      ...inv, kind: 'PURCHASE', partyType: 'SUPPLIER', partyName: inv.party?.name ?? null,
      lines: lines.map((l) => ({ id: l.id, productName: l.productName, quantity: Number(l.quantity), unit: l.unit, unitPrice: Number(l.unitPrice), base: l.base, vat: l.vat, total: l.total, stockProductId: l.stockProductId, stockUnitId: l.stockUnitId })),
    };
    await this.stock.onReverted(tx, access, effect, name);
    await replace(new Map());
    if (guarded) await tx.purchaseInvoiceStockGuard.deleteMany({ where: { invoiceId: inv.id } });
    await this.stock.onApproved(tx, access, effect, name);
    return true;
  }
}
