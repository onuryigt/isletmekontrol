/**
 * Normalleştirilmiş satışları veritabanına yazar. Aynı kaynağın aynı fiş
 * kimliği bir kez bulunur: dosya içe aktarmada var olan fiş atlanır, kasa
 * bağlantısında güncellenir (fiş sonradan iptal edilebilir ya da düzelebilir).
 */
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';

import { enqueueSaleEvents, type SaleChange, saleEventOf, salesBefore } from '../api-access/webhook-events';
import { idList } from '../db/id-list';
import type { Tx } from '../db/prisma.service';
import { afterWrite, lockMappings } from '../pos-hub/resolve';
import { categoryKeyOf, labelKeyOf, NormalizedPriceChange, NormalizedSale, paymentKeyOf, productKeyOf, staffKeyOf, tableKeyOf, taxKeyOf } from './normalized';
import { customerRefOf } from './customer-ref';

const CHUNK = 1000;

export interface WriteTarget {
  accountId: string;
  businessId: string;
  sourceId: string;
  importId?: string | null;
  currency: string;
}

function chunks<T>(arr: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** Bu kaynakta zaten kayıtlı fiş kimlikleri → satış kimliği. */
export async function existingIds(tx: Tx, sourceId: string, externalIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const part of chunks([...new Set(externalIds)])) {
    const rows = await tx.sale.findMany({ where: { sourceId, externalId: { in: part } }, select: { id: true, externalId: true } });
    for (const r of rows) out.set(r.externalId, r.id);
  }
  return out;
}

const text = (v: string | null | undefined, n: number) => v?.trim().slice(0, n) || null;

/** İkram satırının liste değeri: verilen indirimsiz tutar, yoksa satır tutarı, o da yoksa adet × fiyat. */
function treatValue(it: { grossTotal?: number | null; total: number; unitPrice: number; quantity: number }): number {
  return it.grossTotal ?? (it.total > 0 ? it.total : Math.round(it.unitPrice * it.quantity));
}

/** Fişteki ikramların liste değeri: kasa verdiyse o, yoksa ikram satırlarının toplamı. */
export function treatTotalOf(s: NormalizedSale): number {
  if (s.treatTotal !== null && s.treatTotal !== undefined) return s.treatTotal;
  return s.items.reduce((a, it) => a + (it.treat ? treatValue(it) : (it.treatPart ?? 0)), 0);
}

