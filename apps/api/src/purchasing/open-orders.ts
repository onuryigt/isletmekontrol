/**
 * Açık sipariş uyarısı: aynı tedarikçinin ya da aynı ürünün onaylı siparişi
 * beklerken mal elle ya da faturayla girilirse, sipariş de teslim alınınca
 * stok ikiye katlanır.
 */
import { ConflictException } from '@nestjs/common';

import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { isModuleEnabled } from '../modules/module-state';
import { iso, unitMap } from '../stock/stock-common';
import { OPEN_ORDER, ORDER_STATUSES, orderNo, OrderStatus } from './purchasing';
import { ordersOfInvoice } from './unbacked-receipts';

const READERS = ['STOCK_VIEW', 'STOCK_ENTRY', 'STOCK_MANAGE'] as const;
const LIMIT = 20;

export interface GoodsIn {
  businessId: string;
  /** Malın gireceği deponun şubesi. */
  branchId: string;
  productIds: string[];
  supplierId?: string | null;
  supplierName?: string | null;
}

export async function openOrdersFor(tx: Tx, access: Access, g: GoodsIn) {
  const entering = new Set(g.productIds);
  const name = g.supplierName?.trim().replace(/\s+/g, ' ');
  const suppliers = g.supplierId
    ? [g.supplierId]
    : name
      ? (await tx.ledgerParty.findMany({ where: { businessId: g.businessId, isSupplier: true, name: { equals: name, mode: 'insensitive' } }, select: { id: true } })).map((p) => p.id)
      : [];
  const rows = await tx.purchaseOrder.findMany({
    where: { businessId: g.businessId, branchId: g.branchId, status: { in: [...OPEN_ORDER] }, OR: [{ supplierId: { in: suppliers } }, { lines: { some: { productId: { in: [...entering] } } } }] },
    include: { lines: { orderBy: { sortOrder: 'asc' } } },
    orderBy: [{ expectedDate: { sort: 'asc', nulls: 'last' } }, { number: 'asc' }],
    take: 200,
  });
  const found = rows.flatMap((o) => {
    const lines = o.lines.filter((l) => l.quantity.gt(l.receivedQuantity));
    const matchedBy = [
      ...(lines.length && suppliers.includes(o.supplierId) ? (['SUPPLIER'] as const) : []),
      ...(lines.some((l) => entering.has(l.productId)) ? (['PRODUCT'] as const) : []),
    ];
    return matchedBy.length ? [{ o, lines, matchedBy }] : [];
  });
  if (!found.length) return null;
  // Aynı ürünü bekleyen sipariş, yalnız tedarikçisi aynı olandan önce gelir.
  found.sort((a, b) => Number(b.matchedBy.includes('PRODUCT')) - Number(a.matchedBy.includes('PRODUCT')));
  const shown = found.slice(0, LIMIT);
  const branch = { id: g.branchId, businessId: g.businessId };
  // Faturayı onaylayan stok görmüyorsa siparişin içeriği değil, yalnız varlığı söylenir.
  const seesLines = READERS.some((p) => access.coversBranch(p, branch));
  const [parties, products, units] = await Promise.all([
    tx.ledgerParty.findMany({ where: { id: { in: shown.map((f) => f.o.supplierId) } }, select: { id: true, name: true } }),
    seesLines ? tx.stockProduct.findMany({ where: { id: { in: shown.flatMap((f) => f.lines.map((l) => l.productId)) } }, select: { id: true, name: true } }) : [],
    unitMap(tx),
  ]);
  const nameOf = (list: { id: string; name: string }[], id: string) => list.find((x) => x.id === id)?.name ?? '';
  return {
    code: 'OPEN_ORDER_EXISTS' as const,
    count: found.length,
    orders: shown.map(({ o, lines, matchedBy }) => ({
      id: o.id,
      no: orderNo(o.number),
      status: o.status as OrderStatus,
      statusLabel: ORDER_STATUSES[o.status as OrderStatus],
      supplier: { id: o.supplierId, name: nameOf(parties, o.supplierId) },
      orderDate: iso(o.orderDate),
      expectedDate: o.expectedDate ? iso(o.expectedDate) : null,
      matchedBy,
      canReceive: access.coversBranch('STOCK_ENTRY', branch),
      canMatch: access.coversBranch('STOCK_MANAGE', branch),
      lines: seesLines
        ? lines.map((l) => ({
            orderLineId: l.id,
            product: { id: l.productId, name: nameOf(products, l.productId) },
            remaining: Number(l.quantity.sub(l.receivedQuantity)),
            unit: units.get(l.unitId)?.abbreviation ?? '',
            entering: entering.has(l.productId),
          }))
        : null,
    })),
  };
}
export type OpenOrderWarning = NonNullable<Awaited<ReturnType<typeof openOrdersFor>>>;

