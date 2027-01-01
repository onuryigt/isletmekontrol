/**
 * Fiyatı artan ürünün satışı: fiyat değişikliği kayıtları ile satışları
 * karşılaştırır (docs/sozlesme/fiyat-artisi-etkisi.md). Yalnız okur.
 */
import { Prisma } from '@prisma/client';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { addDays, localClock } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { seesCost } from '../stock/cost-access';
import { recipeCost } from '../stock/stock-calc';
import { loadRecipeData, toShape } from '../stock/stock-recipe-data';
import { branchTimeZone } from '../workforce/workplace';
import { closedTimes, type OutEvent } from './lost-sales';
import { type DaySale, latestRise, priceEffect, type PriceStep, priceSteps, type PriceVerdict, type Side, SIDE_DAYS } from './price-effect';

/** Zammın üstünden bu kadar gün geçince artık söylenmez. */
const CHANGE_DAYS = 120;
const SHOWN = 50;
const ORDER: PriceVerdict[] = ['WORSE', 'SAME', 'BETTER', 'HELD'];

const minuteOf = (day: string) => Date.parse(`${day}T00:00:00.000Z`) / 60_000;
const dayAt = (minute: number) => new Date(minute * 60_000).toISOString().slice(0, 10);

interface ChangeRow { item: string; branch: string; at: Date; oldPrice: number; newPrice: number }
interface SoldRow extends DaySale { key: string; branch: string; day: string }

@Injectable()
export class PriceEffectService {
  constructor(private readonly db: PrismaService) {}

