/**
 * Tedarikçi karnesi girdisi ve karne uyarısı. Karne (`scorecard`) sipariş,
 * teslim ve fatura eşlemesinden çıkar; bir tedarikçinin son 90 günlük puanı
 * işletmenin ayarındaki eşiğin altına İNDİĞİ anda (teslim alma ya da fatura
 * eşleme sonrasında) stok yönetimi izni olanlara bir kez bildirim gider.
 * Puan eşiğin üstüne çıkınca durum sıfırlanır; yeniden inişte yine bildirilir.
 */
import { Prisma } from '@prisma/client';

import { Tx } from '../db/prisma.service';
import { membersCoveringBranch } from '../notifications/recipients';
import type { NotificationsService } from '../notifications/notifications.service';
import { convertQuantity, convertUnitPrice, ZERO } from '../stock/stock';
import { iso, todayIn, unitMap } from '../stock/stock-common';
import { addDays, orderNo, scorecard, ScoreOrder } from './purchasing';
import type { ProductLine } from './supplier-change';
import { supplierScoreNotice } from '../stock/stock-notices';
import type { Lang } from '../i18n/dictionary';

export const SCORE_INCLUDE = { lines: true, receipts: { where: { status: 'ACTIVE' }, include: { lines: true } }, matches: true, invoiceLinks: true } satisfies Prisma.PurchaseOrderInclude;
export type ScoredOrder = Prisma.PurchaseOrderGetPayload<{ include: typeof SCORE_INCLUDE }>;
type Units = Awaited<ReturnType<typeof unitMap>>;

/** Bir siparişin karne girdisi (miktarlar ürünün stok biriminde, fiyat sapması binde). */
export function scoreOrderOf(o: ScoredOrder, units: Units, baseOf: Map<string, string>): ScoreOrder {
  // Tamamı geri çevrilen araç teslim sayılmaz: süre, malın kabul edildiği güne kadar işler.
  const accepted = o.receipts.filter((r) => r.lines.some((l) => l.quantity.gt(0)));
  const firstReceipt = accepted.length ? accepted.map((r) => iso(r.receiptDate)).sort()[0] : null;
  const lines = o.lines.map((l) => {
    const from = units.get(l.unitId)!;
    const to = units.get(baseOf.get(l.productId) ?? l.unitId) ?? from;
    const conv = from.family === to.family;
    const rejected = o.receipts.flatMap((r) => r.lines).filter((r) => r.orderLineId === l.id).reduce((s, r) => s.add(r.rejectedQuantity), ZERO);
    return { ordered: Number(conv ? convertQuantity(l.quantity, from, to) : l.quantity), rejected: Number(conv ? convertQuantity(rejected, from, to) : rejected), received: Number(conv ? convertQuantity(l.receivedQuantity, from, to) : l.receivedQuantity) };
  });
  const deviations: number[] = [];
  for (const r of o.receipts) {
    for (const rl of r.lines) {
      const ol = o.lines.find((x) => x.id === rl.orderLineId);
      const ordered = Number(ol?.exactUnitPrice ?? ol?.unitPrice ?? 0);
      if (ordered > 0 && rl.unitPrice !== null && rl.quantity.gt(0)) deviations.push(((Number(rl.exactUnitPrice ?? rl.unitPrice) - ordered) / ordered) * 1000);
    }
  }
  for (const m of o.matches) {
    const rows = (m.summary as { rows?: { priceDiffPermille: number | null }[] })?.rows ?? [];
    for (const r of rows) if (r.priceDiffPermille !== null && r.priceDiffPermille !== undefined) deviations.push(r.priceDiffPermille);
  }
  for (const l of o.invoiceLinks) if (l.priceDiffPermille !== null) deviations.push(l.priceDiffPermille);
  return {
    orderDate: iso(o.orderDate),
    expectedDate: o.expectedDate ? iso(o.expectedDate) : null,
    firstReceipt,
    done: o.status === 'RECEIVED' || o.status === 'CLOSED',
    lines,
    rejectedLines: o.receipts.reduce((s, r) => s + r.lines.filter((l) => l.rejectedQuantity.gt(0)).length, 0),
    priceDeviations: deviations,
  };
}