async function insertChildren(tx: Tx, accountId: string, pairs: { id: string; sale: NormalizedSale }[]) {
  const items: Prisma.SaleItemCreateManyInput[] = [];
  const payments: Prisma.SalePaymentCreateManyInput[] = [];
  const removed: Prisma.SaleRemovedItemCreateManyInput[] = [];
  const voids: Prisma.SaleVoidPaymentCreateManyInput[] = [];
  for (const { id, sale } of pairs) {
    for (const [lineNo, it] of sale.items.entries()) {
      items.push({
        lineNo,
        accountId,
        saleId: id,
        name: it.name,
        category: it.category,
        productCode: it.productCode,
        quantity: new Prisma.Decimal(it.quantity),
        portionMilli: it.portionMilli ?? null,
        unitPrice: it.unitPrice,
        // İkram müşteriden alınmaz: satır tutarı 0, liste değeri grossTotal'da.
        total: it.treat ? 0 : it.total,
        treat: !!it.treat,
        inBundle: !!it.inBundle,
        nonRevenue: !!it.nonRevenue,
        grossTotal: it.treat ? treatValue(it) : (it.grossTotal ?? null),
        discountTotal: it.discountTotal ?? 0,
        treatPart: it.treat ? 0 : (it.treatPart ?? 0),
        discountName: text(it.discountName, 120),
        discountReason: text(it.discountReason, 200),
        note: text(it.note, 300),
        productKey: it.productKey || productKeyOf(it.name, it.productCode),
        categoryKey: categoryKeyOf(it.category),
        taxKey: taxKeyOf(it.taxLabel, it.taxRateBp),
        taxLabel: it.taxLabel?.trim().slice(0, 60) || null,
        taxRateBp: it.taxRateBp ?? null,
        staffRef: staffKeyOf(it.staffId, it.staffName),
        staffName: it.staffName?.trim().slice(0, 120) || null,
      });
    }
    for (const p of sale.payments) {
      const bank = {
        bankName: text(p.bankName, 80),
        authCode: text(p.authCode, 40),
        referenceNo: text(p.referenceNo, 60),
        terminalId: text(p.terminalId, 40),
        batchNo: text(p.batchNo, 40),
        cardLast4: p.cardLast4 && /^\d{4}$/.test(p.cardLast4.trim()) ? p.cardLast4.trim() : null,
        origin: text(p.origin, 60),
        paidAt: p.paidAt ?? null,
        staffName: text(p.staffName, 120),
      };
      const state = p.removed ? 'REMOVED' : p.state && p.state !== 'SUCCESS' ? p.state : null;
      // Silinmiş, başarısız ve bekleyen ödemeler toplamlara girmez; ayrı saklanır.
      if (state) voids.push({ accountId, saleId: id, method: p.method, label: p.label, amount: p.amount, state, ...bank, removedByName: text(p.removedByName, 120) });
      else payments.push({ accountId, saleId: id, method: p.method, label: p.label, labelKey: paymentKeyOf(p.label, p.method), amount: p.amount, ...bank, staffRef: staffKeyOf(p.staffId, p.staffName) });
    }
    for (const r of sale.removedItems ?? []) {
      removed.push({
        accountId,
        saleId: id,
        name: r.name,
        category: r.category,
        productCode: r.productCode,
        productKey: r.productKey || productKeyOf(r.name, r.productCode),
        categoryKey: categoryKeyOf(r.category),
        quantity: new Prisma.Decimal(r.quantity),
        portionMilli: r.portionMilli ?? null,
        ...(r.parts ? { parts: r.parts as unknown as Prisma.InputJsonValue } : {}),
        unitPrice: r.unitPrice,
        total: r.total,
        waste: r.waste,
        sentToKitchen: r.sentToKitchen ?? null,
        reason: text(r.reason, 200),
        note: text(r.note, 300),
        removedAt: r.removedAt ?? null,
        removedByRef: staffKeyOf(r.removedById, r.removedByName),
        removedByName: text(r.removedByName, 120),
        staffRef: staffKeyOf(r.staffId, r.staffName),
        staffName: text(r.staffName, 120),
      });
    }
  }
  for (const part of chunks(items)) await tx.saleItem.createMany({ data: part });
  for (const part of chunks(payments)) await tx.salePayment.createMany({ data: part });
  for (const part of chunks(removed)) await tx.saleRemovedItem.createMany({ data: part });
  for (const part of chunks(voids)) await tx.saleVoidPayment.createMany({ data: part });
}

function saleData(t: WriteTarget, s: NormalizedSale) {
  return {
    businessId: t.businessId,
    branchId: s.branchId,
    receiptNo: s.receiptNo,
    soldAt: s.soldAt,
    type: s.type,
    status: s.status,
    total: s.total,
    discountTotal: s.discountTotal,
    taxTotal: s.taxTotal,
    currency: t.currency,
    cancelledAt: s.status === 'CANCELLED' ? new Date() : null,
    staffRef: staffKeyOf(s.staffId, s.staffName),
    staffName: s.staffName?.trim().slice(0, 120) || null,
    // 38. aşama: isteğe bağlı ek alanlar. Verilmeyen alan boş kalır; güncellemede de öyle yazılır.
    givenBusinessDate: s.businessDate ? new Date(`${s.businessDate}T00:00:00.000Z`) : null,
    tableName: text(s.tableName, 80),
    tableSection: text(s.tableSection, 80),
    tableKey: s.tableKey ?? tableKeyOf(s.tableSection, s.tableName),
    guestCount: s.guestCount ?? null,
    customerRef: s.customerRef ?? customerRefOf(s.customer),
    channel: text(s.channel, 80),
    channelKey: labelKeyOf(s.channel),
    orderType: s.orderType ?? null,
    tipTotal: s.tipTotal ?? 0,
    serviceCharge: s.serviceCharge ?? 0,
    treatTotal: treatTotalOf(s),
    // D1b: ciro dışı satırların toplamı (ikram satırı zaten 0 yazılır).
    nonRevenueTotal: s.items.reduce((a, it) => a + (it.nonRevenue && !it.treat ? it.total : 0), 0),
    discountName: text(s.discountName, 120),
    discountReason: text(s.discountReason, 200),
    cancelNote: text(s.cancelNote, 300),
    cancelledByRef: staffKeyOf(s.cancelledById, s.cancelledByName),
    cancelledByName: text(s.cancelledByName, 120),
    deviceName: text(s.deviceName, 80),
    deviceKey: labelKeyOf(s.deviceName),
    openedAt: s.openedAt ?? null,
    closedAt: s.closedAt ?? null,
  };
}

