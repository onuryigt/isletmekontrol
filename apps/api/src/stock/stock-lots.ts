/**
 * Parti (lot) ve son kullanma takibi: hareket defterinin parti katmanı.
 *
 * Yalnız "parti takibi" açık ürünlerde çalışır ve yalnız `StockLedger.post`
 * içinden çağrılır; böylece parti bakiyeleri depo bakiyesiyle aynı işlemde ve
 * aynı ürün kilidi altında değişir. Her değişim bir `stock_lot_allocations`
 * satırıdır (yalnız eklenir); partinin kalan miktarı bu satırların toplamıdır.
 *
 * Kurallar (sırayla):
 *  - Giriş, partisi verilmişse o partiye yazılır (yoksa açılır).
 *  - Aynı belgenin (kaynak türü + kimliği) daha önce bu depoda partilerden
 *    düştüğü ya da partilere eklediği miktar varsa, ters yöndeki hareket önce
 *    onları geri alır. Böylece zayi, satış, transfer ve sayım iptalleri miktarı
 *    çıktığı partiye geri koyar; giriş iptali girdiği partiden düşer.
 *  - Transfer girişi, kaynak depoda bu transferle düşülen partileri hedef depoda
 *    aynı parti numarası ve son kullanma tarihiyle açar (oransal; birim farkı
 *    olan işletmeler arası transfer de doğru dağılır).
 *  - Transfer satırında parti elle seçildiyse yalnız o parti taşınır (`lotShares`).
 *  - Kalan çıkış "ilk biten ilk çıkar" kuralıyla en yakın son kullanma tarihli
 *    partiden düşer. Geri çağrılmış ve karantinadaki partiler atlanır; yalnız
 *    açıkça o partiyi seçen kayıt (ör. geri çağrılan partinin zayi yazılması)
 *    onlardan düşer.
 *  - Partisi seçilmiş giriş (ör. geri çağırma sayımında bulunan fazla) o
 *    partiye eklenir.
 *  - Partilere sığmayan miktar partisiz kalır (takip açılmadan önceki stok gibi);
 *    parti ekranı bunu "partisiz miktar" olarak ayrıca gösterir.
 */
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { Dec, dec, ZERO } from './stock';
import { tmsg } from '../i18n/msg';

/** Girişte verilen parti bilgisi. */
export interface LotInput {
  lotNo: string;
  expiryDate?: Date | null;
  /** Günü raf ömründen hesaplandı: partinin yazılı günü varsa o geçerlidir. */
  expiryComputed?: boolean;
  /** Numara kendiliğinden verildi: günü başka olan mal ayrı partiye girer. */
  autoNo?: boolean;
}

/** Transferde satırın payına düşen kaynak partiler. */
export interface LotShare {
  lotId: string;
  quantity: Dec;
}

export interface LotMovement {
  accountId: string;
  movementId: string;
  type: string;
  warehouse: { id: string; businessId: string; branchId: string };
  productId: string;
  /** İşaretli miktar (stok birimi). */
  delta: Dec;
  sourceType: string;
  sourceId?: string | null;
  lot?: LotInput | null;
  /** Çıkışta önce bu partiden düş (geri çağrılmış olsa bile). */
  lotId?: string | null;
  /** Transfer girişinde kaynak depodaki ürün (işletmeler arası transferde farklı kart olabilir). */
  lotSourceProductId?: string | null;
  /** Transferde yalnız bu kaynak partiler: girişte hedefte bunlar açılır, geri alınan miktar bunlara döner. */
  lotShares?: LotShare[] | null;
}

export const LOT_NO_MAX = 60;

/** Parti numarasını sadeleştirir: kenar boşlukları ve art arda boşluklar atılır, büyük harfe çevrilir. */
export function normalizeLotNo(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLocaleUpperCase('tr-TR');
}

/** Otomatik parti numarası (giriş belgesinden partisiz gelen satırlar için): G + giriş günü + sıra. */
export function autoLotNo(day: Date, seq: number): string {
  return `G${day.toISOString().slice(0, 10).replace(/-/g, '')}-${seq}`;
}

/** Kendiliğinden verilen numara iki depoda ayrı malları gösterebilir. */
const AUTO_LOT_NO = /^G\d{8}-\d+(-\d+)?$/;

/** Mal gününden raf ömrü kadar sonrası. Raf ömrü yoksa boş. */
export function shelfLifeExpiry(day: Date, shelfLifeDays: number | null | undefined): Date | null {
  return shelfLifeDays ? new Date(day.getTime() + shelfLifeDays * 86_400_000) : null;
}

/** İki gün (UTC gece yarısı) arasındaki gün sayısı. */
export function daysUntil(expiry: Date, day: Date): number {
  return Math.round((Date.UTC(expiry.getUTCFullYear(), expiry.getUTCMonth(), expiry.getUTCDate()) - Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate())) / 86_400_000);
}

