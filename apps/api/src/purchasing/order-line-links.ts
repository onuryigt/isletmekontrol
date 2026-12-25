/**
 * Alış faturasının satırlarını sipariş satırlarına bağlayan kayıtların stok
 * hesabı. Mal stoğa bir kez girer: ya teslimle ya da faturanın onayıyla.
 *
 * - Siparişin stoğa yazan bir teslimi varsa mal teslimle girer; faturanın bağlı
 *   miktarı stoğa girmez.
 * - Yoksa bağlı miktar faturanın onayıyla girer (`stockedQuantity`); sonraki
 *   teslim o kadarını stoğa yazmaz (`stockSkipped`).
 * - Faturanın onayı kalkıp geri verilirse yalnız teslimin atladığı ama artık
 *   karşılığı kalmayan miktar yeniden girer.
 *
 * Miktarlar stok kartının birimindedir. Çağıran, faturayı ve siparişleri önceden
 * kilitler (`lockRows` sırası).
 */
import { ConflictException } from '@nestjs/common';

import { tmsg } from '../i18n/msg';
import { convertQuantity, Dec, dec, UnitRef, ZERO } from '../stock/stock';
import { unitMap, unitsFor } from '../stock/stock-common';
import type { Tx } from '../db/prisma.service';

type ReceiptGoods = { stockEntryId: string | null; lines: readonly { quantity: Dec; rejectedQuantity: Dec }[] };

/**
 * Siparişin malını stoğa teslim mi yazdı? Mal yalnız geri çevrildiyse de evet:
 * hiçbir şey kabul edilmedi, fatura onaylanınca stoğa girmemeli.
 */
export function stockedByReceipt(active: readonly ReceiptGoods[]): boolean {
  return active.some((r) => r.stockEntryId) || refusedOnly(active);
}

/** Gelen malın tamamı geri çevrildi mi (kabul edilen yok). */
export function refusedOnly(active: readonly Pick<ReceiptGoods, 'lines'>[]): boolean {
  const lines = active.flatMap((r) => r.lines);
  return lines.some((l) => l.rejectedQuantity.gt(0)) && !lines.some((l) => l.quantity.gt(0));
}

/** Bağlı miktarın faturanın onayıyla stoğa girecek kısmı. */
export function stockedShare(quantity: Dec, line: { receivedToStock: boolean; skipped: Dec; stockedByOthers: Dec }): Dec {
  if (!line.receivedToStock) return quantity;
  const unbacked = line.skipped.sub(line.stockedByOthers);
  return unbacked.lte(0) ? ZERO : unbacked.lt(quantity) ? unbacked : quantity;
}

/** Teslim alınan miktarın, mal faturayla girmiş olduğu için stoğa yazılmayacak kısmı. */
export function skippedShare(quantity: Dec, stocked: Dec, skippedBefore: Dec): Dec {
  const left = stocked.sub(skippedBefore);
  return left.lte(0) ? ZERO : left.lt(quantity) ? left : quantity;
}

export interface LinkQuantity {
  id: string;
  invoiceLineId: string;
  orderId: string;
  orderLineId: string;
  quantity: Dec;
  baseQuantity: Dec;
}

/** Her bağın stoğa faturayla girecek miktarı (stok birimiyle). Yazmaz. */
export async function planStocked(tx: Tx, invoiceId: string, links: readonly LinkQuantity[]): Promise<Map<string, Dec>> {
  const out = new Map<string, Dec>();
  if (!links.length) return out;
  const orderIds = [...new Set(links.map((l) => l.orderId))];
  const lineIds = [...new Set(links.map((l) => l.orderLineId))];
  const receipts = await tx.purchaseReceipt.findMany({ where: { orderId: { in: orderIds }, status: 'ACTIVE' }, select: { orderId: true, stockEntryId: true, lines: { select: { orderLineId: true, stockSkipped: true, quantity: true, rejectedQuantity: true } } } });
  const toStock = new Set(orderIds.filter((id) => stockedByReceipt(receipts.filter((r) => r.orderId === id))));
  const others = await tx.purchaseInvoiceLineLink.findMany({ where: { orderLineId: { in: lineIds }, invoiceId: { not: invoiceId } }, select: { orderLineId: true, stockedQuantity: true } });
  const stocked = new Map<string, Dec>();
  for (const o of others) stocked.set(o.orderLineId, (stocked.get(o.orderLineId) ?? ZERO).add(o.stockedQuantity));
  const skipped = await skippedBase(tx, receipts.flatMap((r) => r.lines));
  for (const l of links) {
    const before = stocked.get(l.orderLineId) ?? ZERO;
    const share = stockedShare(l.baseQuantity, { receivedToStock: toStock.has(l.orderId), skipped: skipped.get(l.orderLineId) ?? ZERO, stockedByOthers: before });
    out.set(l.id, share);
    stocked.set(l.orderLineId, before.add(share));
  }
  return out;
}