/** Yalnızca yeni fişleri ekler. Var olanlar `duplicates` olarak döner. */
export async function insertNew(tx: Tx, t: WriteTarget, sales: NormalizedSale[], opts: { skipResolve?: boolean } = {}) {
  await lockMappings(tx, t.sourceId);
  const existing = await existingIds(tx, t.sourceId, sales.map((s) => s.externalId));
  const fresh = sales.filter((s) => !existing.has(s.externalId));
  const pairs = fresh.map((sale) => ({ id: randomUUID(), sale }));
  for (const part of chunks(pairs)) {
    await tx.sale.createMany({
      data: part.map(({ id, sale }) => ({ id, accountId: t.accountId, sourceId: t.sourceId, importId: t.importId ?? null, externalId: sale.externalId, ...saleData(t, sale) })),
    });
  }
  await insertChildren(tx, t.accountId, pairs);
  if (!opts.skipResolve) await afterWrite(tx, { accountId: t.accountId, sourceId: t.sourceId, saleIds: pairs.map((p) => p.id) });
  return { created: fresh.length, ids: pairs.map((p) => p.id), duplicates: sales.filter((s) => existing.has(s.externalId)) };
}

/**
 * Şüpheli işlem bildirimi için bakılacak fişler (37. aşama): yeni gelen ve
 * iptal, iade, indirim ya da ikram içerenler, açıkken kapananlar ile
 * tamamlanmışken iptale dönenler.
 * Kuralların kendisi `suspicious.ts` içindedir; burada yalnızca adaylar toplanır.
 */
export interface SaleWatch {
  createdIds: string[];
  cancelledIds: string[];
  /**
   * Var olan fişten yeni haber değeri taşıyanlar: açık adisyonken kapanan ya da
   * iptal edilen (satış ekranı fişi önce açık yazar) ve ikramı sonradan artan.
   */
  closedIds?: string[];
}

const worthWatching = (s: NormalizedSale) =>
  s.status === 'CANCELLED' || s.type === 'RETURN' || s.discountTotal > 0 || treatTotalOf(s) > 0 || s.payments.some((p) => p.method === 'UNPAID');

/** Fiyat değişikliklerini yazar (38. aşama). Aynı kaynağın aynı kaydı ikinci kez gelirse atlanır. */
export async function insertPriceChanges(tx: Tx, t: { accountId: string; businessId: string; branchId: string; sourceId: string }, changes: NormalizedPriceChange[]): Promise<number> {
  if (!changes.length) return 0;
  const rows = changes.map((c) => ({
    external: c.externalId.slice(0, 160),
    name: c.productName.slice(0, 200),
    code: text(c.productCode, 100),
    key: productKeyOf(c.productName, c.productCode),
    category: text(c.category, 100),
    old: c.oldPrice,
    price: c.newPrice,
    reason: text(c.reason, 200),
    ref: staffKeyOf(c.changedById, c.changedByName),
    by: text(c.changedByName, 120),
    at: c.changedAt,
  }));
  // Tek parametreyle yazılır: binlerce kayıtta createMany saniyeler sürer ve kasa menüsü bunu bekleyebilir.
  // Kısaltmada ikiye bölünen simge JSON'da geçersizdir; UTF-8'e çevrilince yerine "�" gelir.
  const json = JSON.stringify(rows, (_, v) => (typeof v === 'string' ? Buffer.from(v).toString() : v));
  return tx.$executeRaw`
    INSERT INTO sale_price_changes (id, account_id, business_id, branch_id, source_id, external_id, product_name, product_code, product_key, category, old_price, new_price, reason, changed_by_ref, changed_by_name, changed_at, created_at)
    SELECT gen_random_uuid(), ${t.accountId}::uuid, ${t.businessId}::uuid, ${t.branchId}::uuid, ${t.sourceId}::uuid,
      v.external, v.name, v.code, v.key, v.category, v.old, v.price, v.reason, v.ref, v.by, v.at, ${new Date()}::timestamp
    FROM jsonb_to_recordset(${json}::jsonb) AS v(external text, name text, code text, key text, category text, old int, price int, reason text, ref text, by text, at timestamp)
    ON CONFLICT (source_id, external_id) DO NOTHING`;
}

/** Fişleri kimlik sırasıyla işlem sonuna kadar kilitler; kilitlenen fiş sayısını döner. */
export const lockSales = (tx: Tx, ids: string[]) => tx.$executeRaw`SELECT s.id FROM ${idList(ids)} JOIN sales s ON s.id = w.id ORDER BY s.id FOR NO KEY UPDATE OF s`;

