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
import type { LedgerActor, MovementInput } from '../stock/stock-ledger';
import { lockProducts, lockRows } from '../stock/stock-locks';
import { orderLineUnits, skippedBase } from './order-line-links';

const EPS = 1e-6;

/** Teslimde geri çevrilip stoktan düşülen malın hareketleri; `sourceId` teslim satırıdır. */
export const REFUSED = 'PURCHASE_REJECT';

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
export async function freeInvoiceStock(tx: Tx, orderId: string, except?: string) {
  const stock = await invoiceStock(tx, orderId, except);
  if (!stock.any) return stock;
  const lines = await tx.purchaseReceiptLine.findMany({ where: { receipt: { orderId, status: 'ACTIVE' } }, select: { orderLineId: true, productId: true, stockSkipped: true, rejectedStocked: true } });
  const productOf = new Map(lines.map((l) => [l.orderLineId, l.productId]));
  for (const [orderLineId, used] of await skippedBase(tx, lines)) stock.take({ orderLineId, productId: productOf.get(orderLineId)! }, used);
  return stock;
}

/** Teslimin ayı kapanmış olabilir; düşüm, malın faturayla girdiği günden önceye yazılmaz. */
const later = (a: Date, b: Date) => (a > b ? a : b);

/** Hareketlerin partilere bölünmüş hâli, en yeniden eskiye. `lotId` boş: hiçbir partiye yazılmamış. */
async function partsOf(tx: Tx, where: { sourceType: string; sourceId: { in: string[] }; productId?: { in: string[] } }) {
  if (!where.sourceId.in.length) return [];
  const moves = await tx.stockMovement.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { id: true, sourceId: true, originId: true, warehouseId: true, productId: true, quantity: true, unitCost: true, costGiven: true, businessDate: true } });
  const lots = new Map<string, { lotId: string | null; quantity: Dec }[]>();
  for (const a of await tx.stockLotAllocation.findMany({ where: { movementId: { in: moves.map((m) => m.id) } }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { movementId: true, lotId: true, quantity: true } })) lots.set(a.movementId, [...(lots.get(a.movementId) ?? []), a]);
  return moves.flatMap(({ unitCost, costGiven, quantity, ...m }) => {
    const own = lots.get(m.id) ?? [];
    const rest = own.reduce((left, a) => left.sub(a.quantity), quantity);
    return [...own, ...(rest.isZero() ? [] : [{ lotId: null, quantity: rest }])].map((x) => ({ ...m, unitCost: costGiven === false ? undefined : (unitCost ?? undefined), lotId: x.lotId, quantity: x.quantity }));
  });
}

/** Geri çevrildiği için şu an stoktan düşük duran mal; `originId` malı sokan giriş hareketi, `invoiceId` o girişin faturası. */
interface Refused {
  lineId: string;
  originId: string | null;
  invoiceId: string | null;
  warehouseId: string;
  productId: string;
  unitCost: Dec | undefined;
  businessDate: Date;
  lotId: string | null;
  quantity: Dec;
}

async function refusedNow(tx: Tx, lineIds: string[]): Promise<Refused[]> {
  const out = new Map<string, Refused>();
  for (const { id: _, sourceId, quantity, ...m } of await partsOf(tx, { sourceType: REFUSED, sourceId: { in: lineIds } })) {
    // Girişi yazılmamış eski düşüm: iki deponun ya da iki fiyatın malı tek satırda toplanıp yanlış yere dönmez.
    const key = [sourceId, m.originId ?? `${m.warehouseId}|${m.unitCost}`, m.businessDate.getTime(), m.lotId].join('|');
    out.set(key, { ...m, lineId: sourceId!, invoiceId: null, quantity: (out.get(key)?.quantity ?? ZERO).sub(quantity) });
  }
  const rows = [...out.values()].filter((g) => g.quantity.gt(0));
  const origins = await tx.stockMovement.findMany({ where: { id: { in: rows.flatMap((g) => g.originId ?? []) } }, select: { id: true, sourceId: true } });
  const entries = new Map((await tx.stockEntry.findMany({ where: { id: { in: origins.flatMap((o) => o.sourceId ?? []) } }, select: { id: true, invoiceId: true } })).map((e) => [e.id, e.invoiceId]));
  const invoiceOf = new Map(origins.map((o) => [o.id, entries.get(o.sourceId ?? '') ?? null]));
  return rows.map((g) => ({ ...g, invoiceId: invoiceOf.get(g.originId ?? '') ?? null }));
}

