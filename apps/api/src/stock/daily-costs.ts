/**
 * Satış günündeki malzeme fiyatı, işletmenin seçtiği yöntemle: son alış fiyatı
 * ya da ağırlıklı ortalama; işletmenin bütününde ya da şubenin kendi alışlarıyla.
 * Satış raporu, ikram raporu ve ana sayfa yalnız buradan okur.
 *
 * Ağırlıklı ortalama alış yapılan her gün yenilenir:
 *   (gün başı stok × eski ortalama + günün alış tutarı) ÷ (gün başı stok + günün alış miktarı)
 * Gün başı stok eksiyse 0 sayılır. Satış, sayım, zayi, tedarikçiye iade ve
 * işletme içi transfer yalnız miktarı değiştirir. İptal edilen alış kendi
 * gününden düşülür.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { type CostHistoryRow, loadCostHistory } from './cost-on-day';
import { Dec, dec, ZERO } from './stock';

export const COST_METHODS = ['LAST', 'AVERAGE'] as const;
export type CostMethod = (typeof COST_METHODS)[number];
export interface CostRule {
  method: CostMethod;
  /** Her şube kendi alış fiyatıyla; hiç almadığı malzemede işletmenin fiyatıyla. */
  byBranch: boolean;
}

/** İşletmelerin maliyet yöntemi; `choice` rapordan seçileni önceler. */
export async function costRules(tx: Tx, businessIds: string[], choice: { method?: CostMethod; byBranch?: boolean } = {}): Promise<Map<string, CostRule>> {
  const rows = businessIds.length ? await tx.stockSettings.findMany({ where: { businessId: { in: businessIds } }, select: { businessId: true, costMethod: true, costByBranch: true } }) : [];
  const saved = new Map(rows.map((r) => [r.businessId, r]));
  return new Map(businessIds.map((id) => {
    const s = saved.get(id);
    return [id, { method: choice.method ?? (s?.costMethod === 'AVERAGE' ? 'AVERAGE' : 'LAST'), byBranch: choice.byBranch ?? s?.costByBranch ?? false }];
  }));
}

/** Fiyatlı girişi olan bir gün. */
export interface PricedDay {
  day: string;
  /** Gün başındaki stok. */
  opening: Dec;
  quantity: Dec;
  /** Kuruş. */
  value: Dec;
}

/** Artan sıradaki günlerden ortalamanın geçmişi. İlk ortalamadan önceki günlerde ilk ortalama geçerlidir. */
export function averageHistory(productId: string, days: PricedDay[]): CostHistoryRow[] {
  const out: { day: string; cost: Dec }[] = [];
  let average: Dec | null = null;
  for (const d of days) {
    if (d.quantity.lte(0) || d.value.lte(0)) continue;
    const opening: Dec = average && d.opening.gt(0) ? d.opening : ZERO;
    average = opening.mul(average ?? ZERO).add(d.value).div(opening.add(d.quantity));
    out.push({ day: d.day, cost: average });
  }
  return out.map((r) => ({ productId, day: r.day, unitCost: Number(r.cost), previousCost: Number(out[0].cost) }));
}

/** Şubenin kendi alış günleri; ilk alışından önce işletmenin geçmişi geçerlidir. */
function branchLastHistory(productId: string, days: PricedDay[], business: CostHistoryRow[]): CostHistoryRow[] {
  const own = days.filter((d) => d.quantity.gt(0) && d.value.gt(0));
  if (!own.length) return business;
  const previousCost = business[0]?.previousCost ?? null;
  return [
    ...business.filter((h) => h.day < own[0].day),
    ...own.map((d) => ({ productId, day: d.day, unitCost: Number(d.value.div(d.quantity)), previousCost })),
  ];
}

