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
import { branchTickets, closedDays, itemSales } from './item-sales';
import { categoryRatio, latestRise, priceEffect, type PriceStep, priceSteps, type PriceVerdict, type Side, SIDE_DAYS } from './price-effect';

/** Zammın üstünden bu kadar gün geçince artık söylenmez. */
const CHANGE_DAYS = 120;
const SHOWN = 50;
const ORDER: PriceVerdict[] = ['WORSE', 'SAME', 'BETTER', 'HELD'];

interface ChangeRow { item: string; branch: string; at: Date; oldPrice: number; newPrice: number }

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
      const changedOn = new Map([...steps].map(([key, list]) => [key, priceSteps(list).map((s) => s.day)]));
      const oldest = addDays(localClock(now, business.timezone).day, -CHANGE_DAYS);
      for (const [key, list] of steps) {
        const net = priceSteps(list);
        if (net.some((s) => s.newPrice > s.oldPrice && s.day >= oldest)) steps.set(key, net);
        else steps.delete(key);
      }
      if (!steps.size) return empty;
      const items = await tx.posMenuItem.findMany({
        where: { businessId, archivedAt: null, active: true, id: { in: [...new Set([...steps.keys()].map((k) => k.split(':')[0]))] } },
        select: { id: true, name: true, saleUnit: true, productKey: true, menuCategoryId: true },
      });
      if (!items.length) return empty;
      const categories = [...new Set(items.flatMap((i) => i.menuCategoryId ?? []))];
      // Kategorinin genel gidişi: karşılaştırılan haftalarda fiyatı değişen ürün kıyasa girmez.
      const peers = categories.length ? await tx.posMenuItem.findMany({ where: { businessId, archivedAt: null, active: true, menuCategoryId: { in: categories } }, select: { id: true, productKey: true, menuCategoryId: true } }) : [];
      const read = [...new Map([...peers, ...items].map((i) => [i.id, i])).values()];
      const from = addDays(oldest, -SIDE_DAYS);
      const [sold, tickets, skip, costOf] = await Promise.all([
        itemSales(tx, access.accountId, ids, read.map((i) => i.productKey), from),
        branchTickets(tx, access.accountId, ids, from),
        closedDays(tx, access.accountId, zoneOf, read.map((i) => i.id), from, now),
        this.costs(tx, access, businessId, branches),
      ]);

      const rows = items.flatMap((i) => {
        const groups = new Map<string, { step: PriceStep; sides: { before: Side; after: Side; category: number | null }[]; branchNames: string[] }>();
        for (const b of branches) {
          const own = steps.get(`${i.id}:${b.id}`);
          if (!own) continue;
          const until = addDays(localClock(now, zoneOf.get(b.id)!).day, -1);
          const closed = skip.get(`${i.id}:${b.id}`) ?? new Set<string>();
          const counts = tickets.get(b.id) ?? new Map<string, number>();
          const rise = latestRise(own, sold.get(`${i.productKey}:${b.id}`) ?? new Map(), counts, closed, until);
          if (!rise || rise.step.day < oldest) continue;
          const key = `${rise.step.day}:${rise.step.oldPrice}:${rise.step.newPrice}`;
          const g = groups.get(key) ?? groups.set(key, { step: rise.step, sides: [], branchNames: [] }).get(key)!;
          const steady = (id: string) => !(changedOn.get(`${id}:${b.id}`) ?? []).some((d) => d >= rise.spans.before.from && d <= rise.spans.after.to);
          const others = i.menuCategoryId ? peers.filter((o) => o.id !== i.id && o.menuCategoryId === i.menuCategoryId && steady(o.id)) : [];
          g.sides.push({ ...rise, category: categoryRatio(rise.spans, others.map((o) => ({ sold: sold.get(`${o.productKey}:${b.id}`) ?? new Map(), skip: skip.get(`${o.id}:${b.id}`) ?? new Set() })), counts, rise.skip) });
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
