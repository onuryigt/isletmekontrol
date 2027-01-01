/**
 * Ürün satışını yorumlayan panel bölümlerinin (fiyatı artan ürün, yeni ürün)
 * ortak okuması: gün başına satış, adisyon sayısı ve satışa kapalı günler.
 */
import { Prisma } from '@prisma/client';

import { recordedClock, recordedDayShift } from '../common/clock';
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

/**
 * Ürünün bir süre bile satışa kapalı kaldığı günler: az satışı fiyattan değildir. Tükendi işareti, şubedeki "Satışta" anahtarı
 * ve ürünün kendisinin kapatılması ya da arşivi sayılır. `itemIds` şimdi açık olan ürünlerdir. Kalan adet sayacıyla işaretlenen gün de sayılmaz.
 */
export async function closedDays(tx: Tx, accountId: string, zoneOf: Map<string, string>, itemIds: string[], from: string, now: Date) {
  const branchIds = [...zoneOf.keys()];
  const [events, marks, rules, resets, switches, off] = await Promise.all([
    tx.$queryRaw<{ item: string; branch: string; at: Date; out: boolean; reason: string | null }[]>(Prisma.sql`
      SELECT a.entity_id AS item, a.meta->>'branchId' AS branch, a.created_at AS at, a.action = 'pos.stock_out' AS out, a.meta->>'reason' AS reason
      FROM audit_logs a
      WHERE a.account_id = ${accountId}::uuid AND a.created_at >= ${from}::timestamp AND a.action IN ('pos.stock_out', 'pos.stock_back')
        AND a.entity_type = 'PosMenuItem' AND a.entity_id = ANY(${itemIds}::text[])
      ORDER BY a.created_at`),
    tx.posStockOut.findMany({ where: { menuItemId: { in: itemIds }, branchId: { in: branchIds } }, select: { menuItemId: true, branchId: true, createdAt: true } }),
    tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, dayCutoffHour: true, salesTarget: { select: { openHour: true, closeHour: true } } } }),
    // Gün sonu işaretleri topluca kaldırır; eskiden bunu işlem kaydına yazmıyordu (lost-sales.service.ts ile aynı kural).
    tx.$queryRaw<{ branch: string; at: Date }[]>(Prisma.sql`
      SELECT z.branch_id::text AS branch, z.created_at AS at FROM pos_day_closes z
      WHERE z.account_id = ${accountId}::uuid AND z.branch_id = ANY(${branchIds}::uuid[]) AND z.created_at >= ${from}::timestamp
        AND EXISTS (SELECT 1 FROM pos_drawers d WHERE d.account_id = z.account_id AND d.branch_id = z.branch_id AND d.is_main AND d.reset_stock)`),
    // Anahtarı açıp kapatan kayıtlar: `branch` boşsa ürün bütün şubelerde kapanmış ya da açılmıştır.
    tx.$queryRaw<{ item: string; branch: string | null; at: Date; out: boolean }[]>(Prisma.sql`
      SELECT * FROM (
        SELECT a.entity_id AS item, a.created_at AS at, CASE WHEN a.action = 'pos.branch_price_set' THEN a.meta->>'branchId' END AS branch,
          CASE a.action
            WHEN 'pos.branch_price_set' THEN CASE WHEN a.meta->'before'->>'available' <> a.meta->'after'->>'available' THEN a.meta->'after'->>'available' = 'false' END
            WHEN 'pos.item_archived' THEN true
            WHEN 'pos.item_restored' THEN false
            ELSE CASE WHEN jsonb_typeof(a.meta->'changes'->'active') = 'object' THEN a.meta->'changes'->'active'->>'after' = 'false' END
          END AS out
        FROM audit_logs a
        WHERE a.account_id = ${accountId}::uuid AND a.created_at >= ${from}::timestamp AND a.entity_type = 'PosMenuItem' AND a.entity_id = ANY(${itemIds}::text[])
          AND a.action IN ('pos.branch_price_set', 'pos.item_updated', 'pos.item_archived', 'pos.item_restored')) x
      WHERE x.out IS NOT NULL ORDER BY x.at`),
    tx.posMenuItemPrice.findMany({ where: { itemId: { in: itemIds }, branchId: { in: branchIds }, available: false }, select: { itemId: true, branchId: true } }),
  ]);
  const marked = new Map(marks.map((m) => [`${m.menuItemId}:${m.branchId}`, m.createdAt]));
  const byKey = new Map<string, OutEvent[]>();
  // Gece yarısından sonrası önceki iş gününündür; satışın günü de öyle yazılır.
  const shiftOf = new Map(rules.map((b) => [b.id, recordedDayShift(b.dayCutoffHour, b.salesTarget)]));
  const localMinute = (at: Date, branch: string) => { const s = shiftOf.get(branch) ?? 0; const c = recordedClock(at, zoneOf.get(branch)!, s); return minuteOf(c.day) + c.minute - s; };
  for (const e of events) {
    if (!zoneOf.has(e.branch)) continue;
    const key = `${e.item}:${e.branch}`;
    const event = { at: localMinute(e.at, e.branch), out: e.out, remaining: null, reason: e.reason };
    byKey.get(key)?.push(event) ?? byKey.set(key, [event]);
  }
  const out = new Map<string, Set<string>>();
  const range = (branch: string) => ({ from: minuteOf(from), now: localMinute(now, branch) });
  const add = (key: string, times: { start: number; end: number }[]) => {
    const days = out.get(key) ?? out.set(key, new Set()).get(key)!;
    for (const c of times) for (let at = c.start; at < c.end; at = minuteOf(dayAt(at)) + 1440) days.add(dayAt(at));
  };
  for (const [key, list] of byKey) {
    const branch = key.split(':')[1];
    const mark = marked.get(key);
    // Duran işaretten sonraki gün sonu onu kaldırmamıştır: ayar o zaman kapalıydı.
    const ends = resets.filter((z) => z.branch === branch && (!mark || z.at < mark)).map((z): OutEvent => ({ at: localMinute(z.at, branch), out: false, remaining: null, reason: null, dayEnd: true }));
    add(key, closedTimes([...list, ...ends], [], range(branch), !!mark));
  }
  // Anahtar gün sonunda kendiliğinden açılmaz; işaretten ayrı okunur.
  const offNow = new Set(off.map((p) => `${p.itemId}:${p.branchId}`));
  const own = new Map<string, OutEvent[]>();
  const whole = new Map<string, OutEvent[]>();
  for (const e of switches) {
    for (const branch of e.branch ? [e.branch] : branchIds) {
      if (!zoneOf.has(branch)) continue;
      const key = `${e.item}:${branch}`;
      const into = e.branch ? own : whole;
      (into.get(key) ?? into.set(key, []).get(key)!).push({ at: localMinute(e.at, branch), out: e.out, remaining: null, reason: null });
    }
  }
  for (const key of new Set([...own.keys(), ...offNow])) {
    const r = range(key.split(':')[1]);
    const list = own.get(key);
    // Kaydı olmayan kapalı ürün bütün aralıkta kapalıdır.
    add(key, list ? closedTimes(list, [], r, offNow.has(key)) : [{ start: r.from, end: r.now }]);
  }
  // Okunan ürünler şimdi açıktır: lansmanla açılan ürünün açılışı kayıtta yoktur, son kapanış bugüne uzatılmaz.
  for (const [key, list] of whole) add(key, closedTimes(list, [], range(key.split(':')[1]), false));
  return out;
}