/**
 * `false`: sor. `true`: kişi uyarıyı gördü, devam ediyor. Alan hiç gelmezse
 * (soruyu göstermeyi bilmeyen ekran) kayıt eskisi gibi yazılır, yanıt uyarır.
 */
export function askOpenOrders(warning: OpenOrderWarning | null, confirmed: boolean | undefined, message: string) {
  if (warning && confirmed === false) throw new ConflictException({ statusCode: 409, message, ...warning });
}

/** Faturanın malını stoğa sokmuş sipariş teslimleri (eşleme, kaldırılmış eşlemenin koruması ya da satır bağları üzerinden). */
export async function receiptsOfInvoice(tx: Tx, invoiceId: string) {
  const matched = !!(await tx.purchaseInvoiceMatch.findUnique({ where: { invoiceId }, select: { orderId: true } }));
  const orderIds = await ordersOfInvoice(tx, invoiceId);
  const receipts = await tx.purchaseReceipt.findMany({ where: { orderId: { in: orderIds }, status: 'ACTIVE' }, select: { stockEntryId: true, lines: { select: { orderLineId: true, productId: true, rejectedQuantity: true } } } });
  return { matched, entryIds: receipts.flatMap((r) => r.stockEntryId ?? []), rejected: receipts.flatMap((r) => r.lines).filter((l) => l.rejectedQuantity.gt(0)) };
}

interface InvoiceGoods {
  id: string;
  businessId: string;
  branchId: string;
  kind: string;
  partyType: string;
  partyId: string | null;
  isReturn: boolean;
  stockTransferId?: string | null;
  stockWarehouseId?: string | null;
  lines: { id: string; stockProductId?: string | null }[];
}

/** Onaylanınca stoğa mal sokacak faturanın uyarısı; siparişle eşli fatura o siparişin malıdır, sorulmaz. */
export async function openOrdersForInvoice(tx: Tx, access: Access, i: InvoiceGoods) {
  // Siparişe bağlı satır o siparişin malıdır, sorulmaz.
  const linked = new Set((await tx.purchaseInvoiceLineLink.findMany({ where: { invoiceId: i.id }, select: { invoiceLineId: true } })).map((l) => l.invoiceLineId));
  const productIds = i.lines.filter((l) => !linked.has(l.id)).map((l) => l.stockProductId).filter((x): x is string => !!x);
  if (i.kind !== 'PURCHASE' || i.partyType !== 'SUPPLIER' || i.isReturn || i.stockTransferId || !productIds.length) return null;
  if (!(await isModuleEnabled(tx, 'STOCK'))) return null;
  const receipts = await receiptsOfInvoice(tx, i.id);
  if (receipts.matched || (!linked.size && receipts.entryIds.length)) return null;
  const warehouse = i.stockWarehouseId ? await tx.stockWarehouse.findUnique({ where: { id: i.stockWarehouseId }, select: { branchId: true } }) : null;
  return openOrdersFor(tx, access, { businessId: i.businessId, branchId: warehouse?.branchId ?? i.branchId, productIds, supplierId: i.partyId });
}