/** Her faturanın bu siparişte karşılayabileceği geri çevrilen miktar: satır bağında bağın payı kadar, bütün eşli faturada girişi kadar. */
async function refusalRoom(tx: Tx, orderId: string, except?: string) {
  const links = new Map<string, Dec>();
  const rows = await tx.purchaseInvoiceLineLink.findMany({ where: { orderId, stockedQuantity: { gt: 0 } }, select: { invoiceId: true, orderLineId: true, stockedQuantity: true } });
  for (const l of rows) if (l.invoiceId !== except) links.set(`${l.invoiceId}|${l.orderLineId}`, (links.get(`${l.invoiceId}|${l.orderLineId}`) ?? ZERO).add(l.stockedQuantity));
  const whole = new Set((await wholeInvoices(tx, orderId)).filter((id) => id !== except));
  return {
    invoiceIds: [...new Set([...whole, ...rows.map((l) => l.invoiceId)])].filter((id) => id !== except),
    /** İstenenin bu faturaya sığan kısmı; sığan düşülür. */
    take(invoiceId: string | null, orderLineId: string, want: Dec): Dec {
      if (invoiceId && whole.has(invoiceId)) return want;
      const have = links.get(`${invoiceId}|${orderLineId}`) ?? ZERO;
      const got = have.lt(want) ? have : want;
      links.set(`${invoiceId}|${orderLineId}`, have.sub(got));
      return got;
    },
  };
}

/**
 * Faturayla stoğa girmiş ama geri çevrilmiş malı, faturanın girdiği depodan,
 * partiden ve maliyetiyle düşer. Aynı girişten önce düşülmüş miktar (faturanın
 * bağlı olduğu öteki siparişlerinki de) yeniden kullanılmaz.
 */
export async function removeRefused(tx: Tx, entries: StockEntriesService, who: LedgerActor, orderId: string, rows: readonly { lineId: string; productId: string; base: Dec; date: Date; note: string }[], except?: string) {
  if (!rows.length) return;
  // Ortak faturanın öteki siparişi de aynı girişten düşebilir; ürün kilidi ikisini sıraya koyar.
  await lockProducts(tx, rows.map((r) => r.productId));
  const room = await refusalRoom(tx, orderId, except);
  const stock = await tx.stockEntry.findMany({ where: { invoiceId: { in: room.invoiceIds }, status: 'ACTIVE' }, select: { id: true, invoiceId: true } });
  const invoiceOf = new Map(stock.map((e) => [e.id, e.invoiceId!]));
  const left = await partsOf(tx, { sourceType: 'STOCK_ENTRY', sourceId: { in: stock.map((e) => e.id) }, productId: { in: rows.map((r) => r.productId) } });
  const shared = [orderId];
  for (const id of room.invoiceIds) shared.push(...(await ordersOfInvoice(tx, id)));
  const lines = new Map((await tx.purchaseReceiptLine.findMany({ where: { receipt: { orderId: { in: shared } } }, select: { id: true, orderLineId: true, receipt: { select: { orderId: true } } } })).map((l) => [l.id, l]));
  for (const g of await refusedNow(tx, [...lines.keys()])) {
    const line = lines.get(g.lineId)!, part = left.find((l) => l.id === g.originId && l.lotId === g.lotId);
    if (part) part.quantity = part.quantity.sub(g.quantity);
    if (line.receipt.orderId === orderId) room.take(g.invoiceId, line.orderLineId, g.quantity);
  }
  const inputs: MovementInput[] = [];
  for (const r of rows) {
    let rest = r.base;
    const take = (l: (typeof left)[number], quantity: Dec) => {
      if (quantity.lte(0)) return;
      rest = rest.sub(quantity);
      l.quantity = l.quantity.sub(quantity);
      inputs.push({ warehouseId: l.warehouseId, productId: r.productId, type: 'PURCHASE_REVERSAL', quantity: quantity.neg(), unitCost: l.unitCost, businessDate: later(r.date, l.businessDate), sourceType: REFUSED, sourceId: r.lineId, originId: l.id, note: r.note, lotId: l.lotId });
    };
    const mine = left.filter((l) => l.productId === r.productId);
    for (const l of mine) {
      const want = l.quantity.lt(rest) ? l.quantity : rest;
      if (want.gt(0)) take(l, room.take(invoiceOf.get(l.sourceId!)!, lines.get(r.lineId)!.orderLineId, want));
    }
    // Yuvarlamadan artan: girişlerin birinden çıkar, toplam stok tutar.
    const last = mine.find((l) => l.quantity.gte(rest)) ?? mine[0];
    if (last) take(last, rest);
  }
  await entries.postMovements(tx, who, inputs);
}

