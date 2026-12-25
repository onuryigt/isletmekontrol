/**
 * Mal onaylı faturayla stoğa girdiyse teslim onu yeniden yazmaz (`stockSkipped`).
 * O fatura iptal edilince, silinince ya da siparişten ayrılınca stok girişi de
 * gider; oysa teslim alınan mal depodadır. Burada karşılığı kalmayan miktar
 * teslim adına, teslimin deposuna ve fiyatıyla yazılır; geri çevrildiği için
 * düşülmüş mal da geri konur (faturanın girişi zaten gitti).
 *
 * Onayı geçici kalkan (taslağa dönen) faturada teslim alınan mal yazılmaz, yeniden
 * onayda faturanın fiyatıyla döner; yalnız geri çevrilenin düşümü geri alınır
 * (`refusedOnly`), yeniden onay o malı zaten sokmaz.
 */
import type { Tx } from '../db/prisma.service';
import { convertQuantity, Dec, dec, ZERO } from '../stock/stock';
import type { StockEntriesService } from '../stock/stock-entries.service';
import type { LedgerActor } from '../stock/stock-ledger';
import { lockRows } from '../stock/stock-locks';
import { orderLineUnits, skippedBase } from './order-line-links';

const EPS = 1e-6;

/** Teslimde geri çevrilip stoktan düşülen malın hareketleri; `sourceId` teslim satırıdır. */
const REFUSED = 'PURCHASE_REJECT';

const wholeInvoices = async (tx: Tx, orderId: string) =>
  [
    ...(await tx.purchaseInvoiceMatch.findMany({ where: { orderId }, select: { invoiceId: true } })),
    ...(await tx.purchaseInvoiceStockGuard.findMany({ where: { orderId }, select: { invoiceId: true } })),
  ].map((m) => m.invoiceId);

/**
 * Siparişin malından onaylı faturalarla şu an stokta olan miktar (stok
 * birimiyle): satır bağları satıra, bütün eşli ya da korumalı faturalar ürüne
 * göre. `take` istenen miktarın karşılanan kısmını düşüp döner. `except`:
 * girişi birazdan iptal edilecek fatura, sayılmaz.
 */
export async function invoiceStock(tx: Tx, orderId: string, except?: string) {
  const byLine = new Map<string, Dec>(), byProduct = new Map<string, Dec>();
  const add = (m: Map<string, Dec>, k: string, q: Dec) => m.set(k, (m.get(k) ?? ZERO).add(q));
  for (const l of await tx.purchaseInvoiceLineLink.findMany({ where: { orderId, stockedQuantity: { gt: 0 } }, select: { orderLineId: true, stockedQuantity: true } })) add(byLine, l.orderLineId, l.stockedQuantity);
  const whole = (await wholeInvoices(tx, orderId)).filter((id) => id !== except);
  if (whole.length) for (const l of await tx.stockEntryLine.findMany({ where: { entry: { invoiceId: { in: whole }, status: 'ACTIVE' } }, select: { productId: true, baseQuantity: true } })) add(byProduct, l.productId, l.baseQuantity);
  const from = (m: Map<string, Dec>, k: string, want: Dec) => {
    const have = m.get(k) ?? ZERO;
    const got = have.lt(want) ? have : want;
    m.set(k, have.sub(got));
    return got;
  };
  return {
    any: byLine.size > 0 || byProduct.size > 0,
    take(line: { orderLineId: string; productId: string }, base: Dec): Dec {
      const got = from(byLine, line.orderLineId, base);
      return got.add(from(byProduct, line.productId, base.sub(got)));
    },
  };
}

/** Teslimlerin henüz kullanmadığı fatura malı. */
export async function freeInvoiceStock(tx: Tx, orderId: string) {
  const stock = await invoiceStock(tx, orderId);
  if (!stock.any) return stock;
  const lines = await tx.purchaseReceiptLine.findMany({ where: { receipt: { orderId, status: 'ACTIVE' } }, select: { orderLineId: true, productId: true, stockSkipped: true, rejectedStocked: true } });
  const productOf = new Map(lines.map((l) => [l.orderLineId, l.productId]));
  for (const [orderLineId, used] of await skippedBase(tx, lines)) stock.take({ orderLineId, productId: productOf.get(orderLineId)! }, used);
  return stock;
}

/** Teslimin ayı kapanmış olabilir; düşüm, malın faturayla girdiği günden önceye yazılmaz. */
const later = (a: Date, b: Date) => (a > b ? a : b);