/** Teslimlerde atlanan miktarlar, sipariş satırına göre ve stok birimiyle. */
export async function skippedBase(tx: Tx, rows: readonly { orderLineId: string; stockSkipped: Dec }[]): Promise<Map<string, Dec>> {
  const out = new Map<string, Dec>();
  const some = rows.filter((r) => !r.stockSkipped.isZero());
  if (!some.length) return out;
  const unitsOf = await orderLineUnits(tx, some.map((r) => r.orderLineId));
  for (const r of some) {
    const u = unitsOf.get(r.orderLineId);
    if (u) out.set(r.orderLineId, (out.get(r.orderLineId) ?? ZERO).add(convertQuantity(r.stockSkipped, u.from, u.to)));
  }
  return out;
}

/** Sipariş satırının birimi (`from`) ve kartın stok birimi (`to`). */
export async function orderLineUnits(tx: Tx, orderLineIds: readonly string[]): Promise<Map<string, { from: UnitRef; to: UnitRef }>> {
  const lines = await tx.purchaseOrderLine.findMany({ where: { id: { in: [...new Set(orderLineIds)] } }, select: { id: true, unitId: true, productId: true } });
  const products = new Map((await tx.stockProduct.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.productId))] } }, select: { id: true, unitId: true, name: true } })).map((p) => [p.id, p]));
  const units = await unitMap(tx);
  const out = new Map<string, { from: UnitRef; to: UnitRef }>();
  for (const l of lines) {
    const p = products.get(l.productId);
    if (p) out.set(l.id, unitsFor(units, l.unitId, p.unitId, p.name));
  }
  return out;
}

/** Fatura satırı başına, faturanın birimiyle, stoğa girmeyecek miktar. */
export function notStockedByLine(links: readonly LinkQuantity[], stocked: ReadonlyMap<string, Dec>): Map<string, Dec> {
  const out = new Map<string, Dec>();
  for (const l of links) {
    const share = stocked.get(l.id) ?? ZERO;
    const left = share.gte(l.baseQuantity) ? ZERO : share.isZero() ? dec(l.quantity) : dec(l.quantity).mul(l.baseQuantity.sub(share)).div(l.baseQuantity);
    if (!left.isZero()) out.set(l.invoiceLineId, (out.get(l.invoiceLineId) ?? ZERO).add(left));
  }
  return out;
}

/** Kalemleri baştan yazılacak faturanın bağları; `keepLinks` yeni kalemlere taşır. */
export async function readLinks(tx: Tx, invoiceId: string) {
  const links = await tx.purchaseInvoiceLineLink.findMany({ where: { invoiceId } });
  const lines = links.length ? await tx.ledgerInvoiceLine.findMany({ where: { invoiceId }, orderBy: { sortOrder: 'asc' } }) : [];
  return { links, lines };
}

/**
 * Onaysız faturanın kalemleri düzeltilince siparişe bağlı kalemi yeni kalemde
 * bulur (aynı sıra, yoksa aynı stok kartı ve birim). Bulunamazsa ya da yeni
 * miktar bağlı miktardan azsa 409: bağ sessizce düşerse mal ikinci kez girerdi.
 */
export async function keepLinks(tx: Tx, invoiceId: string, saved: Awaited<ReturnType<typeof readLinks>>) {
  if (!saved.links.length) return;
  const fresh = await tx.ledgerInvoiceLine.findMany({ where: { invoiceId }, orderBy: { sortOrder: 'asc' } });
  const used = new Set<string>();
  const data: typeof saved.links = [];
  for (const old of saved.lines) {
    const mine = saved.links.filter((l) => l.invoiceLineId === old.id);
    if (!mine.length) continue;
    const linked = mine.reduce((s, l) => s.add(l.quantity), ZERO);
    const fits = (l: (typeof fresh)[number]) => !used.has(l.id) && l.stockProductId === old.stockProductId && l.stockUnitId === old.stockUnitId && l.quantity.gte(linked);
    const line = fresh.find((l) => l.sortOrder === old.sortOrder && fits(l)) ?? fresh.find(fits);
    if (!line)
      throw new ConflictException({ statusCode: 409, code: 'INVOICE_LINES_LINKED', message: tmsg('{ad} kalemi siparişe bağlı; kalemi kaldırmak ya da miktarını bağlı miktarın altına indirmek için önce sipariş bağını değiştirin.', { ad: old.productName }) });
    used.add(line.id);
    const ratio = old.base > 0 ? dec(line.base).mul(old.quantity).div(dec(old.base).mul(line.quantity)) : dec(1);
    for (const l of mine) data.push({ ...l, invoiceLineId: line.id, priceDiffPermille: l.priceDiffPermille === null ? null : Math.max(-2_000_000_000, Math.min(2_000_000_000, Math.round(Number(ratio.mul(1000 + l.priceDiffPermille).sub(1000))))) });
  }
  await tx.purchaseInvoiceLineLink.deleteMany({ where: { invoiceId } });
  await tx.purchaseInvoiceLineLink.createMany({ data });
}