/** Yeni fişleri ekler, var olanları gönderilenle değiştirir. */
export async function upsert(tx: Tx, t: WriteTarget, sales: NormalizedSale[]): Promise<{ created: number; updated: number; watch: SaleWatch }> {
  // Var olan fişler kilitten sonra okunur: aynı fişi aynı anda gönderen ikinci istek onu günceller, birbirini kilitlemez.
  await lockMappings(tx, t.sourceId);
  const existing = await existingIds(tx, t.sourceId, sales.map((s) => s.externalId));
  // Aynı istekte aynı fiş iki kez geldiyse sonuncusu geçerlidir.
  const last = new Map<string, NormalizedSale>();
  for (const s of sales) last.set(s.externalId, s);
  const fresh: NormalizedSale[] = [];
  const changed: { id: string; sale: NormalizedSale }[] = [];
  for (const s of last.values()) {
    const id = existing.get(s.externalId);
    if (id) changed.push({ id, sale: s });
    else fresh.push(s);
  }
  // insertNew kimlikleri `fresh` ile aynı sırada döner.
  const createdIds = fresh.length ? (await insertNew(tx, t, fresh, { skipResolve: true })).ids : [];
  const closedIds: string[] = [];
  // Dış sisteme gidecek olaylar; kayıtla aynı işlemde sıraya girer, ağa burada çıkılmaz.
  const events: SaleChange[] = [];
  let seen: Map<string, string> | undefined;
  const announce = (saleId: string, before: SaleChange['before'], s: NormalizedSale) => {
    const event = saleEventOf(before, s);
    if (event) events.push({ saleId, event, before });
  };
  createdIds.forEach((id, i) => announce(id, null, fresh[i]));
  const watch: SaleWatch = { closedIds, createdIds: createdIds.filter((_, i) => worthWatching(fresh[i])), cancelledIds: [] };
  if (changed.length) {
    const ids = changed.map((c) => c.id);
    // Aynı fiş iki istekte aynı anda gelirse ikincisi ilkinin yazdığını görsün: yoksa kalemler iki kez yazılır, iptal iki kez haber verilir.
    // Kimlik değişmediği için fişe bağlanan kayıtları (inceleme, sadakat) bekletmeyen kilit yeter.
    await lockSales(tx, ids);
    const before = await tx.sale.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, cancelledAt: true, cancelledAfterClose: true, treatTotal: true } });
    const prev = new Map(before.map((b) => [b.id, b]));
    seen = await salesBefore(tx, t.accountId, changed.flatMap((c) => (c.sale.status === 'COMPLETED' && prev.get(c.id)?.status === 'COMPLETED' ? [c.id] : [])));
    await tx.saleItem.deleteMany({ where: { saleId: { in: ids } } });
    await tx.salePayment.deleteMany({ where: { saleId: { in: ids } } });
    await tx.saleRemovedItem.deleteMany({ where: { saleId: { in: ids } } });
    await tx.saleVoidPayment.deleteMany({ where: { saleId: { in: ids } } });
    for (const { id, sale } of changed) {
      const p = prev.get(id);
      announce(id, p?.status ?? null, sale);
      // Tamamlanmış olarak alınmış fiş iptale döndü: "kapandıktan sonra iptal".
      const closedThenCancelled = sale.status === 'CANCELLED' && p?.status === 'COMPLETED';
      // Para birimi ilk kayıtta yazılır: ayar sonradan değişse de tutarlar o birimdedir, yeniden gönderim değiştirmez.
      const { currency: _currency, ...fields } = saleData(t, sale);
      const data = {
        ...fields,
        cancelledAfterClose: sale.status === 'CANCELLED' ? closedThenCancelled || !!p?.cancelledAfterClose : false,
      };
      // İptal anı ilk iptal edildiği andır; tekrar gönderimde değişmez.
      if (sale.status === 'CANCELLED' && p?.status === 'CANCELLED') data.cancelledAt = p.cancelledAt;
      await tx.sale.update({ where: { id }, data });
      if (closedThenCancelled) watch.cancelledIds.push(id);
      const closedNow = p?.status === 'OPEN' && sale.status !== 'OPEN' && worthWatching(sale);
      if (closedNow || (p?.status === 'COMPLETED' && sale.status === 'COMPLETED' && treatTotalOf(sale) > p.treatTotal)) closedIds.push(id);
    }
    await insertChildren(tx, t.accountId, changed);
  }
  await afterWrite(tx, { accountId: t.accountId, sourceId: t.sourceId, saleIds: [...createdIds, ...changed.map((c) => c.id)] });
  await enqueueSaleEvents(tx, t.accountId, events, seen);
  return { created: fresh.length, updated: changed.length, watch };
}