/** Faturayla stoğa girmiş ama geri çevrilmiş malı, faturanın girdiği depodan ve maliyetiyle düşer. */
export async function removeRefused(tx: Tx, entries: StockEntriesService, who: LedgerActor, orderId: string, rows: readonly { lineId: string; productId: string; base: Dec; date: Date; note: string }[]) {
  if (!rows.length) return;
  const linked = await tx.purchaseInvoiceLineLink.findMany({ where: { orderId }, select: { invoiceId: true } });
  const stocked = await tx.stockEntryLine.findMany({
    where: { productId: { in: rows.map((r) => r.productId) }, entry: { invoiceId: { in: [...linked.map((l) => l.invoiceId), ...(await wholeInvoices(tx, orderId))] }, status: 'ACTIVE' } },
    select: { productId: true, baseQuantity: true, baseCost: true, entryId: true, entry: { select: { warehouseId: true, entryDate: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  });
  const lots = new Map((await tx.stockLotAllocation.findMany({ where: { sourceType: 'STOCK_ENTRY', sourceId: { in: stocked.map((l) => l.entryId) }, quantity: { gt: 0 } }, select: { sourceId: true, productId: true, lotId: true } })).map((a) => [`${a.sourceId}:${a.productId}`, a.lotId]));
  const left = stocked.map((l) => ({ ...l, left: l.baseQuantity }));
  const inputs = rows.flatMap((r) => {
    let rest = r.base;
    const mine = left.filter((l) => l.productId === r.productId);
    return mine.flatMap((l, i) => {
      const quantity = i === mine.length - 1 || l.left.gte(rest) ? rest : l.left;
      if (quantity.lte(0)) return [];
      rest = rest.sub(quantity);
      l.left = l.left.sub(quantity);
      return [{ warehouseId: l.entry.warehouseId, productId: r.productId, type: 'PURCHASE_REVERSAL' as const, quantity: quantity.neg(), unitCost: l.baseCost ?? undefined, businessDate: later(r.date, l.entry.entryDate), sourceType: REFUSED, sourceId: r.lineId, note: r.note, lotId: lots.get(`${l.entryId}:${r.productId}`) ?? null }];
    });
  });
  await entries.postMovements(tx, who, inputs);
}

/** Hareketin partilere dağılımı; partiye yazılmayan kısım boş partidir. */
async function lotParts(tx: Tx, movements: readonly { id: string; quantity: Dec }[]) {
  const rows = movements.length ? await tx.stockLotAllocation.findMany({ where: { movementId: { in: movements.map((m) => m.id) } }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { movementId: true, lotId: true, quantity: true } }) : [];
  return (m: { id: string; quantity: Dec }) => {
    const parts: { lotId: string | null; quantity: Dec }[] = rows.filter((a) => a.movementId === m.id);
    return [...parts, { lotId: null, quantity: parts.reduce((left, a) => left.sub(a.quantity), m.quantity) }].filter((x) => !x.quantity.isZero());
  };
}

/**
 * `removeRefused` ile düşülen malı düşüldüğü depoya, partiye, güne ve maliyetle
 * geri koyar. Mal birkaç faturadan düşülmüşse önce `leaving` faturasının (girişi
 * giden) payı döner; yoksa kalan malın ortalaması, partisi ya da günü bozulur.
 */
export async function restoreRefused(tx: Tx, entries: StockEntriesService, who: LedgerActor, rows: readonly { lineId: string; base: Dec; date: Date; note: string }[], leaving?: string) {
  if (!rows.length) return;
  const own = leaving ? await tx.stockEntryLine.findMany({ where: { entry: { invoiceId: leaving, status: 'ACTIVE' } }, select: { productId: true, baseCost: true, entryId: true, entry: { select: { warehouseId: true, entryDate: true } } } }) : [];
  const ownLots = new Set((await tx.stockLotAllocation.findMany({ where: { sourceType: 'STOCK_ENTRY', sourceId: { in: own.map((l) => l.entryId) }, quantity: { gt: 0 } }, select: { lotId: true } })).map((a) => a.lotId));
  const inputs = [];
  for (const r of rows) {
    type Group = { warehouseId: string; productId: string; unitCost: Dec | undefined; businessDate: Date; lotId: string | null; left: Dec };
    const out = new Map<string, Group>();
    const moves = await tx.stockMovement.findMany({ where: { sourceType: REFUSED, sourceId: r.lineId }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { id: true, warehouseId: true, productId: true, quantity: true, unitCost: true, costGiven: true, businessDate: true } });
    const partsOf = await lotParts(tx, moves);
    for (const m of moves) {
      const unitCost = m.costGiven ? (m.unitCost ?? undefined) : undefined;
      for (const part of partsOf(m)) {
        const key = [m.warehouseId, m.productId, unitCost?.toString() ?? '', m.businessDate.getTime(), part.lotId].join('|');
        const g = out.get(key) ?? { warehouseId: m.warehouseId, productId: m.productId, unitCost, businessDate: m.businessDate, lotId: part.lotId, left: ZERO };
        out.set(key, { ...g, left: g.left.sub(part.quantity) });
      }
    }
    // Giden faturanın payı: fiyatı, düşüm günü ve partisi en çok uyan.
    const likeness = (g: Group) =>
      Math.max(0, ...own.map((l) => {
        if (l.productId !== g.productId || l.entry.warehouseId !== g.warehouseId) return 0;
        if (l.baseCost && g.unitCost ? l.baseCost.sub(g.unitCost).abs().gte(0.01) : !!l.baseCost || !!g.unitCost) return 0;
        return 1 + (later(r.date, l.entry.entryDate).getTime() === g.businessDate.getTime() ? 2 : 0) + (g.lotId && ownLots.has(g.lotId) ? 1 : 0);
      }));
    let rest = r.base;
    const groups = [...out.values()].filter((g) => g.left.gt(0)).map((g) => ({ g, like: likeness(g) }));
    for (const { g: { left, lotId, ...g } } of groups.sort((a, b) => b.like - a.like)) {
      const quantity = left.lt(rest) ? left : rest;
      if (quantity.lte(0)) continue;
      rest = rest.sub(quantity);
      // Boş liste: bu kısım hiçbir partiden çıkmamıştı, partisiz döner.
      inputs.push({ ...g, type: 'PURCHASE' as const, quantity, sourceType: REFUSED, sourceId: r.lineId, note: r.note, lotShares: lotId ? [{ lotId, quantity }] : [] });
    }
  }
  await entries.postMovements(tx, who, inputs);
}

/** Önceden geri çevrilmiş mal, siparişe sonradan eşlenen faturayla stoktaysa düşülür. */
export async function settleRefused(tx: Tx, entries: StockEntriesService, who: LedgerActor, orderId: string, note: string): Promise<number> {
  const lines = await tx.purchaseReceiptLine.findMany({ where: { rejectedQuantity: { gt: 0 }, receipt: { orderId, status: 'ACTIVE' } }, include: { receipt: { select: { receiptDate: true } } }, orderBy: { id: 'asc' } });
  const free = lines.length ? await freeInvoiceStock(tx, orderId) : null;
  if (!free?.any) return 0;
  const units = await orderLineUnits(tx, lines.map((l) => l.orderLineId));
  const rows = [];
  for (const l of lines) {
    const u = units.get(l.orderLineId);
    const open = l.rejectedQuantity.sub(l.rejectedStocked);
    if (!u || open.lte(0)) continue;
    const base = free.take(l, convertQuantity(open, u.from, u.to));
    if (base.lte(0)) continue;
    rows.push({ lineId: l.id, productId: l.productId, base, date: l.receipt.receiptDate, note });
    await tx.purchaseReceiptLine.update({ where: { id: l.id }, data: { rejectedStocked: { increment: convertQuantity(base, u.to, u.from) } } });
  }
  await removeRefused(tx, entries, who, orderId, rows);
  return rows.length;
}

/** Faturanın bağlı, eşli ya da korumalı olduğu siparişler. */
export async function ordersOfInvoice(tx: Tx, invoiceId: string): Promise<string[]> {
  const where = { where: { invoiceId }, select: { orderId: true } } as const;
  const rows = [...(await tx.purchaseInvoiceLineLink.findMany(where)), ...(await tx.purchaseInvoiceMatch.findMany(where)), ...(await tx.purchaseInvoiceStockGuard.findMany(where))];
  return [...new Set(rows.map((r) => r.orderId))];
}

/**
 * Siparişlerin teslimlerinde atlanmış ama artık hiçbir faturanın karşılamadığı
 * miktarı stoğa yazar; dönen: yazılan satır sayısı. Çağıran bağları ve faturanın
 * stok girişini önceden son hâline getirir; yalnız geri çevrilen geri konurken
 * (`refusedOnly`) giriş sonra iptal edilir ve fatura `except` ile verilir, yoksa
 * iptal eksik kalan miktarı başka partiden düşer. `leaving`: siparişten ayrılan fatura.
 */
export async function enterUnbackedReceipts(tx: Tx, entries: StockEntriesService, who: LedgerActor, orderIds: readonly string[], reason: string, { refusedOnly = false, except, leaving = except }: { refusedOnly?: boolean; except?: string; leaving?: string } = {}): Promise<number> {
  const ids = [...new Set(orderIds)];
  if (!ids.length) return 0;
  await lockRows(tx, 'purchase_orders', ids);
  let written = 0;
  for (const orderId of ids.sort()) {
    const receipts = await tx.purchaseReceipt.findMany({ where: { orderId, status: 'ACTIVE' }, include: { lines: { orderBy: { id: 'asc' } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    const missing = receipts.flatMap((receipt) => {
      // Satır bağlarından önceki kayıtlar: girişi olmayan teslimin tamamı faturayla girmişti.
      const all = !receipt.stockEntryId && receipt.lines.every((l) => l.stockSkipped.isZero());
      return receipt.lines.map((line) => ({ receipt, line, skipped: all ? line.quantity : line.stockSkipped })).filter((x) => x.skipped.gt(0) || x.line.rejectedStocked.gt(0));
    });
    if (!missing.length) continue;

    const units = await orderLineUnits(tx, missing.map((x) => x.line.orderLineId));
    const backed = await invoiceStock(tx, orderId, except);
    // Faturayla karşılanan miktar son teslimlere sayılır; eksik, en eski teslimden yazılır.
    const enter: ((typeof missing)[number] & { quantity: Dec; left: Dec; unitId: string })[] = [];
    const restore: Parameters<typeof restoreRefused>[3][number][] = [];
    const order = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: orderId }, select: { number: true, supplierId: true, lines: { select: { id: true, unitId: true } } } });
    for (const x of [...missing].reverse()) {
      const u = units.get(x.line.orderLineId);
      const unitId = order.lines.find((l) => l.id === x.line.orderLineId)?.unitId;
      if (!u || !unitId) continue;
      const base = convertQuantity(x.skipped, u.from, u.to);
      const refused = convertQuantity(x.line.rejectedStocked, u.from, u.to);
      const covered = backed.take(x.line, base);
      // Geri çevrildiği için düşülen mal, karşılığı fatura girişi gittiyse geri konur.
      const back = refused.sub(backed.take(x.line, refused));
      if (back.gt(0)) {
        restore.push({ lineId: x.line.id, base: back, date: x.receipt.receiptDate, note: `Sipariş S-${String(order.number).padStart(5, '0')} teslimi · ${reason}` });
        await tx.purchaseReceiptLine.update({ where: { id: x.line.id }, data: { rejectedStocked: back.eq(refused) ? 0 : convertQuantity(refused.sub(back), u.to, u.from) } });
      }
      // Stok biriminde 0'a yuvarlanan miktar hiçbir yoldan stoğa yazılamaz.
      if (refusedOnly || base.isZero()) continue;
      const quantity = covered.isZero() ? x.skipped : convertQuantity(base.sub(covered), u.to, u.from);
      if (quantity.gt(EPS)) enter.push({ ...x, quantity, left: covered.isZero() ? ZERO : x.skipped.sub(quantity), unitId });
    }
    await restoreRefused(tx, entries, who, restore, leaving);
    if (!enter.length) continue;

    const supplier = await tx.ledgerParty.findUnique({ where: { id: order.supplierId }, select: { name: true } });
    for (const receipt of receipts) {
      const mine = enter.filter((x) => x.receipt.id === receipt.id);
      if (!mine.length) continue;
      const warehouse = await tx.stockWarehouse.findUniqueOrThrow({ where: { id: receipt.warehouseId }, select: { id: true, businessId: true } });
      const entry = await entries.createIn(tx, who, {
        warehouse,
        branchId: receipt.branchId,
        entryDate: receipt.receiptDate,
        supplierName: supplier?.name ?? null,
        supplierId: order.supplierId,
        note: `Sipariş S-${String(order.number).padStart(5, '0')} teslimi · ${reason}`,
        allowArchived: true,
        lines: mine.map((x) => ({ productId: x.line.productId, quantity: Number(x.quantity), unitId: x.unitId, unitPrice: x.line.exactUnitPrice ?? x.line.unitPrice })),
      });
      await tx.purchaseReceipt.update({ where: { id: receipt.id }, data: receipt.stockEntryId ? { lateEntryIds: { push: entry.id } } : { stockEntryId: entry.id } });
      for (const x of mine) await tx.purchaseReceiptLine.update({ where: { id: x.line.id }, data: { stockSkipped: x.left.lt(0) ? dec(0) : x.left } });
      written += mine.length;
    }
  }
  return written;
}
