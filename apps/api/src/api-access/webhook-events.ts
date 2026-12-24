/**
 * Dış sisteme gidecek olaylar: hangi yazım haber değeri taşır ve kuyruğa nasıl girer.
 *
 * Olay, haber verdiği satış ya da stok kaydıyla aynı işlemde yazılır: işlem geri alınırsa
 * olay da oluşmaz. Burada ağ yoktur; gönderimi `webhook-dispatcher.ts` ayrı işlemde yapar,
 * satış yolu alıcıyı beklemez.
 */
import type { Prisma, SaleStatus, SaleType } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import type { Tx } from '../db/prisma.service';
import { branchBlocks } from '../modules/branch-policy';
import { isModuleEnabled } from '../modules/module-state';

export const WEBHOOK_EVENTS = ['sale.completed', 'sale.updated', 'sale.cancelled', 'sale.refunded', 'stock.changed'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
export const WEBHOOK_TEST_EVENT = 'webhook.test';

const CHUNK = 200;

export interface SaleState {
  status: SaleStatus;
  total: number;
  discountTotal: number;
  taxTotal: number | null;
  tipTotal: number;
}

/**
 * Fişin yazımı dışarıya hangi olay olarak gider? Açık adisyonun ara kayıtları ve hiç
 * tamamlanmamış fişin iptali haber değildir; aynı içerikle yeniden gönderim de.
 */
export function saleEventOf(before: SaleState | null, after: SaleState & { type: SaleType }): WebhookEvent | null {
  const announced = before?.status === 'COMPLETED';
  if (after.status === 'CANCELLED') return announced ? 'sale.cancelled' : null;
  if (after.status !== 'COMPLETED') return announced ? 'sale.updated' : null;
  if (!announced) return after.type === 'RETURN' ? 'sale.refunded' : 'sale.completed';
  const same = before.total === after.total && before.discountTotal === after.discountTotal && before.taxTotal === after.taxTotal && before.tipTotal === after.tipTotal;
  return same ? null : 'sale.updated';
}

interface Listener {
  id: string;
  events: string[];
  branchIds: string[];
}

/** Olayı bekleyen açık alıcılar; yoksa tek sorguyla biter. */
async function listeners(tx: Tx, accountId: string, events: readonly WebhookEvent[]) {
  const rows: Listener[] = await tx.webhookEndpoint.findMany({
    where: { accountId, active: true, archivedAt: null, events: { hasSome: [...events] } },
    select: { id: true, events: true, branchIds: true },
  });
  if (!rows.length || !(await isModuleEnabled(tx, 'API_ACCESS'))) return null;
  // Veri API'si kapatılan şubenin verisi bu yoldan da çıkmaz.
  const closed = new Set((await branchBlocks(tx, accountId)).filter((b) => b.blocked.includes('API_ACCESS')).map((b) => b.branchId));
  return (event: WebhookEvent, branchId: string) =>
    closed.has(branchId) ? [] : rows.filter((r) => r.events.includes(event) && (!r.branchIds.length || r.branchIds.includes(branchId)));
}

export function eventBody(type: string, branchId: string | null, data: Prisma.InputJsonObject, at = new Date(), id = randomUUID()) {
  return { id, type, createdAt: at.toISOString(), branchId, data };
}

function deliveriesOf(accountId: string, targets: { id: string }[], event: WebhookEvent, branchId: string, data: Prisma.InputJsonObject) {
  const now = new Date();
  const payload = eventBody(event, branchId, data, now);
  return targets.map((e) => ({ accountId, endpointId: e.id, eventId: payload.id, event, branchId, payload, nextAttemptAt: now, createdAt: now }));
}

const tl = (kurus: number | null) => (kurus === null ? null : Math.round(kurus) / 100);
/** Satış ekranında iade fişinin kimliği: asıl adisyon + ":refund:" + sıra. */
const refundOf = (externalId: string) => /^(.+):refund:\d+$/.exec(externalId)?.[1] ?? null;

export async function enqueueSaleEvents(tx: Tx, accountId: string, changes: { saleId: string; event: WebhookEvent }[]) {
  if (!changes.length) return;
  const match = await listeners(tx, accountId, [...new Set(changes.map((c) => c.event))]);
  if (!match) return;
  for (let i = 0; i < changes.length; i += CHUNK) {
    const part = changes.slice(i, i + CHUNK);
    // Alanlar `/v1/sales/receipts` satırıyla aynıdır.
    const rows = await tx.sale.findMany({
      where: { accountId, id: { in: part.map((c) => c.saleId) } },
      select: {
        id: true, branchId: true, sourceId: true, externalId: true, receiptNo: true, soldAt: true, businessDate: true, type: true, status: true,
        total: true, discountTotal: true, taxTotal: true, tipTotal: true, currency: true, tableName: true, guestCount: true, channel: true, orderType: true, staffName: true,
        items: { select: { name: true, category: true, productCode: true, quantity: true, unitPrice: true, total: true, discountTotal: true, taxRateBp: true }, orderBy: { lineNo: 'asc' } },
        payments: { select: { method: true, label: true, amount: true } },
      },
    });
    const sales = new Map(rows.map((s) => [s.id, s]));
    const originals = rows.flatMap((s) => (s.type === 'RETURN' && refundOf(s.externalId) ? [{ sourceId: s.sourceId, externalId: refundOf(s.externalId)! }] : []));
    const found = originals.length ? await tx.sale.findMany({ where: { accountId, OR: originals }, select: { id: true, externalId: true } }) : [];
    const original = new Map(found.map((s) => [s.externalId, s.id]));
    const data = part.flatMap(({ saleId, event }) => {
      const s = sales.get(saleId);
      const targets = s ? match(event, s.branchId) : [];
      if (!s || !targets.length) return [];
      return deliveriesOf(accountId, targets, event, s.branchId, {
        sale: {
          id: s.id,
          branchId: s.branchId,
          sourceId: s.sourceId,
          externalId: s.externalId,
          originalSaleId: s.type === 'RETURN' ? (original.get(refundOf(s.externalId) ?? '') ?? null) : null,
          receiptNo: s.receiptNo,
          soldAt: s.soldAt.toISOString(),
          businessDate: s.businessDate?.toISOString().slice(0, 10) ?? null,
          type: s.type,
          status: s.status,
          total: tl(s.total),
          discountTotal: tl(s.discountTotal),
          taxTotal: tl(s.taxTotal),
          tipTotal: tl(s.tipTotal),
          currency: s.currency,
          tableName: s.tableName,
          guestCount: s.guestCount,
          channel: s.channel,
          orderType: s.orderType,
          staffName: s.staffName,
          items: s.items.map((x) => ({
            name: x.name, category: x.category, code: x.productCode, quantity: Number(x.quantity), unitPrice: tl(x.unitPrice), total: tl(x.total),
            discountTotal: tl(x.discountTotal), taxRate: x.taxRateBp === null ? null : x.taxRateBp / 100,
          })),
          payments: s.payments.map((x) => ({ method: x.method, label: x.label, amount: tl(x.amount) })),
        },
      });
    });
    if (data.length) await tx.webhookDelivery.createMany({ data });
  }
}

/** Aynı işlemdeki hareketler şube başına tek olayda gider. Maliyet ve not dışarı çıkmaz. */
export async function enqueueStockEvents(tx: Tx, accountId: string, movementIds: string[]) {
  if (!movementIds.length) return;
  const match = await listeners(tx, accountId, ['stock.changed']);
  if (!match) return;
  for (let i = 0; i < movementIds.length; i += CHUNK) {
    const rows = await tx.stockMovement.findMany({
      where: { accountId, id: { in: movementIds.slice(i, i + CHUNK) } },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true, branchId: true, type: true, quantity: true, balanceAfter: true, businessDate: true, sourceType: true, sourceId: true, createdAt: true,
        warehouse: { select: { id: true, name: true } },
        product: { select: { id: true, code: true, name: true, unit: { select: { abbreviation: true } } } },
      },
    });
    const data = [...new Set(rows.map((r) => r.branchId))].flatMap((branchId) => {
      const targets = match('stock.changed', branchId);
      if (!targets.length) return [];
      return deliveriesOf(accountId, targets, 'stock.changed', branchId, {
        movements: rows.filter((r) => r.branchId === branchId).map((r) => ({
          id: r.id,
          at: r.createdAt.toISOString(),
          businessDate: r.businessDate.toISOString().slice(0, 10),
          type: r.type,
          warehouseId: r.warehouse.id,
          warehouseName: r.warehouse.name,
          productId: r.product.id,
          productCode: r.product.code,
          productName: r.product.name,
          unit: r.product.unit.abbreviation,
          quantity: r.quantity.toString(),
          balanceAfter: r.balanceAfter.toString(),
          sourceType: r.sourceType,
          sourceId: r.sourceId,
        })),
      });
    });
    if (data.length) await tx.webhookDelivery.createMany({ data });
  }
}