/** Oransal dağıtım: toplamı tam `total` olan paylar (son pay yuvarlama farkını alır). */
export function splitProportionally(total: Dec, weights: Dec[]): Dec[] {
  const sum = weights.reduce((s, w) => s.add(w), ZERO);
  if (sum.isZero() || !weights.length) return weights.map(() => ZERO);
  const out: Dec[] = [];
  let used = ZERO;
  weights.forEach((w, i) => {
    if (i === weights.length - 1) out.push(total.sub(used));
    else {
      const part = total.mul(w).div(sum).toDecimalPlaces(4, Prisma.Decimal.ROUND_DOWN);
      out.push(part);
      used = used.add(part);
    }
  });
  return out;
}

type LotRow = { id: string; remaining: Dec; expiryDate: Date | null; recallId: string | null; createdAt: Date; lotNo: string };

export async function applyLotMovement(tx: Tx, m: LotMovement): Promise<void> {
  if (m.delta.isZero()) return;
  let rest = m.delta.abs();
  const allocate = async (lotId: string, qty: Dec, fresh = false) => {
    if (qty.lte(0)) return;
    const signed = m.delta.isNegative() ? qty.neg() : qty;
    await tx.stockLotAllocation.create({
      data: { accountId: m.accountId, lotId, movementId: m.movementId, productId: m.productId, warehouseId: m.warehouse.id, sourceType: m.sourceType, sourceId: m.sourceId ?? null, quantity: signed },
    });
    await tx.stockLot.update({
      where: { id: lotId },
      data: fresh ? { remaining: { increment: signed }, receivedQuantity: { increment: signed } } : { remaining: { increment: signed } },
    });
    rest = rest.sub(qty);
  };

  // 1. Girişte açıkça verilen parti.
  if (m.delta.isPositive() && m.lot) {
    const lot = await openLot(tx, m, m.lot, null);
    await allocate(lot.id, rest, true);
    return;
  }

  // 2. Aynı belgenin bu depodaki ters yönlü payları geri alınır.
  if (m.sourceId) {
    const prior = await tx.stockLotAllocation.groupBy({
      by: ['lotId'],
      where: { sourceType: m.sourceType, sourceId: m.sourceId, productId: m.productId, warehouseId: m.warehouse.id },
      _sum: { quantity: true },
    });
    const opposite = prior
      .map((p) => ({ lotId: p.lotId, net: p._sum.quantity ?? ZERO }))
      .filter((p) => (m.delta.isPositive() ? p.net.isNegative() : p.net.isPositive()))
      .filter((p) => !m.lotShares || m.lotShares.some((s) => s.lotId === p.lotId));
    if (opposite.length) {
      const lots = await tx.stockLot.findMany({ where: { id: { in: opposite.map((o) => o.lotId) } }, select: { id: true, remaining: true, createdAt: true } });
      const lotOf = new Map(lots.map((l) => [l.id, l]));
      // En son açılan partiden başlayarak geri al.
      opposite.sort((a, b) => (lotOf.get(b.lotId)?.createdAt.getTime() ?? 0) - (lotOf.get(a.lotId)?.createdAt.getTime() ?? 0));
      for (const o of opposite) {
        if (rest.lte(0)) break;
        let cap = o.net.abs();
        if (m.delta.isNegative()) cap = Prisma.Decimal.min(cap, lotOf.get(o.lotId)?.remaining ?? ZERO);
        await allocate(o.lotId, Prisma.Decimal.min(rest, cap));
      }
    }
  }
  if (rest.lte(0)) return;

  if (m.delta.isPositive()) {
    // 3a. Partisi seçilmiş giriş (sayım farkı gibi) o partiye eklenir.
    if (m.lotId) {
      const chosen = await tx.stockLot.findFirst({ where: { id: m.lotId, productId: m.productId, warehouseId: m.warehouse.id }, select: { id: true } });
      if (!chosen) throw new BadRequestException('Seçilen parti bu depoda ve bu üründe bulunamadı.');
      await allocate(chosen.id, rest);
      return;
    }
    // 3. Transfer girişi: kaynak partiler hedef depoda açılır.
    if (m.type === 'TRANSFER_IN' && m.sourceId) {
      const sourceProductId = m.lotSourceProductId ?? m.productId;
      const out = (m.lotShares ?? (await sentLots(tx, m.sourceId, sourceProductId, m.warehouse.id))).map((s) => ({ lotId: s.lotId, qty: s.quantity }));
      if (out.length) {
        const srcLots = await tx.stockLot.findMany({ where: { id: { in: out.map((o) => o.lotId) } }, select: { id: true, lotNo: true, expiryDate: true, expiryComputed: true } });
        const srcOf = new Map(srcLots.map((l) => [l.id, l]));
        const shares = splitProportionally(rest, out.map((o) => o.qty));
        for (let i = 0; i < out.length; i++) {
          const src = srcOf.get(out[i].lotId);
          if (!src || shares[i].lte(0)) continue;
          const lot = await openLot(tx, m, { lotNo: src.lotNo, expiryDate: src.expiryDate, expiryComputed: src.expiryComputed, autoNo: AUTO_LOT_NO.test(src.lotNo) }, src.id);
          await allocate(lot.id, shares[i], true);
        }
      }
    }
    // Kalan giriş partisiz kalır.
    return;
  }

  // 4. Çıkış: önce seçilen parti, sonra ilk biten ilk çıkar.
  if (m.lotId) {
    const chosen = await tx.stockLot.findFirst({ where: { id: m.lotId, productId: m.productId, warehouseId: m.warehouse.id }, select: { id: true, remaining: true } });
    if (!chosen) throw new BadRequestException('Seçilen parti bu depoda ve bu üründe bulunamadı.');
    await allocate(chosen.id, Prisma.Decimal.min(rest, chosen.remaining));
    if (rest.lte(0)) return;
  }
  const candidates: LotRow[] = await tx.stockLot.findMany({
    where: { productId: m.productId, warehouseId: m.warehouse.id, remaining: { gt: 0 }, recallId: null, quarantinedAt: null },
    orderBy: [{ expiryDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
    select: { id: true, remaining: true, expiryDate: true, recallId: true, createdAt: true, lotNo: true },
  });
  for (const lot of candidates) {
    if (rest.lte(0)) break;
    await allocate(lot.id, Prisma.Decimal.min(rest, lot.remaining));
  }
}

/** Transferin kaynak depodan düştüğü partiler (geri alınanlar düşülmüş). */
export async function sentLots(tx: Tx, transferId: string, productId: string, targetWarehouseId: string): Promise<LotShare[]> {
  const sent = await tx.stockLotAllocation.groupBy({
    by: ['lotId'],
    where: { sourceType: 'STOCK_TRANSFER', sourceId: transferId, productId, warehouseId: { not: targetWarehouseId } },
    _sum: { quantity: true },
  });
  return sent.map((s) => ({ lotId: s.lotId, quantity: (s._sum.quantity ?? ZERO).neg() })).filter((s) => s.quantity.gt(0));
}

/**
 * Partiyi açar ya da var olanı döner. Aynı parti numarası farklı son kullanma
 * tarihiyle gelirse reddedilir. Raf ömründen hesaplanan gün yazılı günle
 * çelişmez: yazılı gün geçerlidir, ikisi de hesaplanmışsa erken olan kalır.
 */
async function openLot(tx: Tx, m: LotMovement, input: LotInput, parentLotId: string | null) {
  const lot = await findOrCreateLot(tx, m, input, parentLotId);
  if (parentLotId) await followRecall(tx, m.accountId, parentLotId, lot.id);
  return lot;
}

/** Geri çağrılmış partiden gelen mal, girdiği partiyi de aynı geri çağırmalara sokar. */
async function followRecall(tx: Tx, accountId: string, parentLotId: string, lotId: string) {
  const parent = await tx.stockLot.findUnique({ where: { id: parentLotId }, select: { recallId: true } });
  if (!parent?.recallId) return;
  const rows = await tx.stockRecallLot.findMany({ where: { lotId: parentLotId, recall: { status: 'OPEN' } }, select: { recallId: true, produced: true, addedByName: true } });
  if (rows.length) await tx.stockRecallLot.createMany({ data: rows.map((r) => ({ ...r, accountId, lotId })), skipDuplicates: true });
  await tx.stockLot.updateMany({ where: { id: lotId, recallId: null }, data: { recallId: parent.recallId } });
}

async function findOrCreateLot(tx: Tx, m: LotMovement, input: LotInput, parentLotId: string | null) {
  let lotNo = normalizeLotNo(input.lotNo);
  if (!lotNo || lotNo.length > LOT_NO_MAX) throw new BadRequestException(tmsg('Parti numarası 1–{sayi} karakter olmalı.', { sayi: LOT_NO_MAX }));
  const expiry = input.expiryDate ?? null;
  const computed = !!expiry && !!input.expiryComputed;
  const find = (no: string) => tx.stockLot.findUnique({ where: { warehouseId_productId_lotNo: { warehouseId: m.warehouse.id, productId: m.productId, lotNo: no } }, select: { id: true, expiryDate: true, expiryComputed: true } });
  const dayOf = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
  let existing = await find(lotNo);
  if (input.autoNo && expiry) {
    const base = lotNo;
    for (let n = 2; existing?.expiryDate && dayOf(existing.expiryDate) !== dayOf(expiry); n++) existing = await find((lotNo = `${base}-${n}`));
  }
  if (existing) {
    const a = dayOf(existing.expiryDate);
    const b = dayOf(expiry);
    if (a && b && a !== b && (computed || existing.expiryComputed)) {
      if (existing.expiryComputed && (!computed || b < a)) await tx.stockLot.update({ where: { id: existing.id }, data: { expiryDate: expiry, expiryComputed: computed } });
      return existing;
    }
    if (a && b && a !== b) throw new BadRequestException(tmsg('{lotNo} partisi bu depoda {a} son kullanma tarihiyle kayıtlı; farklı tarihle eklenemez.', { lotNo, a }));
    if (!a && b) await tx.stockLot.update({ where: { id: existing.id }, data: { expiryDate: expiry, expiryComputed: computed } });
    else if (b && existing.expiryComputed && !computed) await tx.stockLot.update({ where: { id: existing.id }, data: { expiryComputed: false } });
    return existing;
  }
  // Süren geri çağırma varsa yeni gelen kopya da kullanımdan çekilir.
  const recall = await tx.stockRecall.findFirst({ where: { businessId: m.warehouse.businessId, productId: m.productId, lotNo, status: 'OPEN' }, select: { id: true } });
  return tx.stockLot.create({
    data: {
      accountId: m.accountId,
      businessId: m.warehouse.businessId,
      branchId: m.warehouse.branchId,
      warehouseId: m.warehouse.id,
      productId: m.productId,
      lotNo,
      expiryDate: expiry,
      expiryComputed: computed,
      parentLotId,
      sourceType: m.sourceType,
      sourceId: m.sourceId ?? null,
      recallId: recall?.id ?? null,
    },
    select: { id: true, expiryDate: true },
  });
}

/** Son kullanma durumu: gün farkına göre. */
export type ExpiryState = 'EXPIRED' | 'SOON' | 'OK' | 'NONE';
export function expiryState(expiry: Date | null, today: Date, soonDays: number): ExpiryState {
  if (!expiry) return 'NONE';
  const days = daysUntil(expiry, today);
  if (days < 0) return 'EXPIRED';
  if (days <= soonDays) return 'SOON';
  return 'OK';
}

export { dec };

// ---------------------------------------------------------------------------
// Geri çağırmanın satışa etkisi (parti izinden porsiyon tahmini)
// ---------------------------------------------------------------------------

export interface RecallSaleInput {
  saleId: string;
  day: string | null;
  /** Bu satışta geri çağrılan partilerden düşülen miktar (stok birimi, pozitif). */
  lotQuantity: number;
  /** Bu satışta ürünün toplam düşümü (bütün partiler; stok birimi, pozitif). */
  productQuantity: number;
  /** Satışın düşüm satırları: ad, adet, reçete. */
  lines: { name: string; quantity: number; recipeId?: string | null }[];
}

/**
 * Satılmış porsiyon tahmini. Her satışta ürünün düşümünün ne kadarının
 * geri çağrılan partiden geldiği (pay) bulunur; ürünü (doğrudan ya da yarı
 * mamul üzerinden) içeren reçeteli satırların adedi bu payla çarpılır.
 * Tahmindir: aynı satışta ürünü içeren birden çok satır varsa pay hepsine
 * aynı oranla dağıtılır.
 */
export function estimateRecallSales(sales: RecallSaleInput[], recipeIds: ReadonlySet<string>) {
  const byItem = new Map<string, number>();
  let soldQuantity = 0;
  let unmatchedQuantity = 0;
  let saleCount = 0;
  let first: string | null = null;
  let last: string | null = null;
  for (const s of sales) {
    if (s.lotQuantity <= 0) continue;
    saleCount += 1;
    soldQuantity += s.lotQuantity;
    if (s.day) {
      if (!first || s.day < first) first = s.day;
      if (!last || s.day > last) last = s.day;
    }
    const share = s.productQuantity > 0 ? Math.min(1, s.lotQuantity / s.productQuantity) : 1;
    const hits = s.lines.filter((l) => l.recipeId && recipeIds.has(l.recipeId) && l.quantity > 0);
    if (!hits.length) {
      unmatchedQuantity += s.lotQuantity;
      continue;
    }
    for (const l of hits) byItem.set(l.name, (byItem.get(l.name) ?? 0) + l.quantity * share);
  }
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const items = [...byItem.entries()].map(([name, portions]) => ({ name, portions: round1(portions) })).sort((a, b) => b.portions - a.portions || a.name.localeCompare(b.name, 'tr'));
  return {
    saleCount,
    soldQuantity: Math.round(soldQuantity * 10000) / 10000,
    portions: round1(items.reduce((s, i) => s + i.portions, 0)),
    items,
    unmatchedQuantity: Math.round(unmatchedQuantity * 10000) / 10000,
    firstDay: first,
    lastDay: last,
  };
}
