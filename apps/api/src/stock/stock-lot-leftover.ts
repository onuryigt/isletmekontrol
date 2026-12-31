/**
 * Son gününe kadar bitmeyecek partiler (docs/sozlesme/gunune-yetismeyen-partiler.md).
 *
 * Şubenin son haftalardaki günlük kullanımı (zayi hariç) partilere "ilk biten
 * ilk çıkar" sırasıyla dağıtılır; son gününe kadar kullanılamayan kısım kalan
 * miktardır. Kullanım hızı güvenilir bilinmiyorsa sayı uydurulmaz. Yalnız okur.
 */
import { Prisma } from '@prisma/client';

import { addDays } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { dec } from './stock';
import { type ConsumptionPair, loadConsumption } from './stock-consumption';
import { todayIn } from './stock-common';

/** Bundan uzak son gün için bugünkü hızla tahmin yapılmaz. */
export const HORIZON_DAYS = 60;
/** Partinin bundan azı kalıyorsa söylenmez: hız ortalamadır, küçük fark gürültüdür. */
const MIN_SHARE = 0.1;
/** Başka şube, kalanın en az bu kadarını bitirebiliyorsa önerilir. */
const MIN_MOVE_SHARE = 0.25;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export interface UsableLot {
  id: string;
  remaining: number;
  /** Bugün 0; son günü yoksa null. */
  daysLeft: number | null;
}

export interface Leftover {
  lotId: string;
  quantity: number;
  /** Bu partiye (ve ondan önce bitenlere) yetişmek için gereken günlük kullanım. */
  neededPerDay: number;
}

/** Bir şubedeki bir ürünün partileri; bugün ve son gün kullanım günü sayılır. */
export function leftoverOf(lots: UsableLot[], perDay: number): Leftover[] {
  const dated = lots.filter((l) => l.daysLeft !== null && l.daysLeft >= 0 && l.remaining > 0).sort((a, b) => a.daysLeft! - b.daysLeft!);
  const out: Leftover[] = [];
  let used = 0;
  let stock = 0;
  for (const l of dated) {
    const days = l.daysLeft! + 1;
    stock += l.remaining;
    const use = Math.min(l.remaining, Math.max(0, perDay * days - used));
    used += use;
    const quantity = l.remaining - use;
    if (l.daysLeft! <= HORIZON_DAYS && quantity >= l.remaining * MIN_SHARE) out.push({ lotId: l.id, quantity: r3(quantity), neededPerDay: r3(stock / days) });
  }
  return out;
}

export interface OtherBranch {
  branchId: string;
  perDay: number;
  /** Şubede şimdi duran miktar; önce o biter. */
  stock: number;
}

/** Kalanı son gününden önce en çok bitirebilecek şube. */
export function moveTo(quantity: number, daysLeft: number, minShipDays: number | null, others: OtherBranch[]): { branchId: string; quantity: number; perDay: number } | null {
  if (daysLeft < Math.max(1, minShipDays ?? 0)) return null;
  const best = others
    .map((o) => ({ branchId: o.branchId, perDay: o.perDay, quantity: r3(Math.min(quantity, o.perDay * daysLeft - o.stock)) }))
    .sort((a, b) => b.quantity - a.quantity || b.perDay - a.perDay)[0];
  return best && best.quantity >= quantity * MIN_MOVE_SHARE ? best : null;
}

/**
 * Şube × ürün başına günlük kullanım (zayi hariç); hız bilinmiyorsa null.
 * `ownUse`: başka şubeye gönderilen de sayılmaz, yalnız şubenin kendi kullanımı.
 * `loadConsumption` ile aynı koşullarda çağrılır.
 */
export async function dailyUseByPair(tx: Tx, pairs: Omit<ConsumptionPair, 'quantity'>[], now = new Date(), ownUse = false): Promise<Map<string, number | null>> {
  if (!pairs.length) return new Map();
  // Eldeki miktar hızı değiştirmez; sıfır stok "bitti" durumuna düşmesin diye 1 verilir.
  const outlook = await loadConsumption(tx, pairs.map((p) => ({ ...p, quantity: dec(1) })), now);
  const values = pairs.map((p, i) => Prisma.sql`(${p.branchId}::uuid, ${p.productId}::uuid, ${outlook[i].historyDays}::int, ${addDays(todayIn(p.tz, now), 1 - outlook[i].historyDays)}::date)`);
  const waste = await tx.$queryRaw<{ branch_id: string; product_id: string; days: number; net: number }[]>(Prisma.sql`
    WITH p(branch_id, product_id, days, since) AS (VALUES ${Prisma.join(values)})
    SELECT p.branch_id::text, p.product_id::text, p.days, SUM(m.quantity)::float8 AS net
    FROM p JOIN stock_warehouses w ON w.branch_id = p.branch_id
    JOIN stock_movements m ON m.product_id = p.product_id AND m.warehouse_id = w.id
    WHERE m.type::text IN (${Prisma.join(['WASTE', 'WASTE_REVERSAL', ...(ownUse ? ['TRANSFER_OUT'] : [])])}) AND m.business_date >= p.since AND m.created_at >= p.since - interval '1 day'
    GROUP BY 1, 2, 3`);
  const wasteOf = new Map(waste.map((w) => [`${w.branch_id}|${w.product_id}`, -Number(w.net) / w.days]));
  return new Map(pairs.map((p, i) => {
    const key = `${p.branchId}|${p.productId}`;
    const o = outlook[i];
    if (o.state === 'NO_USE') return [key, 0];
    return [key, o.state === 'DAYS' ? Math.max(0, r3(o.dailyUse! - (wasteOf.get(key) ?? 0))) : null];
  }));
}