/** `removeRefused` ile düşülen malı çıktığı depoya, partiye, güne ve maliyetle geri koyar. */
async function putBack(tx: Tx, entries: StockEntriesService, who: LedgerActor, rows: readonly { refused: Refused; quantity: Dec; note: string }[]) {
  await entries.postMovements(tx, who, rows.map(({ refused: g, quantity, note }) => ({
    warehouseId: g.warehouseId, productId: g.productId, type: 'PURCHASE' as const, quantity, unitCost: g.unitCost, businessDate: g.businessDate, sourceType: REFUSED, sourceId: g.lineId, originId: g.originId, note,
    // Boş liste: bu kısım hiçbir partiden çıkmamıştı, partisiz döner.
    lotShares: g.lotId ? [{ lotId: g.lotId, quantity }] : [],
  })));
}

/** Teslim geri alınıyor: satırlarının geri çevrildiği için düşülen malı geri konur. */
export async function restoreRefused(tx: Tx, entries: StockEntriesService, who: LedgerActor, lineIds: string[], note: string) {
  await putBack(tx, entries, who, (await refusedNow(tx, lineIds)).map((refused) => ({ refused, quantity: refused.quantity, note })));
}

/** Önceden geri çevrilmiş mal, siparişe sonradan eşlenen faturayla stoktaysa düşülür. */
export async function settleRefused(tx: Tx, entries: StockEntriesService, who: LedgerActor, orderId: string, note: string, except?: string): Promise<number> {
  const lines = await tx.purchaseReceiptLine.findMany({ where: { rejectedQuantity: { gt: 0 }, receipt: { orderId, status: 'ACTIVE' } }, include: { receipt: { select: { receiptDate: true } } }, orderBy: { id: 'asc' } });
  const free = lines.length ? await freeInvoiceStock(tx, orderId, except) : null;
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
  await removeRefused(tx, entries, who, orderId, rows, except);
  return rows.length;
}

/** Faturanın bağlı, eşli ya da korumalı olduğu siparişler. */
export async function ordersOfInvoice(tx: Tx, invoiceId: string): Promise<string[]> {
  const where = { where: { invoiceId }, select: { orderId: true } } as const;
  const rows = [...(await tx.purchaseInvoiceLineLink.findMany(where)), ...(await tx.purchaseInvoiceMatch.findMany(where)), ...(await tx.purchaseInvoiceStockGuard.findMany(where))];
  return [...new Set(rows.map((r) => r.orderId))];
}

/**
 * Yazılacak bütün ürünleri baştan, tek sırayla kilitler: siparişler ayrı ayrı,
 * geri çevrilen ile teslim alınan ayrı ayrı, `except` faturasının girişi de
 * ardından yazılır; aynı ürünlere ters sırayla yazan başka işlem kilitlenmesin. Çağıran daha
 * önce stok yazacaksa bunu kendisi, o yazımın ürünleriyle (`also`) birlikte çağırır.
 */
export async function lockSettled(tx: Tx, orderIds: readonly string[], except?: string, also: readonly (string | null)[] = []) {
  const lines = await tx.purchaseReceiptLine.findMany({ where: { receipt: { orderId: { in: [...orderIds] }, status: 'ACTIVE' } }, select: { productId: true } });
  const entry = except ? await tx.stockEntryLine.findMany({ where: { entry: { invoiceId: except, status: 'ACTIVE' } }, select: { entryId: true, productId: true } }) : [];
  await lockRows(tx, 'stock_entries', new Set(entry.map((l) => l.entryId)));
  await lockProducts(tx, new Set([...[...lines, ...entry].map((l) => l.productId), ...also.filter((id): id is string => !!id)]));
}

