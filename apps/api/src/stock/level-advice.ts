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
/** Malın şubeye nereden ve ne sıklıkla geldiğine bakılan süre; bundan az gelişte düzen söylenmez. */
const SUPPLY_DAYS = 90;
const MIN_ARRIVALS = 3;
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
  if (days <= 0) return 0;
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

/** Orta değer; çift sayıda büyüğü. */
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

/** Malın geldiği günlerin arası genelde kaç gün; üç gelişten azsa bilinmez. */
export function usualGap(days: readonly string[]): number | null {
  const sorted = [...new Set(days)].sort();
  return sorted.length < MIN_ARRIVALS ? null : Math.min(MAX_WAIT_DAYS, middle(sorted.slice(1).map((d, i) => dayDiff(sorted[i], d))));
}

/** Teslim takvimindeki en uzun ara: yalnız pazartesi getiren 7 gün. */
export function scheduleGap(weekdays: readonly number[]): number {
  const d = [...new Set(weekdays)].sort((a, b) => a - b);
  return d.length ? Math.max(...d.map((x, i) => (d[(i + 1) % d.length] - x + 7) % 7 || 7)) : 1;
}

/**
 * Sevkler haftanın hep aynı günlerindeyse (yalnız pazartesi) iki araç arası; gelişler o günlere rastlantıyla düşebiliyorsa 0.
 * Talep araçtan bir gün önce yazılsa da salı gelen uyarı bir sonraki pazartesiyi bekler.
 */
export function fixedRound(days: readonly string[]): number {
  const list = [...new Set(days)];
  const on = new Set(list.map(isoWeekday));
  if (!on.size || on.size > 3) return 0;
  const ways = [7, 21, 35][on.size - 1];
  return ways * (on.size / 7) ** list.length < 0.02 ? scheduleGap([...on]) : 0;
}

/** Tek büyük fire o haftanın gününü şişirmez: en yüksek gün ikinciye indirilir. */
export function calmWaste(days: ReadonlyMap<string, number>): Map<string, number> {
  const cap = Math.max(0, [...days.values()].sort((a, b) => b - a)[1] ?? 0);
  return new Map([...days].map(([d, n]) => [d, Math.min(n, cap)]));
}

/**
 * `gapDays`: iki teslim arası. Azami, öneriyle bu arada kullanılanın toplamıdır: sipariş önerisi azamiye kadar alır,
 * her gün gelen malda bir haftalık eklenmesin. Raf ömründe biteceğinden çoğu yazılmaz.
 */
export function adviceOf(i: { byWeekday: readonly number[]; waitDays: number; waitKnown: boolean; gapDays: number; shelfLifeDays: number | null; critical: number | null; max: number | null; whole: boolean }): Advice | null {
  const perDay = i.byWeekday.reduce((a, b) => a + b, 0) / 7;
  if (!(perDay > 0)) return null;
  const need = busiest(i.byWeekday, i.waitDays);
  const suggested = roundLevel(busiest(i.byWeekday, i.waitDays + SPARE_DAYS), i.whole);
  const kind = i.critical === null ? 'MISSING' : i.critical < need * LOW_TOLERANCE ? 'LOW' : i.waitKnown && i.critical > suggested * HIGH_TIMES && i.critical > perDay * HIGH_DAYS ? 'HIGH' : null;
  if (!kind) return null;
  const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
  const upTo = suggested + busiest(i.byWeekday, i.gapDays);
  // Raf ömrü geliş süresinden kısaysa da azami, uyarı seviyesinin bir gün üstündedir: dolu raf uyarmasın.
  const max = Math.max(roundLevel(suggested + busiest(i.byWeekday, 1), i.whole), roundLevel(i.shelfLifeDays === null ? upTo : Math.min(upTo, perDay * i.shelfLifeDays), i.whole));
  return { kind, perDay: r4(perDay), need: r4(need), suggested, suggestedMax: i.max !== null && i.max < suggested ? max : null };
}

