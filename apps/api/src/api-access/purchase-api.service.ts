/**
 * Dış programın (muhasebe, tedarikçi portalı) satınalma siparişlerini okuması ve
 * kendi durumunu geri yazması (docs/sozlesme/dis-satinalma.md). Yazılan durum
 * bilgidir: siparişin kendi durumu, teslim alma ve stok yalnız panelden değişir.
 */
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { audit } from '../audit/audit';
import type { Tx } from '../db/prisma.service';
import { validateBody } from '../pos-hub/source-events';
import { OPEN_ORDER, orderNo } from '../purchasing/purchasing';
import { linePrice } from '../purchasing/purchasing.service';
import { ApiKeyContext } from './api-key.guard';
import { PurchaseOrdersQueryDto, PurchaseOrderStatusDto, VISIBLE_ORDERS } from './purchase-api.dto';
import { DataApiService, decodeCursor, page, tl, V1_DEFAULT_LIMIT } from './v1.service';

const CLOCK_SKEW_MS = 5 * 60_000;
const INCLUDE = { lines: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] } } satisfies Prisma.PurchaseOrderInclude;
type Row = Prisma.PurchaseOrderGetPayload<{ include: typeof INCLUDE }>;
const day = (d: Date | null) => d && d.toISOString().slice(0, 10);

@Injectable()
export class PurchaseApiService {
  constructor(private readonly api: DataApiService) {}

  list(key: ApiKeyContext, q: PurchaseOrdersQueryDto) {
    const limit = q.limit ?? V1_DEFAULT_LIMIT;
    const cursor = decodeCursor(q.cursor);
    return this.api.run(key, ['STOCK'], async (tx) => {
      const scope = await this.api.branchFilter(tx, key, q.branchId, 'STOCK');
      const rows = await tx.purchaseOrder.findMany({
        where: {
          ...(scope ? { branchId: { in: scope } } : {}),
          ...(q.supplierId ? { supplierId: q.supplierId } : {}),
          status: { in: q.status === 'OPEN' ? [...OPEN_ORDER] : q.status ? [q.status] : [...VISIBLE_ORDERS] },
          AND: [
            q.updatedSince ? { updatedAt: { gte: new Date(q.updatedSince) } } : {},
            cursor?.at ? { OR: [{ updatedAt: { gt: cursor.at } }, { updatedAt: cursor.at, id: { gt: cursor.id } }] } : {},
          ],
        },
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        take: limit + 1,
        include: INCLUDE,
      });
      const p = page(rows, limit, (o) => o.updatedAt);
      return { items: await this.views(tx, p.items), nextCursor: p.nextCursor };
    });
  }

  one(key: ApiKeyContext, id: string) {
    return this.api.run(key, ['STOCK'], async (tx) => (await this.views(tx, [await this.find(tx, key, id)]))[0]);
  }

