/**
 * Üretimin (iş emri ve parçalama) parti kuralları. Ürün kartları kilitliyken
 * çağrılır: denetimle hareket arasına başka stok işi giremez.
 */
import { BadRequestException, ConflictException } from '@nestjs/common';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { Dec, formatQty, ZERO } from '../stock/stock';
import { lockRows } from '../stock/stock-locks';

/** Üretim hareketlerinin kaynak türü; `sourceId` iş emri ya da parçalama kimliğidir. */
export const PRODUCTION_SOURCE = 'PRODUCTION';

export interface LotInput {
  product: { id: string; name: string; trackLots: boolean };
  quantity: Dec;
  lotId?: string | null;
}

/**
 * Geri çağrılan ya da karantinadaki parti üretimde kullanılmaz: çıkan ürün
 * temiz partiyle satışa girer ve geri çağırma zincirinde görünmezdi. Parti
 * seçilmediyse temiz partiler ya da partisiz mal yetmelidir. Eksi stok onayı bunu
 * geçemez.
 */
export async function refuseBlockedLots(tx: Tx, warehouseId: string, inputs: readonly LotInput[]): Promise<void> {
  const untracked = inputs.find((i) => i.lotId && !i.product.trackLots);
  if (untracked) throw new BadRequestException({ statusCode: 400, code: 'LOT_NOT_TRACKED', message: tmsg('{ad} parti takipli değil; parti seçilemez.', { ad: untracked.product.name }), productId: untracked.product.id });
  const tracked = inputs.filter((i) => i.product.trackLots);
  if (!tracked.length) return;
  const where = { warehouseId, productId: { in: tracked.map((i) => i.product.id) } };
  const picked = tracked.flatMap((i) => i.lotId ?? []);
  const wanted = { ...where, OR: [{ remaining: { gt: 0 } }, { id: { in: picked } }] };
  // Karantina yalnız parti satırını kilitler: o sırada karantinaya alınan parti eski haliyle okunmaz.
  await lockRows(tx, 'stock_lots', (await tx.stockLot.findMany({ where: wanted, select: { id: true } })).map((l) => l.id));
  const lots = await tx.stockLot.findMany({ where: wanted, select: { id: true, productId: true, lotNo: true, remaining: true, recallId: true, quarantinedAt: true }, orderBy: { createdAt: 'asc' } });
  const isBlocked = (l: (typeof lots)[number]) => !!(l.recallId || l.quarantinedAt);
  const levels = lots.some(isBlocked) ? new Map((await tx.stockLevel.findMany({ where, select: { productId: true, quantity: true } })).map((l) => [l.productId, l.quantity])) : new Map<string, Dec>();
  for (const { product, quantity, lotId } of tracked) {
    const own = lots.filter((l) => l.productId === product.id);
    const chosen = own.find((l) => l.id === lotId);
    if (lotId && !chosen) throw new BadRequestException({ statusCode: 400, code: 'LOT_NOT_FOUND', message: tmsg('{ad}: seçilen parti bu depoda bulunamadı.', { ad: product.name }), productId: product.id, lotId });
    const blocked = own.filter((l) => isBlocked(l) && l.remaining.gt(0));
    const sum = (rows: typeof own) => rows.reduce((n: Dec, l) => n.add(l.remaining), ZERO);
    // Partisiz satış depoyu partilerin toplamının altına indirebilir; temiz parti yetiyorsa üretim durmaz.
    const enough = sum(own.filter((l) => !isBlocked(l))).gte(quantity) || (levels.get(product.id) ?? ZERO).sub(sum(blocked)).gte(quantity);
    const lot = chosen && isBlocked(chosen) ? chosen : blocked.length && !enough ? blocked[0] : null;
    if (!lot) continue;
    throw new ConflictException({
      statusCode: 409,
      code: 'LOT_BLOCKED',
      message: lot.recallId ? tmsg('{ad}: {lotNo} partisi geri çağrıldı; üretimde kullanılamaz.', { ad: product.name, lotNo: lot.lotNo }) : tmsg('{ad}: {lotNo} partisi karantinada; üretimde kullanılamaz.', { ad: product.name, lotNo: lot.lotNo }),
      productId: product.id,
      lotId: lot.id,
    });
  }
}

/**
 * Geri almada çıkan ürün hâlâ kendi partisinde durmalı. Durmuyorsa stok
 * defteri eksik kalanı başka bir üretimin partisinden düşerdi. Parti takibi
 * üretimden sonra açılmış ürünün kendi partisi yoktur; depoda başka parti
 * varken o da geri alınmaz.
 */
export async function refuseUsedLots(tx: Tx, sourceId: string, outputIds: readonly string[]): Promise<void> {
  const at = { sourceType: PRODUCTION_SOURCE, sourceId, product: { trackLots: true }, productId: { in: [...outputIds] } };
  const made = await tx.stockMovement.groupBy({ by: ['productId', 'warehouseId'], where: at, _sum: { quantity: true } });
  const lotted = await tx.stockLotAllocation.groupBy({ by: ['productId', 'warehouseId'], where: { sourceType: PRODUCTION_SOURCE, sourceId, productId: at.productId }, _sum: { quantity: true } });
  for (const m of made) {
    const own = lotted.find((s) => s.productId === m.productId && s.warehouseId === m.warehouseId)?._sum.quantity ?? ZERO;
    if (own.gte(m._sum.quantity ?? ZERO)) continue;
    const other = await tx.stockLot.findFirst({ where: { productId: m.productId, warehouseId: m.warehouseId, remaining: { gt: 0 } }, select: { product: { select: { name: true } } } });
    if (other) throw new ConflictException({ statusCode: 409, code: 'PRODUCED_LOT_UNKNOWN', message: tmsg('{ad}: parti takibi bu üretimden sonra açılmış. Geri alınırsa başka partinin malı düşerdi; stok düzeltmesi yapın.', { ad: other.product.name }), productId: m.productId });
  }
  const shares = await tx.stockLotAllocation.groupBy({ by: ['lotId'], where: { sourceType: PRODUCTION_SOURCE, sourceId, productId: { in: [...outputIds] } }, _sum: { quantity: true } });
  const lots = await tx.stockLot.findMany({ where: { id: { in: shares.map((s) => s.lotId) } }, select: { id: true, lotNo: true, remaining: true, product: { select: { name: true, unit: { select: { abbreviation: true } } } } } });
  const share = new Map(shares.map((s) => [s.lotId, s._sum.quantity ?? ZERO]));
  const used = lots.find((l) => share.get(l.id)!.gt(l.remaining));
  if (!used) return;
  throw new ConflictException({
    statusCode: 409,
    code: 'PRODUCED_LOT_USED',
    message: tmsg('{ad}: {lotNo} partisinin bir kısmı kullanılmış, {miktar} {birim} kalmış. Geri alınamaz.', { ad: used.product.name, lotNo: used.lotNo, miktar: formatQty(used.remaining), birim: used.product.unit.abbreviation }),
    lotId: used.id,
  });
}

export function refuseArchivedWarehouse(warehouses: readonly { name: string; archivedAt: Date | null }[]): void {
  const archived = warehouses.find((w) => w.archivedAt);
  if (archived) throw new ConflictException({ statusCode: 409, code: 'WAREHOUSE_ARCHIVED', message: tmsg('{ad} deposu arşivde; önce arşivden geri alın.', { ad: archived.name }) });
}
