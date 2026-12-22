/**
 * Ürün tüketimi: satın alma önerisiyle anasayfadaki kritik stok listesinin
 * ortak tüketim tanımı ve "kaç gün yeter" hesabı.
 *
 * Tüketim bilinmiyorsa sayı uydurulmaz, nedenini söyleyen durum döner:
 * satışlar stoktan eksik düşüldüyse, ürün yeterince izlenmediyse, üretimde
 * kullanılıyorsa ya da depo aktarımı ortalamayı bozuyorsa gün yazılmaz.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { addDays } from '../common/clock';
import { Dec, dec, MovementType } from './stock';
import { todayIn } from './stock-common';
import type { SaleSyncStatus } from './stock-sales.service';

/** Tüketim sayılan hareketler (satış, zayi, şubeye/depoya transfer çıkışı) ve ters kayıtları. */
export const CONSUMPTION_TYPES = ['SALE', 'SALE_REVERSAL', 'WASTE', 'WASTE_REVERSAL', 'TRANSFER_OUT'] as const satisfies readonly MovementType[];

/**
 * Eksik düşülmüş fişin alabileceği durumlar: stoğu yetmeyen fiş hiçbir zaman
 * DEDUCTED kalmaz. Yalnız (işletme, durum) dizininden yararlanmak içindir.
 */
const SHORT_STATUSES = ['PARTIAL', 'NO_RECIPE', 'SKIPPED', 'REVERSED'] as const satisfies readonly Exclude<SaleSyncStatus, 'DEDUCTED'>[];

/** Satın alma ayarı yokken bakılan geçmiş (gün). */
export const DEFAULT_HISTORY_DAYS = 28;

export type OutlookState = 'DAYS' | 'OUT' | 'NO_USE' | 'SHORT_HISTORY' | 'SALES_NOT_DEDUCTED' | 'PRODUCTION' | 'TRANSFER';

export interface StockOutlook {
  state: OutlookState;
  /** Bir ondalık, aşağı yuvarlanır. */
  daysLeft: number | null;
  /** Satırın birimiyle, üç ondalık. */
  dailyUse: number | null;
  historyDays: number;
}

/** Pencerede görülenler (şube × ürün, şubenin bütün depoları). */
export interface ConsumptionFacts {
  /** Tüketim hareketlerinin işaretli toplamı (çıkış eksi). */
  net: Dec;
  /** Satış ya da transfer çıkışı var; yalnız zayi tüketim hızı vermez. */
  hasOutflow: boolean;
  production: boolean;
  transfer: boolean;
  /** Pencerenin ilk gününde ya da öncesinde hareketi var. */
  tracked: boolean;
  /** Şubede hiç düşülmemiş bir satış günü ya da eksik düşülmüş bir fiş var. */
  salesGap: boolean;
}

/** Günlük ortalama tüketim, gösterim için üç ondalık. */
export const dailyUseOf = (used: number, historyDays: number) => Math.round((used / historyDays) * 1000) / 1000;

/** Eldeki miktar kaç gün yeter; ilk uyan durum geçerlidir. */
export function stockOutlook(i: ConsumptionFacts & { quantity: Dec; historyDays: number }): StockOutlook {
  const { historyDays } = i;
  const unknown = (state: OutlookState): StockOutlook => ({ state, daysLeft: null, dailyUse: null, historyDays });
  if (i.quantity.lte(0)) return { state: 'OUT', daysLeft: 0, dailyUse: null, historyDays };
  if (i.salesGap) return unknown('SALES_NOT_DEDUCTED');
  if (!i.tracked) return unknown('SHORT_HISTORY');
  if (i.production) return unknown('PRODUCTION');
  if (i.transfer) return unknown('TRANSFER');
  const used = i.net.neg();
  if (!i.hasOutflow || used.lte(0)) return unknown('NO_USE');
  // Tek bölme: önce günlük ortalamayı yuvarlamak 28 günü 27,9 gösterebilir.
  const daysLeft = Number(i.quantity.mul(historyDays).mul(10).div(used).floor()) / 10;
  return { state: 'DAYS', daysLeft, dailyUse: dailyUseOf(Number(used), historyDays), historyDays };
}

export interface ConsumptionPair {
  branchId: string;
  businessId: string;
  productId: string;
  tz: string;
  quantity: Dec;
}

/**
 * Verilen şube × ürün çiftlerinin durumu, aynı sırayla.
 *
 * Ham sorgular hesap süzgecinden geçmez: yalnız `db.run` içinde (satır düzeyi
 * güvenlik altında) ve kapsamı önceden daraltılmış çiftlerle çağrılır.
 */