/** Siparişin ürün satırları (miktar ve fiyat stok biriminde): karnenin nedeni buradan çıkar. */
export function productLinesOf(o: Pick<ScoredOrder, 'id' | 'number' | 'orderDate' | 'expectedDate' | 'status' | 'supplierId' | 'lines' | 'receipts'>, units: Units, baseOf: Map<string, string>): ProductLine[] {
  return o.lines.map((l) => {
    const from = units.get(l.unitId)!;
    const base = units.get(baseOf.get(l.productId) ?? l.unitId) ?? from;
    const to = base.family === from.family ? base : from;
    const amount = (q: Prisma.Decimal) => Number(convertQuantity(q, from, to));
    const price = (x: { unitPrice: Prisma.Decimal | null; exactUnitPrice: Prisma.Decimal | null }) => { const p = x.exactUnitPrice ?? x.unitPrice; return p === null ? null : Number(convertUnitPrice(p, from, to)); };
    const got = o.receipts.flatMap((r) => r.lines.filter((x) => x.orderLineId === l.id).map((x) => ({ day: iso(r.receiptDate), line: x })));
    const came = got.filter((g) => g.line.quantity.gt(0));
    return {
      orderId: o.id,
      no: orderNo(o.number),
      orderDate: iso(o.orderDate),
      expectedDate: o.expectedDate && iso(o.expectedDate),
      done: o.status === 'RECEIVED' || o.status === 'CLOSED',
      supplierId: o.supplierId,
      productId: l.productId,
      ordered: amount(l.quantity),
      received: amount(l.receivedQuantity),
      rejected: amount(got.reduce((s, g) => s.add(g.line.rejectedQuantity), ZERO)),
      firstReceipt: came.map((g) => g.day).sort()[0] ?? null,
      orderPrice: price(l),
      receipts: came.map((g) => ({ day: g.day, quantity: amount(g.line.quantity), price: price(g.line) })),
    };
  });
}

/** Uyarı kararı: eşiğin altına iniş anında bildir; durum (altında mı) her hesapta güncellenir. */
export function scoreAlertDecision(score: number | null, threshold: number | null, wasBelow: boolean): { below: boolean; notify: boolean } {
  if (threshold === null || score === null) return { below: false, notify: false };
  const below = score < threshold;
  return { below, notify: below && !wasBelow };
}

/**
 * Tedarikçinin işletmedeki son 90 günlük puanını hesaplar ve eşiğin altına
 * indiyse bildirir. Çağıranın işlemi içinde çalışır (işlem geri alınırsa
 * bildirim de oluşmaz). Dönüş: hesaplanan puan ve bildirim gidip gitmediği.
 */
export async function checkScoreAlert(
  tx: Tx,
  accountId: string,
  businessId: string,
  supplierId: string,
  notifications: NotificationsService | undefined,
  exclude: string | null,
): Promise<{ score: number | null; notified: boolean }> {
  const settings = await tx.purchaseSettings.findUnique({ where: { businessId }, select: { scoreAlert: true } });
  const threshold = settings?.scoreAlert ?? null;
  if (threshold === null) return { score: null, notified: false };
  const business = await tx.business.findUnique({ where: { id: businessId }, select: { timezone: true } });
  const today = todayIn(business?.timezone ?? 'Europe/Istanbul');
  const from = new Date(`${addDays(today, -89)}T00:00:00Z`);
  const orders = await tx.purchaseOrder.findMany({
    where: { businessId, supplierId, status: { notIn: ['DRAFT', 'CANCELLED'] }, orderDate: { gte: from } },
    include: SCORE_INCLUDE,
  });
  const units = await unitMap(tx);
  const products = await tx.stockProduct.findMany({ where: { id: { in: [...new Set(orders.flatMap((o) => o.lines.map((l) => l.productId)))] } }, select: { id: true, unitId: true } });
  const baseOf = new Map(products.map((p) => [p.id, p.unitId]));
  const card = scorecard(orders.map((o) => scoreOrderOf(o, units, baseOf)));
  const prev = await tx.supplierScoreAlert.findUnique({ where: { businessId_supplierId: { businessId, supplierId } } });
  const d = scoreAlertDecision(card.score, threshold, prev?.below ?? false);
  if (card.score === null) return { score: null, notified: false };
  await tx.supplierScoreAlert.upsert({
    where: { businessId_supplierId: { businessId, supplierId } },
    create: { accountId, businessId, supplierId, score: card.score, below: d.below, alertedAt: d.notify ? new Date() : null },
    update: { score: card.score, below: d.below, ...(d.notify ? { alertedAt: new Date() } : {}) },
  });
  if (!d.notify || !notifications) return { score: card.score, notified: d.notify };
  const supplier = await tx.ledgerParty.findUnique({ where: { id: supplierId }, select: { name: true } });
  const branches = await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true, businessId: true } });
  const recipients = new Set<string>();
  for (const b of branches) for (const m of await membersCoveringBranch(tx, accountId, 'STOCK_MANAGE', b)) recipients.add(m);
  const score = card.score;
  const text = (lang: Lang) =>
    supplierScoreNotice(lang, {
      supplier: supplier?.name ?? null,
      score,
      threshold,
      grade: card.grade,
      onTime: card.onTimeRate === null ? null : Math.round(card.onTimeRate * 100),
      fill: card.fillRate === null ? null : Math.round(card.fillRate * 100),
      rejected: card.rejectRate === null ? null : Math.round(card.rejectRate * 100),
      priceDeviation: card.avgPriceDeviationPermille === null ? null : (card.avgPriceDeviationPermille / 10).toLocaleString('tr-TR', { maximumFractionDigits: 1 }),
    });
  await notifications.notifyLocalized(tx, accountId, {
    kind: 'STOCK_SUPPLIER_SCORE_LOW',
    title: (lang) => text(lang).title,
    body: (lang) => text(lang).body,
    link: `/panel/stok/satin-alma?sekme=tedarikciler`,
    recipients: [...recipients],
    exclude,
  });
  return { score: card.score, notified: true };
}