/**
 * Siparişlerin teslimlerinde atlanmış ama artık hiçbir faturanın karşılamadığı
 * miktarı stoğa yazar; dönen: yazılan satır sayısı. Çağıran bağları ve faturanın
 * stok girişini önceden son hâline getirir; yalnız geri çevrilen geri konurken
 * (`refusedOnly`) giriş sonra iptal edilir ve fatura `except` ile verilir, yoksa
 * iptal eksik kalan miktarı başka partiden düşer.
 *
 * Geri çevrilen mal, düşüldüğü fatura ayrıldıysa geri konur; siparişin başka
 * faturasında yer varsa oradan yeniden düşülür.
 */
export async function enterUnbackedReceipts(tx: Tx, entries: StockEntriesService, who: LedgerActor, orderIds: readonly string[], reason: string, { refusedOnly = false, except }: { refusedOnly?: boolean; except?: string } = {}): Promise<number> {
  const ids = [...new Set(orderIds)];
  if (!ids.length) return 0;
  await lockRows(tx, 'purchase_orders', ids);
  await lockSettled(tx, ids, except);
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
    const order = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: orderId }, select: { number: true, supplierId: true, lines: { select: { id: true, unitId: true } } } });
    const note = `Sipariş S-${String(order.number).padStart(5, '0')} teslimi · ${reason}`;
    const newest = [...missing].reverse().flatMap((x) => {
      const u = units.get(x.line.orderLineId);
      const unitId = order.lines.find((l) => l.id === x.line.orderLineId)?.unitId;
      return u && unitId ? [{ ...x, u, unitId, base: convertQuantity(x.skipped, u.from, u.to) }] : [];
    });
    // Teslim alınan mal önce sayılır: karşılığı kalmayan önce geri çevrilenden geri konur.
    for (const x of newest) {
      const covered = backed.take(x.line, x.base);
      // Stok biriminde 0'a yuvarlanan miktar hiçbir yoldan stoğa yazılamaz.
      if (refusedOnly || x.base.isZero()) continue;
      const quantity = covered.isZero() ? x.skipped : convertQuantity(x.base.sub(covered), x.u.to, x.u.from);
      if (quantity.gt(EPS)) enter.push({ ...x, quantity, left: covered.isZero() ? ZERO : x.skipped.sub(quantity) });
    }
    const down = await refusedNow(tx, newest.filter((x) => x.line.rejectedStocked.gt(0)).map((x) => x.line.id));
    const room = down.length ? await refusalRoom(tx, orderId, except) : null;
    const back: Parameters<typeof putBack>[3][number][] = [];
    for (const x of newest) {
      const mine = down.filter((g) => g.lineId === x.line.id).map((g) => ({ g, stays: room!.take(g.invoiceId, x.line.orderLineId, g.quantity) }));
      let kept = backed.take(x.line, mine.reduce((sum, m) => sum.add(m.stays), ZERO));
      let returned = ZERO;
      for (const { g, stays } of mine) {
        const stay = stays.lt(kept) ? stays : kept;
        kept = kept.sub(stay);
        if (g.quantity.gt(stay)) back.push({ refused: g, quantity: g.quantity.sub(stay), note });
        returned = returned.add(g.quantity).sub(stay);
      }
      if (returned.isZero()) continue;
      const left = convertQuantity(x.line.rejectedStocked, x.u.from, x.u.to).sub(returned);
      await tx.purchaseReceiptLine.update({ where: { id: x.line.id }, data: { rejectedStocked: left.lte(0) ? 0 : convertQuantity(left, x.u.to, x.u.from) } });
    }
    await putBack(tx, entries, who, back);
    const supplier = enter.length ? await tx.ledgerParty.findUnique({ where: { id: order.supplierId }, select: { name: true } }) : null;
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
        note,
        allowArchived: true,
        lines: mine.map((x) => ({ productId: x.line.productId, quantity: Number(x.quantity), unitId: x.unitId, unitPrice: x.line.exactUnitPrice ?? x.line.unitPrice })),
      });
      await tx.purchaseReceipt.update({ where: { id: receipt.id }, data: receipt.stockEntryId ? { lateEntryIds: { push: entry.id } } : { stockEntryId: entry.id } });
      for (const x of mine) await tx.purchaseReceiptLine.update({ where: { id: x.line.id }, data: { stockSkipped: x.left.lt(0) ? dec(0) : x.left } });
      written += mine.length;
    }
    if (back.length) await settleRefused(tx, entries, who, orderId, note, except);
  }
  return written;
}
