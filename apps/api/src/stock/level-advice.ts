/**
 * Kullanıma göre kritik seviye (docs/sozlesme/kritik-seviye-onerisi.md): uyarı
 * geldiği gün sipariş verilse mal gelene kadar yetecek miktar. Son dört tam
 * haftanın günlük kullanımından ve tedarikçinin en uzun geliş süresinden bulunur.
 */
import { Prisma } from '@prisma/client';

import { addDays, dayDiff, isoWeekday } from '../purchasing/purchasing';
import { arrivalOf, deliveryHabits, type Habit } from '../purchasing/delivery-risk';
import { preferredSuppliers } from '../purchasing/preferred-supplier';
import type { DeliverySchedule } from '../purchasing/purchasing';
import type { Tx } from '../db/prisma.service';
import { iso, type StockBranch, todayIn } from './stock-common';

export const ADVICE_WINDOW_DAYS = 28;
/** Ürün bundan kısa süredir izleniyorsa ya da bundan az günde kullanıldıysa öneri verilmez. */
const MIN_TRACKED_DAYS = 14;
const MIN_USED_DAYS = 4;
/** Teslim takvimi de geçmişi de olmayan malda varsayılan geliş süresi. */
export const ASSUMED_WAIT_DAYS = 3;
const MAX_WAIT_DAYS = 30;
/** Sipariş bir gün geç verilse de yetsin. */
const SPARE_DAYS = 1;
/** Küçük fark söylenmez. */
const LOW_TOLERANCE = 0.95;
/** Gereğin bu katından çok ve bu kadar günden uzun yeten seviye boşuna uyarır. */
const HIGH_TIMES = 3;
const HIGH_DAYS = 21;
/** Satış günlerinin bu kadarından çoğu stoktan düşülmediyse kullanım bilinmiyordur. */
const MISSING_SHARE = 0.1;

/** Yukarı, iki anlamlı basamağa: 14,3 → 15; 12.340 → 13.000. Adetle sayılan tam sayıdır. */
export function roundLevel(n: number, whole: boolean): number {
  const step = 10 ** (Math.floor(Math.log10(n)) - 1);
  const s = whole ? Math.max(1, step) : Math.max(0.0001, step);
  return Number((Math.ceil(n / s - 1e-9) * s).toFixed(4));
}

/** Art arda `days` günde, haftanın en yoğun başlangıcıyla kullanılan. `byWeekday[0]` pazartesi ortalamasıdır. */
export function busiest(byWeekday: readonly number[], days: number): number {
  return Math.max(...byWeekday.map((_, s) => Array.from({ length: days }, (_x, i) => byWeekday[(s + i) % 7]).reduce((a, b) => a + b, 0)));
}

export interface Advice {
  /** `LOW`: uyarı geldiğinde mal yetişmeden biter. `MISSING`: seviye yazılmamış. `HIGH`: mal haftalarca yetecekken uyarır. */
  kind: 'LOW' | 'MISSING' | 'HIGH';
  /** Günlük ortalama kullanım. */
  perDay: number;
  /** Mal gelene kadar, en yoğun günlerde kullanılan. */
  need: number;
  suggested: number;
  /** Öneri azamiyi geçiyorsa yazılacak yeni azami; yoksa null. */
  suggestedMax: number | null;
}

export function adviceOf(i: { byWeekday: readonly number[]; waitDays: number; critical: number | null; max: number | null; whole: boolean }): Advice | null {
  const perDay = i.byWeekday.reduce((a, b) => a + b, 0) / 7;
  if (!(perDay > 0)) return null;
  const need = busiest(i.byWeekday, i.waitDays);
  const suggested = roundLevel(busiest(i.byWeekday, i.waitDays + SPARE_DAYS), i.whole);
  const kind = i.critical === null ? 'MISSING' : i.critical < need * LOW_TOLERANCE ? 'LOW' : i.critical > suggested * HIGH_TIMES && i.critical > perDay * HIGH_DAYS ? 'HIGH' : null;
  if (!kind) return null;
  const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
  return { kind, perDay: r4(perDay), need: r4(need), suggested, suggestedMax: i.max !== null && i.max < suggested ? roundLevel(suggested + perDay * 7, i.whole) : null };
}

/** Sipariş haftanın en kötü gününde verilse mal kaç günde gelir; bilinmiyorsa null. */
export function longestWait(today: string, schedule: DeliverySchedule | null, habit: Habit | null): number | null {
  const waits = Array.from({ length: 7 }, (_, i) => addDays(today, i)).map((d) => { const a = arrivalOf(d, schedule, habit); return a === null ? null : dayDiff(d, a); });
  return waits[0] === null ? null : Math.min(MAX_WAIT_DAYS, Math.max(1, ...waits.map((w) => w ?? 0)));
}

