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

/** Stoğa giren ya da stoktan düşen malın bir kısmı: nereden, hangi partiden, hangi maliyetle. */
interface Part {
  warehouseId: string;
  productId: string;
  unitCost: Dec | undefined;
  businessDate: Date;
  /** Boş: hiçbir partiye yazılmamış. */
  lotId: string | null;
  quantity: Dec;
}

/** Hareketlerin partilere bölünmüş hâli, en yeniden eskiye. */
async function partsOf(tx: Tx, where: { sourceType: string; sourceId: { in: string[] }; productId?: { in: string[] } }) {
  if (!where.sourceId.in.length) return [];
  const moves = await tx.stockMovement.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { id: true, sourceId: true, warehouseId: true, productId: true, quantity: true, unitCost: true, costGiven: true, businessDate: true } });
  const lots = new Map<string, { lotId: string | null; quantity: Dec }[]>();
  for (const a of await tx.stockLotAllocation.findMany({ where: { movementId: { in: moves.map((m) => m.id) } }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { movementId: true, lotId: true, quantity: true } })) lots.set(a.movementId, [...(lots.get(a.movementId) ?? []), a]);
  return moves.flatMap(({ id, unitCost, costGiven, quantity, ...m }) => {
    const own = lots.get(id) ?? [];
    const rest = own.reduce((left, a) => left.sub(a.quantity), quantity);
    return [...own, ...(rest.isZero() ? [] : [{ lotId: null, quantity: rest }])].map((x) => ({ ...m, unitCost: costGiven === false ? undefined : (unitCost ?? undefined), lotId: x.lotId, quantity: x.quantity }));
  });
}

/** Teslim satırlarının geri çevrildiği için şu an stoktan düşük duran malı; geri konanlar düşülmüş. */
async function refusedNow(tx: Tx, lineIds: string[]) {
  const out = new Map<string, Part & { lineId: string }>();
  for (const { sourceId, quantity, ...m } of await partsOf(tx, { sourceType: REFUSED, sourceId: { in: lineIds } })) {
    const key = [sourceId, m.warehouseId, m.productId, m.unitCost?.toString() ?? '', m.businessDate.getTime(), m.lotId].join('|');
    out.set(key, { ...m, lineId: sourceId!, quantity: (out.get(key)?.quantity ?? ZERO).sub(quantity) });
  }
  return [...out.values()].filter((g) => g.quantity.gt(0));
}

/** Düşülen malın bu girişten çıkmış olma olasılığı: önce fiyatı, sonra düşüm günü, sonra partisi uymalı. 0: bu girişten değil. */
function likeness(refused: Part, entered: Part, receiptDate: Date): number {
  if (refused.productId !== entered.productId || refused.warehouseId !== entered.warehouseId) return 0;
  const [a, b] = [refused.unitCost, entered.unitCost];
  if (a && b ? a.sub(b).abs().gte(0.01) : !!a || !!b) return 0;
  return 1 + (later(receiptDate, entered.businessDate).getTime() === refused.businessDate.getTime() ? 2 : 0) + (refused.lotId && refused.lotId === entered.lotId ? 1 : 0);
}

/** Faturaların stoktaki girişleri. */
async function enteredBy(tx: Tx, invoiceIds: string[], productIds?: string[]) {
  const entries = await tx.stockEntry.findMany({ where: { invoiceId: { in: invoiceIds }, status: 'ACTIVE' }, select: { id: true } });
  return partsOf(tx, { sourceType: 'STOCK_ENTRY', sourceId: { in: entries.map((e) => e.id) }, ...(productIds && { productId: { in: productIds } }) });
}

/**
 * Faturayla stoğa girmiş ama geri çevrilmiş malı, faturanın girdiği depodan,
 * partiden ve maliyetiyle düşer. Önceki retlerin aynı girişlerden düştüğü kısım
 * yeniden kullanılmaz.
 */
export async function removeRefused(tx: Tx, entries: StockEntriesService, who: LedgerActor, orderId: string, rows: readonly { lineId: string; productId: string; base: Dec; date: Date; note: string }[]) {
  if (!rows.length) return;
  const linked = await tx.purchaseInvoiceLineLink.findMany({ where: { orderId }, select: { invoiceId: true } });
  const left = await enteredBy(tx, [...linked.map((l) => l.invoiceId), ...(await wholeInvoices(tx, orderId))], rows.map((r) => r.productId));
  const lines = await tx.purchaseReceiptLine.findMany({ where: { receipt: { orderId } }, select: { id: true, receipt: { select: { receiptDate: true } } } });
  const dateOf = new Map(lines.map((l) => [l.id, l.receipt.receiptDate]));
  for (const g of await refusedNow(tx, lines.map((l) => l.id))) {
    let used = g.quantity;
    for (const { l } of left.map((l) => ({ l, like: likeness(g, l, dateOf.get(g.lineId)!) })).filter((x) => x.like > 0).sort((a, b) => b.like - a.like)) {
      const quantity = l.quantity.lt(used) ? l.quantity : used;
      l.quantity = l.quantity.sub(quantity);
      used = used.sub(quantity);
    }
  }
  const inputs = rows.flatMap((r) => {
    let rest = r.base;
    const mine = left.filter((l) => l.productId === r.productId);
    return mine.flatMap((l, i) => {
      const quantity = i === mine.length - 1 || l.quantity.gte(rest) ? rest : l.quantity;
      if (quantity.lte(0)) return [];
      rest = rest.sub(quantity);
      l.quantity = l.quantity.sub(quantity);
      return [{ warehouseId: l.warehouseId, productId: r.productId, type: 'PURCHASE_REVERSAL' as const, quantity: quantity.neg(), unitCost: l.unitCost, businessDate: later(r.date, l.businessDate), sourceType: REFUSED, sourceId: r.lineId, note: r.note, lotId: l.lotId }];
    });
  });
  await entries.postMovements(tx, who, inputs);
}

/**
 * `removeRefused` ile düşülen malı düşüldüğü depoya, partiye, güne ve maliyetle
 * geri koyar. Mal birkaç faturadan düşülmüşse önce `leaving` faturasının (girişi
 * giden) payı döner; yoksa kalan malın ortalaması, partisi ya da günü bozulur.
 */
export async function restoreRefused(tx: Tx, entries: StockEntriesService, who: LedgerActor, rows: readonly { lineId: string; base: Dec; date: Date; note: string }[], leaving?: string) {
  if (!rows.length) return;
  const own = leaving ? await enteredBy(tx, [leaving]) : [];
  const refused = await refusedNow(tx, rows.map((r) => r.lineId));
  const inputs = rows.flatMap((r) => {
    let rest = r.base;
    const groups = refused.filter((g) => g.lineId === r.lineId).map((g) => ({ g, like: Math.max(0, ...own.map((l) => likeness(g, l, r.date))) }));
    return groups.sort((a, b) => b.like - a.like).flatMap(({ g: { lineId, lotId, quantity: left, ...g } }) => {
      const quantity = left.lt(rest) ? left : rest;
      if (quantity.lte(0)) return [];
      rest = rest.sub(quantity);
      // Boş liste: bu kısım hiçbir partiden çıkmamıştı, partisiz döner.
      return [{ ...g, type: 'PURCHASE' as const, quantity, sourceType: REFUSED, sourceId: lineId, note: r.note, lotShares: lotId ? [{ lotId, quantity }] : [] }];
    });
  });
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
