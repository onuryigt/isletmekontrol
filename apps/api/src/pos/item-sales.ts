/**
 * Ürün satışını yorumlayan panel bölümlerinin (fiyatı artan ürün, yeni ürün)
 * ortak okuması: gün başına satış, adisyon sayısı ve satışa kapalı günler.
 */
import { Prisma } from '@prisma/client';

import { localClock } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { closedTimes, type OutEvent } from './lost-sales';
import type { DaySale } from './price-effect';

const minuteOf = (day: string) => Date.parse(`${day}T00:00:00.000Z`) / 60_000;
const dayAt = (minute: number) => new Date(minute * 60_000).toISOString().slice(0, 10);

interface SoldRow extends DaySale { key: string; branch: string; day: string }

/** Ürün, şube ve iş günü başına satış. İkram ve menü (set) içindeki kalem sayılmaz: fiyatı müşteri ödememiştir. */
export async function itemSales(tx: Tx, accountId: string, branchIds: string[], keys: string[], from: string) {
  const rows = await tx.$queryRaw<SoldRow[]>(Prisma.sql`
    SELECT i.product_key AS key, s.branch_id::text AS branch, to_char(s.business_date, 'YYYY-MM-DD') AS day, COUNT(*)::int AS lines,
      SUM(i.quantity * COALESCE(i.portion_milli, 1000) / 1000.0)::float8 AS quantity, SUM(i.total)::float8 AS amount,
      SUM(i.total * 10000.0 / (10000 + COALESCE(i.tax_rate_bp, 0)))::float8 AS net
    FROM sale_items i JOIN sales s ON s.account_id = i.account_id AND s.id = i.sale_id
    WHERE s.account_id = ${accountId}::uuid AND s.branch_id = ANY(${branchIds}::uuid[]) AND s.business_date >= ${from}::date
      AND s.status = 'COMPLETED' AND s.type = 'SALE' AND i.product_key = ANY(${keys}::text[]) AND NOT i.treat AND NOT i.in_bundle
    GROUP BY 1, 2, 3`);
  const out = new Map<string, Map<string, DaySale>>();
  for (const { key, branch, day, ...sale } of rows) {
    const k = `${key}:${branch}`;
    (out.get(k) ?? out.set(k, new Map()).get(k)!).set(day, sale);
  }
  return out;
}

/** Şube ve iş günü başına adisyon sayısı. */
export async function branchTickets(tx: Tx, accountId: string, branchIds: string[], from: string) {
  const rows = await tx.$queryRaw<{ branch: string; day: string; n: number }[]>(Prisma.sql`
    SELECT s.branch_id::text AS branch, to_char(s.business_date, 'YYYY-MM-DD') AS day, COUNT(*)::int AS n FROM sales s
    WHERE s.account_id = ${accountId}::uuid AND s.branch_id = ANY(${branchIds}::uuid[]) AND s.business_date >= ${from}::date AND s.status = 'COMPLETED' AND s.type = 'SALE'
    GROUP BY 1, 2`);
  const out = new Map<string, Map<string, number>>();
  for (const r of rows) (out.get(r.branch) ?? out.set(r.branch, new Map()).get(r.branch)!).set(r.day, r.n);
  return out;
}

/** Ürünün bir süre bile satışa kapalı kaldığı günler: az satışı fiyattan değildir. Kalan adet sayacıyla işaretlenen gün de sayılmaz. */
export async function closedDays(tx: Tx, accountId: string, zoneOf: Map<string, string>, itemIds: string[], from: string, now: Date) {
  const [events, marks] = await Promise.all([
    tx.$queryRaw<{ item: string; branch: string; at: Date; out: boolean; reason: string | null }[]>(Prisma.sql`
      SELECT a.entity_id AS item, a.meta->>'branchId' AS branch, a.created_at AS at, a.action = 'pos.stock_out' AS out, a.meta->>'reason' AS reason
      FROM audit_logs a
      WHERE a.account_id = ${accountId}::uuid AND a.created_at >= ${from}::timestamp AND a.action IN ('pos.stock_out', 'pos.stock_back')
        AND a.entity_type = 'PosMenuItem' AND a.entity_id = ANY(${itemIds}::text[])
      ORDER BY a.created_at`),
    tx.posStockOut.findMany({ where: { menuItemId: { in: itemIds }, branchId: { in: [...zoneOf.keys()] } }, select: { menuItemId: true, branchId: true } }),
  ]);
  const marked = new Set(marks.map((m) => `${m.menuItemId}:${m.branchId}`));
  const byKey = new Map<string, OutEvent[]>();
  const localMinute = (at: Date, zone: string) => { const c = localClock(at, zone); return minuteOf(c.day) + c.minute; };
  for (const e of events) {
    const zone = zoneOf.get(e.branch);
    if (!zone) continue;
    const key = `${e.item}:${e.branch}`;
    const event = { at: localMinute(e.at, zone), out: e.out, remaining: null, reason: e.reason };
    byKey.get(key)?.push(event) ?? byKey.set(key, [event]);
  }
  return new Map([...byKey].map(([key, list]) => {
    const zone = zoneOf.get(key.split(':')[1])!;
    const days = new Set<string>();
    for (const c of closedTimes(list, [], { from: minuteOf(from), now: localMinute(now, zone) }, marked.has(key))) {
      for (let at = c.start; at < c.end; at = minuteOf(dayAt(at)) + 1440) days.add(dayAt(at));
    }
    return [key, days];
  }));
}