export async function loadConsumption(tx: Tx, pairs: readonly ConsumptionPair[], now = new Date()): Promise<StockOutlook[]> {
  if (!pairs.length) return [];
  const settings = await tx.purchaseSettings.findMany({ where: { businessId: { in: [...new Set(pairs.map((p) => p.businessId))] } }, select: { businessId: true, historyDays: true } });
  const historyOf = new Map(settings.map((s) => [s.businessId, s.historyDays]));
  const windowOf = (p: ConsumptionPair) => {
    const historyDays = historyOf.get(p.businessId) ?? DEFAULT_HISTORY_DAYS;
    const today = todayIn(p.tz, now);
    return { historyDays, today, since: addDays(today, 1 - historyDays) };
  };

  const values = pairs.map((p) => Prisma.sql`(${p.branchId}::uuid, ${p.productId}::uuid, ${windowOf(p).since}::date)`);
  type Row = { branch_id: string; product_id: string; net: Dec; has_outflow: boolean; production: boolean; transfer: boolean; tracked: boolean };
  // Pencere, (ürün, depo, yazılma anı) dizinini kullanabilsin diye yazılma anıyla da sınırlanır:
  // belge günü ileri tarihli olamadığından hareket kendi gününden önce yazılmış olamaz.
  const rows = await tx.$queryRaw<Row[]>(Prisma.sql`
    WITH p(branch_id, product_id, since) AS (VALUES ${Prisma.join(values)})
    SELECT p.branch_id, p.product_id, a.net, a.has_outflow, a.production, a.transfer,
      EXISTS (
        SELECT 1 FROM stock_warehouses w JOIN stock_movements m ON m.product_id = p.product_id AND m.warehouse_id = w.id
        WHERE w.branch_id = p.branch_id AND m.business_date <= p.since
      ) AS tracked
    FROM p CROSS JOIN LATERAL (
      SELECT
        COALESCE(SUM(m.quantity) FILTER (WHERE m.type::text IN (${Prisma.join([...CONSUMPTION_TYPES])})), 0) AS net,
        COALESCE(BOOL_OR(m.type IN ('SALE', 'TRANSFER_OUT')), false) AS has_outflow,
        COALESCE(BOOL_OR(m.type IN ('PRODUCTION_CONSUME', 'PRODUCTION_REVERSAL')), false) AS production,
        COALESCE(BOOL_OR(t.source_branch_id = p.branch_id AND (
          (m.type = 'TRANSFER_REVERSAL' AND m.warehouse_id = t.source_warehouse_id)
          OR (m.type = 'TRANSFER_OUT' AND t.target_branch_id = p.branch_id)
        )), false) AS transfer
      FROM stock_warehouses w
      JOIN stock_movements m ON m.product_id = p.product_id AND m.warehouse_id = w.id
      LEFT JOIN stock_transfers t ON m.source_type = 'STOCK_TRANSFER' AND t.id = m.source_id
      WHERE w.branch_id = p.branch_id AND m.business_date >= p.since AND m.created_at >= p.since - interval '1 day'
    ) a`);
  const factsOf = new Map(rows.map((r) => [`${r.branch_id}|${r.product_id}`, r]));

  const branches = [...new Map(pairs.map((p) => [p.branchId, p])).values()].map((p) => {
    const w = windowOf(p);
    return Prisma.sql`(${p.branchId}::uuid, ${p.businessId}::uuid, ${w.since}::date, ${w.today}::date)`;
  });
  // Gün gün bakılır (OFFSET 0 alt sorguyu ayrı tutar): dönemin bütün fişlerini okumak yerine günde bir dizin araması.
  // Düşüm kaydı olmayan günün fişlerine tek tek bakılır: gün kesimi değişince fişin günü değişir, kaydınki eski kalır.
  // Bir kısmı düşülmüş günün eksiği görünmez: bütün fişlere bakmak yoğun şubelerde süre sınırını aşıyor.
  // Eksik fiş bugünkü ayara bağlı değildir: eksiye düşme sonradan açılsa da yeniden düşülene kadar tüketim eksiktir.
  const gaps = await tx.$queryRaw<{ branch_id: string; gap: boolean }[]>(Prisma.sql`
    WITH b(branch_id, business_id, since, today) AS (VALUES ${Prisma.join(branches)})
    SELECT b.branch_id, (
      EXISTS (
        SELECT 1 FROM generate_series(0, b.today - b.since) AS g(i)
        WHERE NOT EXISTS (SELECT 1 FROM stock_sale_syncs y WHERE y.branch_id = b.branch_id AND y.business_date = b.since + g.i OFFSET 0)
          AND EXISTS (
            SELECT 1 FROM sales s
            WHERE s.branch_id = b.branch_id AND s.business_date = b.since + g.i AND NOT EXISTS (SELECT 1 FROM stock_sale_syncs y WHERE y.sale_id = s.id)
            OFFSET 0
          )
      )
      OR EXISTS (
        SELECT 1 FROM stock_sale_syncs y
        WHERE y.business_id = b.business_id AND y.branch_id = b.branch_id AND y.business_date BETWEEN b.since AND b.today
          AND y.status IN (${Prisma.join([...SHORT_STATUSES])}) AND y.insufficient_count > 0
      )
    ) AS gap
    FROM b`);
  const gapOf = new Map(gaps.map((g) => [g.branch_id, g.gap]));

  return pairs.map((p) => {
    const f = factsOf.get(`${p.branchId}|${p.productId}`)!;
    return stockOutlook({
      quantity: p.quantity,
      historyDays: windowOf(p).historyDays,
      net: dec(f.net),
      hasOutflow: f.has_outflow,
      production: f.production,
      transfer: f.transfer,
      tracked: f.tracked,
      salesGap: gapOf.get(p.branchId) ?? true,
    });
  });
}