  async setStatus(key: ApiKeyContext, id: string, body: unknown) {
    const dto = await validateBody(PurchaseOrderStatusDto, body);
    const now = new Date();
    const at = dto.occurredAt ? new Date(dto.occurredAt) : now;
    if (at.getTime() > now.getTime() + CLOCK_SKEW_MS) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'occurredAt ileri bir an olamaz.' });
    return this.api.run(key, ['STOCK'], async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_orders WHERE account_id = ${key.accountId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
      const order = await this.find(tx, key, id);
      if (order.status === 'CANCELLED') throw new ConflictException({ statusCode: 409, code: 'ORDER_CANCELLED', message: 'Sipariş iptal edilmiş; durum yazılamaz.' });
      const next = {
        externalStatus: dto.status,
        externalReference: dto.reference === undefined ? order.externalReference : dto.reference || null,
        externalNote: dto.note || null,
      };
      const same = (Object.keys(next) as (keyof typeof next)[]).every((k) => next[k] === order[k]);
      // Geciken bildirim yenisinin üstüne yazmaz.
      const stale = !!dto.occurredAt && !!order.externalAt && at < order.externalAt;
      if (same || stale) return { ...(await this.views(tx, [order]))[0], changed: false };
      const { name } = await tx.apiKey.findUniqueOrThrow({ where: { id: key.keyId }, select: { name: true } });
      const row = await tx.purchaseOrder.update({ where: { id }, data: { ...next, externalSource: name, externalAt: at }, include: INCLUDE });
      await audit(tx, { accountId: key.accountId, userId: null }, {
        action: 'api.purchase_order_status', entityType: 'PURCHASE_ORDER', entityId: id,
        meta: { via: 'API', keyName: name, keyPrefix: key.prefix, no: orderNo(order.number), before: order.externalStatus, after: dto.status, reference: next.externalReference },
      });
      return { ...(await this.views(tx, [row]))[0], changed: true };
    });
  }

  /** Kapsam dışındaki şubenin siparişi ve taslak yok sayılır. */
  private async find(tx: Tx, key: ApiKeyContext, id: string): Promise<Row> {
    const scope = await this.api.branchFilter(tx, key, undefined, 'STOCK');
    const row = await tx.purchaseOrder.findFirst({ where: { id, status: { in: [...VISIBLE_ORDERS] }, ...(scope ? { branchId: { in: scope } } : {}) }, include: INCLUDE });
    if (!row) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'Sipariş bulunamadı.' });
    return row;
  }

  private async views(tx: Tx, rows: Row[]) {
    if (!rows.length) return [];
    const ids = <T>(pick: (o: Row) => T[]) => [...new Set(rows.flatMap(pick))];
    const [suppliers, warehouses, products, units, businesses] = await Promise.all([
      tx.ledgerParty.findMany({ where: { id: { in: ids((o) => [o.supplierId]) } }, select: { id: true, name: true } }),
      tx.stockWarehouse.findMany({ where: { id: { in: ids((o) => [o.warehouseId]) } }, select: { id: true, name: true } }),
      tx.stockProduct.findMany({ where: { id: { in: ids((o) => o.lines.map((l) => l.productId)) } }, select: { id: true, code: true, name: true } }),
      tx.stockUnit.findMany({ where: { id: { in: ids((o) => o.lines.map((l) => l.unitId)) } }, select: { id: true, abbreviation: true } }),
      tx.business.findMany({ where: { id: { in: ids((o) => [o.businessId]) } }, select: { id: true, currency: true } }),
    ]);
    const by = <T extends { id: string }>(list: T[]) => new Map(list.map((x) => [x.id, x]));
    const [supplier, warehouse, product, unit, business] = [by(suppliers), by(warehouses), by(products), by(units), by(businesses)];
    return rows.map((o) => ({
      id: o.id,
      number: orderNo(o.number),
      status: o.status,
      branchId: o.branchId,
      warehouseId: o.warehouseId,
      warehouseName: warehouse.get(o.warehouseId)?.name ?? '',
      supplierId: o.supplierId,
      supplierName: supplier.get(o.supplierId)?.name ?? '',
      orderDate: day(o.orderDate),
      expectedDate: day(o.expectedDate),
      note: o.note,
      currency: business.get(o.businessId)?.currency ?? 'TRY',
      /** KDV hariç; fiyatı girilmemiş satırları içermez. */
      total: tl(o.totalAmount),
      lines: o.lines.map((l) => ({
        id: l.id,
        productId: l.productId,
        productCode: product.get(l.productId)?.code ?? null,
        productName: product.get(l.productId)?.name ?? '',
        quantity: l.quantity.toString(),
        receivedQuantity: l.receivedQuantity.toString(),
        unit: unit.get(l.unitId)?.abbreviation ?? '',
        unitPrice: linePrice(l)?.div(100).toString() ?? null,
        note: l.note,
      })),
      external: o.externalStatus && { status: o.externalStatus, reference: o.externalReference, note: o.externalNote, source: o.externalSource, at: o.externalAt },
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
    }));
  }
}