/** Sipariş haftanın en kötü gününde verilse mal kaç günde gelir; bilinmiyorsa null. */
export function longestWait(today: string, schedule: DeliverySchedule | null, habit: Habit | null): number | null {
  const waits = Array.from({ length: 7 }, (_, i) => addDays(today, i)).map((d) => { const a = arrivalOf(d, schedule, habit); return a === null ? null : dayDiff(d, a); });
  return waits[0] === null ? null : Math.min(MAX_WAIT_DAYS, Math.max(1, ...waits.map((w) => w ?? 0)));
}

/** Malın şubeye çoğunlukla nereden geldiği: tedarikçiden, başka şubeden ya da kendi mutfağından. */
export type SupplySource = 'SUPPLIER' | 'TRANSFER' | 'KITCHEN';

async function supplyOf(tx: Tx, branches: readonly StockBranch[], productIds: string[], since: string) {
  const ids = Prisma.sql`${branches.map((b) => b.id)}::uuid[]`;
  const zones = Prisma.join(branches.map((b) => Prisma.sql`(${b.id}::uuid, ${b.tz})`));
  const rows = await tx.$queryRaw<{ branch_id: string; product_id: string; source: SupplySource; quantity: number; days: string[] }[]>(Prisma.sql`
    SELECT m.branch_id::text, m.product_id::text, CASE m.type WHEN 'PURCHASE' THEN 'SUPPLIER' WHEN 'TRANSFER_IN' THEN 'TRANSFER' ELSE 'KITCHEN' END AS source,
      SUM(m.quantity)::float8 AS quantity, ARRAY_AGG(DISTINCT m.business_date::text) AS days
    FROM stock_movements m LEFT JOIN stock_transfers t ON m.type = 'TRANSFER_IN' AND m.source_type = 'STOCK_TRANSFER' AND t.id = m.source_id
    WHERE m.branch_id = ANY(${ids}) AND m.product_id = ANY(${productIds}::uuid[]) AND m.created_at >= ${since}::date - interval '1 day' AND m.business_date >= ${since}::date AND m.quantity > 0
      AND (m.type IN ('PURCHASE', 'PRODUCTION_OUTPUT') OR (m.type = 'TRANSFER_IN' AND t.source_branch_id <> t.target_branch_id AND t.status <> 'CANCELLED'))
    GROUP BY 1, 2, 3`);
  const arrivals = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const key = `${r.branch_id}|${r.product_id}`;
    if (r.quantity > (arrivals.get(key)?.quantity ?? 0)) arrivals.set(key, r);
  }
  const took = await tx.$queryRaw<{ branch_id: string; days: number }[]>(Prisma.sql`
    WITH z(branch_id, tz) AS (VALUES ${zones}),
      asked AS (SELECT transfer_id, request_id FROM stock_product_request_shipments UNION SELECT transfer_id, id FROM stock_product_requests WHERE transfer_id IS NOT NULL)
    SELECT t.target_branch_id::text AS branch_id,
      ((t.received_at AT TIME ZONE 'UTC') AT TIME ZONE z.tz)::date - ((MIN(r.created_at) AT TIME ZONE 'UTC') AT TIME ZONE z.tz)::date AS days
    FROM stock_transfers t JOIN z ON z.branch_id = t.target_branch_id JOIN asked a ON a.transfer_id = t.id JOIN stock_product_requests r ON r.id = a.request_id
    WHERE t.source_branch_id <> t.target_branch_id AND t.status <> 'CANCELLED' AND t.received_at IS NOT NULL AND t.transfer_date >= ${since}::date
    GROUP BY t.id, z.tz`);
  const byBranch = new Map<string, number[]>();
  for (const r of took) byBranch.set(r.branch_id, [...(byBranch.get(r.branch_id) ?? []), r.days]);
  const transferWait = new Map([...byBranch].flatMap(([id, l]) => (l.length < MIN_ARRIVALS ? [] : [[id, Math.min(MAX_WAIT_DAYS, Math.max(1, middle(l)))] as const])));
  // Ürünün kendi aralığı değil, şubeye gelen bütün sevkler: her gün araç gelen şubede peynir on günde bir gönderilse de ertesi gün gelebilir.
  const rounds = await tx.$queryRaw<{ branch_id: string; days: string[] }[]>(Prisma.sql`
    SELECT t.target_branch_id::text AS branch_id, ARRAY_AGG(DISTINCT m.business_date::text) AS days
    FROM stock_transfers t JOIN stock_movements m ON m.source_type = 'STOCK_TRANSFER' AND m.source_id = t.id AND m.type = 'TRANSFER_IN'
    WHERE t.target_branch_id = ANY(${ids}) AND t.source_branch_id <> t.target_branch_id AND t.status <> 'CANCELLED' AND m.business_date >= ${since}::date
    GROUP BY 1`);
  const waits = new Map<string, { days: number; basis: 'ASKED' | 'ROUND' }>();
  for (const r of rounds) {
    const asked = transferWait.get(r.branch_id);
    const gap = usualGap(r.days);
    if (asked !== undefined) waits.set(r.branch_id, { days: Math.max(asked, fixedRound(r.days)), basis: 'ASKED' });
    else if (gap !== null) waits.set(r.branch_id, { days: gap, basis: 'ROUND' });
  }
  return { arrivals, waits };
}

