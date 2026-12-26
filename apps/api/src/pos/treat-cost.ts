/**
 * POS-4b: ikram edilen adedin reçete maliyeti. Stok modülünün reçete verisi
 * (`loadRecipeData`) ve satıştan düşümle aynı tüketim kuralı
 * (`itemsConsumption`: menü reçetesi, zorunlu opsiyonun varsayılanı, ayrı
 * satır opsiyonlar, menü bileşenleri) kullanılır; kartların birim maliyeti
 * `unitCostOf` ile (yarı mamulde reçeteden) gelir.
 *
 * Kalemin hiçbir satırı (ürün, opsiyon, bileşen) reçeteye bağlı değilse
 * maliyet boştur ("reçete yok").
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { unitCostOf } from '../stock/stock-calc';
import { itemsConsumption, loadRecipeData } from '../stock/stock-recipe-data';
import { ZERO } from '../stock/stock';

export async function treatCostOf(tx: Tx, businessId: string, rows: { productKey: string | null; quantity: Prisma.Decimal | number; portionMilli?: number | null }[]): Promise<number | null> {
  const keys = rows.map((r) => r.productKey).filter((k): k is string => !!k);
  if (!keys.length) return null;
  // Reçetesi olmayan işletmede kart ve reçete yüklemeye gerek yok.
  const any = await tx.stockRecipe.count({ where: { businessId, archivedAt: null, kind: 'MENU' } });
  if (!any) return null;
  const data = await loadRecipeData(tx, businessId);
  const { out, statuses } = itemsConsumption(
    rows.map((r) => ({ productKey: r.productKey, quantity: new Prisma.Decimal(r.quantity), portionMilli: r.portionMilli })),
    data,
  );
  if (!statuses.some((s) => s.status === 'DEDUCTED' || s.status === 'OPTION')) return null;
  let cost = ZERO;
  for (const [productId, qty] of out.rounded()) {
    const unit = unitCostOf(productId, data.lookup);
    if (unit) cost = cost.add(qty.mul(unit));
  }
  return Number(cost.toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP));
}