  list(access: Access, businessId: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const business = await tx.business.findUnique({ where: { id: businessId }, select: { currency: true, timezone: true } });
      if (!business) throw new NotFoundException('İşletme bulunamadı.');
      const all = await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true, businessId: true, timezone: true, business: { select: { timezone: true } } } });
      const branches = all.filter((b) => access.coversBranch('SALES_VIEW', b) && !access.moduleBlockedAt('POS', b.id));
      if (!branches.length) throw new ForbiddenException('Bu şubenin satış ekranını görme yetkiniz yok.');
      const zoneOf = new Map(branches.map((b) => [b.id, branchTimeZone(b)]));
      const empty = { currency: business.currency, costKnown: true, items: [] };

      const ids = branches.map((b) => b.id);
      const changes = await tx.$queryRaw<ChangeRow[]>(Prisma.sql`
        SELECT split_part(c.external_id, ':', 2) AS item, c.branch_id::text AS branch, c.changed_at AS at, c.old_price AS "oldPrice", c.new_price AS "newPrice"
        FROM sale_price_changes c
        WHERE c.account_id = ${access.accountId}::uuid AND c.branch_id = ANY(${ids}::uuid[]) AND c.external_id LIKE 'pos:%'
          AND c.changed_at >= ${new Date(now.getTime() - (CHANGE_DAYS + SIDE_DAYS) * 86_400_000)}::timestamp AND c.changed_at <= ${now}::timestamp
        ORDER BY c.changed_at, c.created_at`);
      const steps = new Map<string, PriceStep[]>();
      for (const c of changes) {
        const key = `${c.item}:${c.branch}`;
        const s = { day: localClock(c.at, zoneOf.get(c.branch)!).day, oldPrice: c.oldPrice, newPrice: c.newPrice };
        steps.get(key)?.push(s) ?? steps.set(key, [s]);
      }
      const oldest = addDays(localClock(now, business.timezone).day, -CHANGE_DAYS);
      for (const [key, list] of steps) {
        const net = priceSteps(list);
        if (net.some((s) => s.newPrice > s.oldPrice && s.day >= oldest)) steps.set(key, net);
        else steps.delete(key);
      }
      if (!steps.size) return empty;
      const items = await tx.posMenuItem.findMany({
        where: { businessId, archivedAt: null, active: true, id: { in: [...new Set([...steps.keys()].map((k) => k.split(':')[0]))] } },
        select: { id: true, name: true, saleUnit: true, productKey: true },
      });
      if (!items.length) return empty;
      const from = addDays(oldest, -SIDE_DAYS);
      const [sold, tickets, skip, costOf] = await Promise.all([
        this.sold(tx, access.accountId, ids, items.map((i) => i.productKey), from),
        this.tickets(tx, access.accountId, ids, from),
        this.closedDays(tx, access.accountId, zoneOf, items.map((i) => i.id), from, now),
        this.costs(tx, access, businessId, branches),
      ]);

      const rows = items.flatMap((i) => {
        const groups = new Map<string, { step: PriceStep; sides: { before: Side; after: Side }[]; branchNames: string[] }>();
        for (const b of branches) {
          const own = steps.get(`${i.id}:${b.id}`);
          if (!own) continue;
          const until = addDays(localClock(now, zoneOf.get(b.id)!).day, -1);
          const rise = latestRise(own, sold.get(`${i.productKey}:${b.id}`) ?? new Map(), tickets.get(b.id) ?? new Map(), skip.get(`${i.id}:${b.id}`) ?? new Set(), until);
          if (!rise || rise.step.day < oldest) continue;
          const key = `${rise.step.day}:${rise.step.oldPrice}:${rise.step.newPrice}`;
          const g = groups.get(key) ?? groups.set(key, { step: rise.step, sides: [], branchNames: [] }).get(key)!;
          g.sides.push(rise);
          g.branchNames.push(b.name);
        }
        const cost = costOf(i.productKey);
        return [...groups.values()].map((g) => {
          const e = priceEffect(g.sides, cost);
          const round = (n: number) => Math.round(n * 10) / 10;
          return {
            menuItemId: i.id,
            name: i.name,
            saleUnit: i.saleUnit,
            day: g.step.day,
            oldPrice: g.step.oldPrice,
            newPrice: g.step.newPrice,
            /** Aynı zammı gören bütün şubeler değilse adları. */
            branchNames: g.branchNames.length === branches.length ? [] : g.branchNames.sort((a, b) => a.localeCompare(b, 'tr')),
            ...e,
            expectedPerDay: round(e.expectedPerDay),
            perDay: round(e.perDay),
          };
        });
      });
      rows.sort((a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict) || a.monthly - b.monthly || a.name.localeCompare(b.name, 'tr'));
      return { currency: business.currency, costKnown: rows.every((r) => r.basis === 'PROFIT'), items: rows.slice(0, SHOWN) };
    });
  }

  /** Ürün, şube ve iş günü başına satış. İkram ve menü (set) içindeki kalem sayılmaz: fiyatı müşteri ödememiştir. */
  private async sold(tx: Tx, accountId: string, branchIds: string[], keys: string[], from: string) {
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

  private async tickets(tx: Tx, accountId: string, branchIds: string[], from: string) {
    const rows = await tx.$queryRaw<{ branch: string; day: string; n: number }[]>(Prisma.sql`
      SELECT s.branch_id::text AS branch, to_char(s.business_date, 'YYYY-MM-DD') AS day, COUNT(*)::int AS n FROM sales s
      WHERE s.account_id = ${accountId}::uuid AND s.branch_id = ANY(${branchIds}::uuid[]) AND s.business_date >= ${from}::date AND s.status = 'COMPLETED' AND s.type = 'SALE'
      GROUP BY 1, 2`);
    const out = new Map<string, Map<string, number>>();
    for (const r of rows) (out.get(r.branch) ?? out.set(r.branch, new Map()).get(r.branch)!).set(r.day, r.n);
    return out;
  }

  /** Ürünün bir süre bile satışa kapalı kaldığı günler: az satışı fiyattan değildir. Kalan adet sayacıyla işaretlenen gün de sayılmaz. */
  private async closedDays(tx: Tx, accountId: string, zoneOf: Map<string, string>, itemIds: string[], from: string, now: Date) {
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

  /** Bugünkü reçete maliyeti; stok kapalıysa, kişi maliyeti göremiyorsa ya da reçete eksikse null. */
  private async costs(tx: Tx, access: Access, businessId: string, branches: { id: string; businessId: string }[]): Promise<(key: string) => number | null> {
    if (!access.moduleEnabled('STOCK') || !seesCost(access, branches)) return () => null;
    const data = await loadRecipeData(tx, businessId);
    return (key) => {
      const r = data.menuByKey.get(key);
      if (!r || r.ignored || !r.lines.length) return null;
      const c = recipeCost(toShape(r), data.lookup);
      return c.incomplete || c.cost <= 0 ? null : c.cost;
    };
  }
}