/** Görünen şubelerde son dört tam haftada düzenli kullanılan ürünler. `db.run` içinde çağrılır. */
export async function loadUsage(tx: Tx, i: { businessId: string; branches: readonly StockBranch[]; habitBranchIds: string[]; products: ReadonlySet<string>; now: Date }) {
  const startOf = new Map(i.branches.map((b) => [b.id, addDays(todayIn(b.tz, i.now), -ADVICE_WINDOW_DAYS)]));
  const windows = i.branches.map((b) => Prisma.sql`(${b.id}::uuid, ${startOf.get(b.id)}::date)`);
  const [settings, days, uses] = [
    await tx.stockSettings.findUnique({ where: { businessId: i.businessId }, select: { saleDeduction: true, deductSince: true } }),
    // Satışı stoktan düşülmemiş günü çok olan şubede kullanım eksik görünür: seviyesi değerlendirilmez.
    await tx.$queryRaw<{ branch_id: string }[]>(Prisma.sql`
      WITH b(branch_id, since) AS (VALUES ${Prisma.join(windows)}),
        s AS (SELECT s.branch_id, s.business_date FROM b JOIN sales s ON s.branch_id = b.branch_id AND s.business_date >= b.since AND s.business_date < b.since + ${ADVICE_WINDOW_DAYS}::int GROUP BY 1, 2),
        y AS (SELECT y.branch_id, y.business_date FROM b JOIN stock_sale_syncs y ON y.branch_id = b.branch_id AND y.business_date >= b.since GROUP BY 1, 2)
      SELECT s.branch_id::text FROM s LEFT JOIN y USING (branch_id, business_date)
      GROUP BY 1 HAVING COUNT(*) FILTER (WHERE y.branch_id IS NULL) > COUNT(*) * ${MISSING_SHARE}::float8`),
    // Kendi deposu içinde taşınan mal kullanılmış sayılmaz; üretimde kullanılan sayılır.
    await tx.$queryRaw<{ branch_id: string; product_id: string; day: string; used: number }[]>(Prisma.sql`
      WITH b(branch_id, since) AS (VALUES ${Prisma.join(windows)})
      SELECT m.branch_id::text, m.product_id::text, m.business_date::text AS day, -SUM(m.quantity)::float8 AS used
      FROM b JOIN stock_movements m ON m.branch_id = b.branch_id AND m.created_at >= b.since - interval '1 day' AND m.business_date >= b.since AND m.business_date < b.since + ${ADVICE_WINDOW_DAYS}::int
      LEFT JOIN stock_transfers t ON m.type = 'TRANSFER_OUT' AND m.source_type = 'STOCK_TRANSFER' AND t.id = m.source_id
      WHERE m.type IN ('SALE', 'SALE_REVERSAL', 'WASTE', 'WASTE_REVERSAL', 'PRODUCTION_CONSUME')
        OR (m.type = 'TRANSFER_OUT' AND t.source_branch_id IS DISTINCT FROM t.target_branch_id)
      GROUP BY 1, 2, 3`),
  ];
  const gaps = new Set(days.map((d) => d.branch_id));
  const unknownBranches = i.branches.filter((b) => gaps.has(b.id)).map((b) => b.name);
  const byKey = new Map<string, { branchId: string; productId: string; days: Map<string, number> }>();
  for (const u of uses) {
    if (gaps.has(u.branch_id) || !i.products.has(u.product_id)) continue;
    const key = `${u.branch_id}|${u.product_id}`;
    const row = byKey.get(key) ?? { branchId: u.branch_id, productId: u.product_id, days: new Map<string, number>() };
    row.days.set(u.day, u.used);
    byKey.set(key, row);
  }
  const regular = [...byKey.values()].filter((r) => [...r.days.values()].filter((n) => n > 0).length >= MIN_USED_DAYS);
  if (!regular.length) return { unknownBranches, rows: [] };
  const productIds = [...new Set(regular.map((r) => r.productId))];
  const firsts = await tx.$queryRaw<{ branch_id: string; product_id: string; day: string }[]>(Prisma.sql`
    SELECT branch_id::text, product_id::text, MIN(day)::text AS day FROM stock_daily_totals
    WHERE branch_id = ANY(${i.branches.map((b) => b.id)}::uuid[]) AND product_id = ANY(${productIds}::uuid[]) GROUP BY 1, 2`);
  const firstOf = new Map(firsts.map((f) => [`${f.branch_id}|${f.product_id}`, f.day]));
  const deductSince = settings?.saleDeduction && settings.deductSince ? iso(settings.deductSince) : '';

  const preferred = await preferredSuppliers(tx, i.businessId, productIds);
  const supplierIds = [...new Set([...preferred.values()].map((p) => p.supplierId))];
  const [suppliers, schedules] = supplierIds.length
    ? await Promise.all([
        tx.ledgerParty.findMany({ where: { id: { in: supplierIds }, isSupplier: true, archivedAt: null }, select: { id: true, name: true } }),
        tx.supplierDeliverySchedule.findMany({ where: { businessId: i.businessId, supplierId: { in: supplierIds } } }),
      ])
    : [[], []];
  const today = todayIn(i.branches[0].tz, i.now);
  const habits = await deliveryHabits(tx, i.habitBranchIds, supplierIds, today);
  const nameOf = new Map(suppliers.map((s) => [s.id, s.name]));
  const waitOf = new Map(suppliers.map((s) => { const c = schedules.find((x) => x.supplierId === s.id); return [s.id, longestWait(today, c ? { weekdays: c.weekdays, leadDays: c.leadDays } : null, habits.get(s.id) ?? null)]; }));

  const rows = regular.flatMap((r) => {
    const since = startOf.get(r.branchId)!;
    const from = [since, firstOf.get(`${r.branchId}|${r.productId}`) ?? since, deductSince].sort()[2];
    const tracked = ADVICE_WINDOW_DAYS - dayDiff(since, from);
    if (tracked < MIN_TRACKED_DAYS) return [];
    const sum = Array<number>(7).fill(0);
    const seen = Array<number>(7).fill(0);
    for (let n = 0; n < tracked; n += 1) {
      const day = addDays(from, n);
      sum[isoWeekday(day) - 1] += r.days.get(day) ?? 0;
      seen[isoWeekday(day) - 1] += 1;
    }
    const supplierId = preferred.get(r.productId)?.supplierId ?? '';
    const wait = waitOf.get(supplierId) ?? null;
    return [{ branchId: r.branchId, productId: r.productId, byWeekday: sum.map((n, d) => Math.max(0, n / seen[d])), waitDays: wait ?? ASSUMED_WAIT_DAYS, waitKnown: wait !== null, supplierName: nameOf.get(supplierId) ?? null }];
  });
  return { unknownBranches, rows };
}