/** Malzemelerin fiyatlı günleri: işletmenin bütününde ('') ya da şube şube. */
async function pricedDays(tx: Tx, businessId: string, productIds: string[], byBranch: boolean): Promise<Map<string, Map<string, PricedDay[]>>> {
  const branch = byBranch ? Prisma.sql`d.branch_id::text` : Prisma.sql`''::text`;
  const rows = await tx.$queryRaw<{ branch: string; product_id: string; day: string; opening: Dec; quantity: Dec; value: Dec }[]>(Prisma.sql`
    SELECT branch, product_id::text AS product_id, day::text AS day, opening, quantity, value FROM (
      SELECT x.*, SUM(net) OVER (PARTITION BY branch, product_id ORDER BY day) - net AS opening
      FROM (
        SELECT ${branch} AS branch, d.product_id, d.day, SUM(d.net_quantity) AS net, SUM(d.priced_quantity) AS quantity, SUM(d.priced_value) AS value
        FROM stock_daily_totals d
        WHERE d.business_id = ${businessId}::uuid AND d.product_id = ANY(${productIds}::uuid[])
        GROUP BY 1, 2, 3
      ) x
    ) y WHERE quantity <> 0 ORDER BY branch, product_id, day`);
  const out = new Map<string, Map<string, PricedDay[]>>();
  for (const r of rows) {
    const products = out.get(r.branch) ?? new Map<string, PricedDay[]>();
    out.set(r.branch, products);
    const days = products.get(r.product_id) ?? [];
    products.set(r.product_id, days);
    days.push({ day: r.day, opening: dec(r.opening), quantity: dec(r.quantity), value: dec(r.value) });
  }
  return out;
}

export interface DailyCosts {
  /** Şubenin (yöntem işletme geneliyse her şube için aynı) malzeme fiyatı geçmişi. */
  of(branchId: string | null): Map<string, CostHistoryRow[]>;
  /** Ortalama yönteminde fiyatlı girişi hiç olmayan, son alış fiyatıyla hesaplanan malzemeler. */
  withoutAverage: ReadonlySet<string>;
}

export async function loadDailyCosts(tx: Tx, businessId: string, productIds: string[], rule: CostRule): Promise<DailyCosts> {
  const last = await loadCostHistory(tx, businessId, productIds);
  if (!productIds.length || (rule.method === 'LAST' && !rule.byBranch)) return { of: () => last, withoutAverage: new Set() };
  const branches = rule.byBranch ? await pricedDays(tx, businessId, productIds, true) : new Map<string, Map<string, PricedDay[]>>();
  let business = last;
  const withoutAverage = new Set<string>();
  if (rule.method === 'AVERAGE') {
    const days = (await pricedDays(tx, businessId, productIds, false)).get('');
    business = new Map(last);
    for (const id of productIds) {
      const history = averageHistory(id, days?.get(id) ?? []);
      if (history.length) business.set(id, history);
      else withoutAverage.add(id);
    }
  }
  const cache = new Map<string, Map<string, CostHistoryRow[]>>();
  return {
    withoutAverage,
    of(branchId) {
      const own = branchId ? branches.get(branchId) : undefined;
      if (!own) return business;
      let out = cache.get(branchId!);
      if (!out) {
        out = new Map(business);
        for (const [id, days] of own) {
          const history = rule.method === 'AVERAGE' ? averageHistory(id, days) : branchLastHistory(id, days, business.get(id) ?? []);
          if (history.length) out.set(id, history);
        }
        cache.set(branchId!, out);
      }
      return out;
    },
  };
}

/** Şubenin kendi son alış fiyatları (stok birimi başına kuruş): son fiyatlı gününün ortalaması. */
export async function branchLastPrices(tx: Tx, branchId: string): Promise<Map<string, Dec>> {
  const rows = await tx.$queryRaw<{ product_id: string; cost: Dec }[]>(Prisma.sql`
    SELECT DISTINCT ON (product_id) product_id::text AS product_id, priced_value / priced_quantity AS cost
    FROM stock_daily_totals
    WHERE branch_id = ${branchId}::uuid AND priced_quantity > 0 AND priced_value > 0
    ORDER BY product_id, day DESC`);
  return new Map(rows.map((r) => [r.product_id, dec(r.cost)]));
}

/** Kartın bugünkü ağırlıklı ortalama maliyeti, işletmenin bütününde. Fiyatlı girişi yoksa null. */
export async function movingAverage(tx: Tx, businessId: string, productId: string): Promise<number | null> {
  const days = (await pricedDays(tx, businessId, [productId], false)).get('')?.get(productId) ?? [];
  return averageHistory(productId, days).at(-1)?.unitCost ?? null;
}