/** Görünen şubelerde son dört tam haftada düzenli kullanılan ürünler. `db.run` içinde çağrılır. */
export async function loadUsage(tx: Tx, i: { businessId: string; branches: readonly StockBranch[]; habitBranchIds: string[]; products: ReadonlySet<string>; now: Date }) {
  const startOf = new Map(i.branches.map((b) => [b.id, addDays(todayIn(b.tz, i.now), -ADVICE_WINDOW_DAYS)]));
  const windows = i.branches.map((b) => Prisma.sql`(${b.id}::uuid, ${startOf.get(b.id)}::date)`);
  const [settings, days, sellers, uses] = [
    await tx.stockSettings.findUnique({ where: { businessId: i.businessId }, select: { saleDeduction: true, deductSince: true } }),
    // Satışı stoktan düşülmemiş günü çok olan şubede kullanım eksik görünür: seviyesi değerlendirilmez.
    await tx.$queryRaw<{ branch_id: string }[]>(Prisma.sql`
      WITH b(branch_id, since) AS (VALUES ${Prisma.join(windows)}),
        s AS (SELECT s.branch_id, s.business_date FROM b JOIN sales s ON s.branch_id = b.branch_id AND s.business_date >= b.since AND s.business_date < b.since + ${ADVICE_WINDOW_DAYS}::int GROUP BY 1, 2),
        y AS (SELECT y.branch_id, y.business_date FROM b JOIN stock_sale_syncs y ON y.branch_id = b.branch_id AND y.business_date >= b.since GROUP BY 1, 2)
      SELECT s.branch_id::text FROM s LEFT JOIN y USING (branch_id, business_date)
      GROUP BY 1 HAVING COUNT(*) FILTER (WHERE y.branch_id IS NULL) > COUNT(*) * ${MISSING_SHARE}::float8`),
    // Satışı hiç gelmeyen, başka şubelere düzenli mal da göndermeyen (merkez depo olmayan) şubenin kullanımı bilinmiyordur.
    await tx.$queryRaw<{ branch_id: string }[]>(Prisma.sql`
      WITH b(branch_id, since) AS (VALUES ${Prisma.join(windows)})
      SELECT b.branch_id::text FROM b
      WHERE EXISTS (SELECT 1 FROM sales s WHERE s.branch_id = b.branch_id AND s.business_date >= b.since AND s.business_date < b.since + ${ADVICE_WINDOW_DAYS}::int)
        OR (SELECT COUNT(DISTINCT t.transfer_date) FROM stock_transfers t WHERE t.source_branch_id = b.branch_id AND t.target_branch_id <> b.branch_id AND t.status <> 'CANCELLED' AND t.transfer_date >= b.since) >= ${MIN_USED_DAYS}::int`),
    // Kendi deposu içinde taşınan mal kullanılmış sayılmaz; üretimde kullanılan sayılır. Geri alınan üretim ve transfer hiç olmamıştır.
    await tx.$queryRaw<{ branch_id: string; product_id: string; day: string; used: number; wasted: number }[]>(Prisma.sql`
      WITH b(branch_id, since) AS (VALUES ${Prisma.join(windows)}),
        -- Geri almalar bir kez okunur: satır başına aranırsa süre üretim kaydının karesiyle büyür.
        u AS MATERIALIZED (SELECT DISTINCT r.source_id, r.product_id FROM b JOIN stock_movements r ON r.branch_id = b.branch_id AND r.created_at >= b.since - interval '1 day' AND r.type = 'PRODUCTION_REVERSAL')
      SELECT m.branch_id::text, m.product_id::text, m.business_date::text AS day,
        COALESCE(-SUM(m.quantity) FILTER (WHERE m.type NOT IN ('WASTE', 'WASTE_REVERSAL')), 0)::float8 AS used,
        COALESCE(-SUM(m.quantity) FILTER (WHERE m.type IN ('WASTE', 'WASTE_REVERSAL')), 0)::float8 AS wasted
      FROM b JOIN stock_movements m ON m.branch_id = b.branch_id AND m.created_at >= b.since - interval '1 day' AND m.business_date >= b.since AND m.business_date < b.since + ${ADVICE_WINDOW_DAYS}::int
      LEFT JOIN stock_transfers t ON m.type IN ('TRANSFER_OUT', 'TRANSFER_REVERSAL') AND m.source_type = 'STOCK_TRANSFER' AND t.id = m.source_id
      WHERE m.type IN ('SALE', 'SALE_REVERSAL', 'WASTE', 'WASTE_REVERSAL')
        OR (m.type = 'PRODUCTION_CONSUME' AND NOT EXISTS (SELECT 1 FROM u WHERE u.source_id = m.source_id AND u.product_id = m.product_id))
        OR (m.type IN ('TRANSFER_OUT', 'TRANSFER_REVERSAL') AND t.source_branch_id = m.branch_id AND t.target_branch_id <> m.branch_id)
      GROUP BY 1, 2, 3`),
  ];
  const known = new Set(sellers.map((s) => s.branch_id));
  const gaps = new Set([...days.map((d) => d.branch_id), ...uses.map((u) => u.branch_id).filter((id) => !known.has(id))]);
  const unknownBranches = i.branches.filter((b) => gaps.has(b.id)).map((b) => b.name);
  const byKey = new Map<string, { branchId: string; productId: string; days: Map<string, number>; waste: Map<string, number> }>();
  for (const u of uses) {
    if (gaps.has(u.branch_id) || !i.products.has(u.product_id)) continue;
    const key = `${u.branch_id}|${u.product_id}`;
    const row = byKey.get(key) ?? { branchId: u.branch_id, productId: u.product_id, days: new Map<string, number>(), waste: new Map<string, number>() };
    row.days.set(u.day, u.used);
    row.waste.set(u.day, u.wasted);
    byKey.set(key, row);
  }
  // Yalnız zayisi yazılan ürünün satışı stoktan düşülmüyordur: gerçek kullanımı bilinmez.
  const regular = [...byKey.values()].filter((r) => [...r.days.values()].filter((n) => n > 0).length >= MIN_USED_DAYS);
  if (!regular.length) return { unknownBranches, rows: [] };
  const productIds = [...new Set(regular.map((r) => r.productId))];
  const firsts = await tx.$queryRaw<{ branch_id: string; product_id: string; day: string }[]>(Prisma.sql`
    SELECT branch_id::text, product_id::text, MIN(day)::text AS day FROM stock_daily_totals
    WHERE branch_id = ANY(${i.branches.map((b) => b.id)}::uuid[]) AND product_id = ANY(${productIds}::uuid[]) GROUP BY 1, 2`);
  const firstOf = new Map(firsts.map((f) => [`${f.branch_id}|${f.product_id}`, f.day]));
  const deductSince = settings?.saleDeduction && settings.deductSince ? iso(settings.deductSince) : '';

  const today = todayIn(i.branches[0].tz, i.now);
  const supply = await supplyOf(tx, i.branches, productIds, addDays(today, -SUPPLY_DAYS));
  const preferred = await preferredSuppliers(tx, i.businessId, productIds);
  const supplierIds = [...new Set([...preferred.values()].map((p) => p.supplierId))];
  const [suppliers, schedules] = supplierIds.length
    ? await Promise.all([
        tx.ledgerParty.findMany({ where: { id: { in: supplierIds }, isSupplier: true, archivedAt: null }, select: { id: true, name: true } }),
        tx.supplierDeliverySchedule.findMany({ where: { businessId: i.businessId, supplierId: { in: supplierIds } } }),
      ])
    : [[], []];
  const habits = await deliveryHabits(tx, i.habitBranchIds, supplierIds, today);
  const nameOf = new Map(suppliers.map((s) => [s.id, s.name]));
  const waitOf = new Map(suppliers.map((s) => { const c = schedules.find((x) => x.supplierId === s.id); return [s.id, longestWait(today, c ? { weekdays: c.weekdays, leadDays: c.leadDays } : null, habits.get(s.id) ?? null)]; }));

  const gapOf = new Map(schedules.map((s) => [s.supplierId, scheduleGap(s.weekdays)]));

  const rows = regular.flatMap((r) => {
    const since = startOf.get(r.branchId)!;
    const from = [since, firstOf.get(`${r.branchId}|${r.productId}`) ?? since, deductSince].sort()[2];
    const tracked = ADVICE_WINDOW_DAYS - dayDiff(since, from);
    if (tracked < MIN_TRACKED_DAYS) return [];
    const sum = Array<number>(7).fill(0);
    const seen = Array<number>(7).fill(0);
    const waste = calmWaste(r.waste);
    for (let n = 0; n < tracked; n += 1) {
      const day = addDays(from, n);
      sum[isoWeekday(day) - 1] += (r.days.get(day) ?? 0) + (waste.get(day) ?? 0);
      seen[isoWeekday(day) - 1] += 1;
    }
    const supplierId = preferred.get(r.productId)?.supplierId ?? '';
    const came = supply.arrivals.get(`${r.branchId}|${r.productId}`);
    const source: SupplySource = came?.source ?? 'SUPPLIER';
    const gap = came ? usualGap(came.days) : null;
    // Talep yazılmayan şube bir sonraki sevki bekler.
    const round = source === 'TRANSFER' ? supply.waits.get(r.branchId) : undefined;
    const wait = source === 'KITCHEN' ? 1 : source === 'TRANSFER' ? (round?.days ?? null) : (waitOf.get(supplierId) ?? null);
    if (source === 'TRANSFER' && wait === null) return [];
    const waitDays = wait ?? ASSUMED_WAIT_DAYS;
    return [{ branchId: r.branchId, productId: r.productId, byWeekday: sum.map((n, d) => Math.max(0, n / seen[d])), waitDays, waitKnown: wait !== null, waitBasis: round?.basis ?? null, gapDays: gap ?? (source === 'SUPPLIER' ? gapOf.get(supplierId) : undefined) ?? waitDays, source, supplierName: source === 'SUPPLIER' ? (nameOf.get(supplierId) ?? null) : null }];
  });
  return { unknownBranches, rows };
}
