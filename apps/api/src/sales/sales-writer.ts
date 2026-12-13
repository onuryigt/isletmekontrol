/**
 * Normalleştirilmiş satışları veritabanına yazar. Aynı kaynağın aynı fiş
 * kimliği bir kez bulunur: dosya içe aktarmada var olan fiş atlanır, kasa
 * bağlantısında güncellenir (fiş sonradan iptal edilebilir ya da düzelebilir).
 */
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { afterWrite } from '../pos-hub/resolve';
import { categoryKeyOf, NormalizedSale, paymentKeyOf, productKeyOf, staffKeyOf, taxKeyOf } from './normalized';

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

async function insertChildren(tx: Tx, accountId: string, pairs: { id: string; sale: NormalizedSale }[]) {
  const items: Prisma.SaleItemCreateManyInput[] = [];
  const payments: Prisma.SalePaymentCreateManyInput[] = [];
  for (const { id, sale } of pairs) {
    for (const it of sale.items) {
      items.push({
        accountId,
        saleId: id,
        name: it.name,
        category: it.category,
        productCode: it.productCode,
        quantity: new Prisma.Decimal(it.quantity),
        unitPrice: it.unitPrice,
        total: it.total,
        productKey: productKeyOf(it.name, it.productCode),
        categoryKey: categoryKeyOf(it.category),
        taxKey: taxKeyOf(it.taxLabel, it.taxRateBp),
        taxLabel: it.taxLabel?.trim().slice(0, 60) || null,
        taxRateBp: it.taxRateBp ?? null,
        staffRef: staffKeyOf(it.staffId, it.staffName),
        staffName: it.staffName?.trim().slice(0, 120) || null,
      });
    }
    for (const p of sale.payments) payments.push({ accountId, saleId: id, method: p.method, label: p.label, labelKey: paymentKeyOf(p.label, p.method), amount: p.amount });
  }
  for (const part of chunks(items)) await tx.saleItem.createMany({ data: part });
  for (const part of chunks(payments)) await tx.salePayment.createMany({ data: part });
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
  };
}

/** Yalnızca yeni fişleri ekler. Var olanlar `duplicates` olarak döner. */
export async function insertNew(tx: Tx, t: WriteTarget, sales: NormalizedSale[], opts: { skipResolve?: boolean } = {}) {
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
 * iptal, iade ya da indirim içerenler ile tamamlanmışken iptale dönenler.
 * Kuralların kendisi `suspicious.ts` içindedir; burada yalnızca adaylar toplanır.
 */
export interface SaleWatch {
  createdIds: string[];
  cancelledIds: string[];
}

const worthWatching = (s: NormalizedSale) => s.status === 'CANCELLED' || s.type === 'RETURN' || s.discountTotal > 0;

/** Yeni fişleri ekler, var olanları gönderilenle değiştirir. */
export async function upsert(tx: Tx, t: WriteTarget, sales: NormalizedSale[]): Promise<{ created: number; updated: number; watch: SaleWatch }> {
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
  const watch: SaleWatch = { createdIds: createdIds.filter((_, i) => worthWatching(fresh[i])), cancelledIds: [] };
  if (changed.length) {
    const ids = changed.map((c) => c.id);
    const before = await tx.sale.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, cancelledAt: true, cancelledAfterClose: true } });
    const prev = new Map(before.map((b) => [b.id, b]));
    await tx.saleItem.deleteMany({ where: { saleId: { in: ids } } });
    await tx.salePayment.deleteMany({ where: { saleId: { in: ids } } });
    for (const { id, sale } of changed) {
      const p = prev.get(id);
      // Tamamlanmış olarak alınmış fiş iptale döndü: "kapandıktan sonra iptal".
      const closedThenCancelled = sale.status === 'CANCELLED' && p?.status === 'COMPLETED';
      const data = {
        ...saleData(t, sale),
        cancelledAfterClose: sale.status === 'CANCELLED' ? closedThenCancelled || !!p?.cancelledAfterClose : false,
      };
      // İptal anı ilk iptal edildiği andır; tekrar gönderimde değişmez.
      if (sale.status === 'CANCELLED' && p?.status === 'CANCELLED') data.cancelledAt = p.cancelledAt;
      await tx.sale.update({ where: { id }, data });
      if (closedThenCancelled) watch.cancelledIds.push(id);
    }
    await insertChildren(tx, t.accountId, changed);
  }
  await afterWrite(tx, { accountId: t.accountId, sourceId: t.sourceId, saleIds: [...createdIds, ...changed.map((c) => c.id)] });
  return { created: fresh.length, updated: changed.length, watch };
}
