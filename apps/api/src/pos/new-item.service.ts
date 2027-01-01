/** Menüye son aylarda eklenen ürünlerin sonucu (docs/sozlesme/yeni-urun.md). Yalnız okur. */
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { addDays, localClock } from '../common/clock';
import { PrismaService } from '../db/prisma.service';
import { branchTimeZone } from '../workforce/workplace';
import { branchTickets, closedDays, itemSales } from './item-sales';
import { HISTORY, type ItemBranch, newItem, type NewItemVerdict, type Sold } from './new-item';

/** İlk satışının üstünden bu kadar gün geçen ürün artık yeni sayılmaz. */
const NEW_DAYS = 90;
/** Kartı ilk satışından bu kadar önce açılmış olabilir. */
const CARD_DAYS = 30;
const SHOWN = 50;
const ORDER: NewItemVerdict[] = ['FADING', 'SLOW', 'GOOD', 'OK'];

@Injectable()
export class NewItemService {
  constructor(private readonly db: PrismaService) {}

  list(access: Access, businessId: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const business = await tx.business.findUnique({ where: { id: businessId }, select: { currency: true, timezone: true } });
      if (!business) throw new NotFoundException('İşletme bulunamadı.');
      const all = await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true, businessId: true, timezone: true, business: { select: { timezone: true } } } });
      const branches = all.filter((b) => access.coversBranch('SALES_VIEW', b) && !access.moduleBlockedAt('POS', b.id));
      if (!branches.length) throw new ForbiddenException('Bu şubenin satış ekranını görme yetkiniz yok.');
      const oldest = addDays(localClock(now, business.timezone).day, -NEW_DAYS);
      const menu = await tx.posMenuItem.findMany({
        where: { businessId, archivedAt: null, active: true },
        select: { id: true, name: true, saleUnit: true, productKey: true, menuCategoryId: true, createdAt: true, menuCategory: { select: { name: true } } },
      });
      const created = Date.parse(addDays(oldest, -CARD_DAYS));
      const fresh = menu.filter((i) => i.createdAt.getTime() >= created);
      if (!fresh.length) return { currency: business.currency, items: [] };
      const ids = branches.map((b) => b.id);
      const from = addDays(oldest, -HISTORY);
      const zoneOf = new Map(branches.map((b) => [b.id, branchTimeZone(b)]));
      const [own, tickets] = await Promise.all([itemSales(tx, access.accountId, ids, fresh.map((i) => i.productKey), from), branchTickets(tx, access.accountId, ids, from)]);
      const none: Sold = new Map();
      const partsOf = (i: (typeof menu)[number], over: (branchId: string) => Pick<ItemBranch, 'skip' | 'others'>) =>
        branches.map((b): ItemBranch => ({ sold: own.get(`${i.productKey}:${b.id}`) ?? none, tickets: tickets.get(b.id) ?? new Map(), until: addDays(localClock(now, zoneOf.get(b.id)!).day, -1), ...over(b.id) }));
      // Çok satışlı hesapta kategorinin tamamı ancak gerçekten yeni bir ürün varsa okunur.
      const found = fresh.filter((i) => newItem(partsOf(i, () => ({ skip: new Set(), others: new Map() })), oldest));
      if (!found.length) return { currency: business.currency, items: [] };
      const categories = new Set(found.flatMap((i) => i.menuCategoryId ?? []));
      const read = menu.filter((i) => i.menuCategoryId && categories.has(i.menuCategoryId));
      const [sold, skip] = await Promise.all([
        itemSales(tx, access.accountId, ids, read.map((i) => i.productKey), from),
        closedDays(tx, access.accountId, zoneOf, [...new Set([...found, ...read].map((i) => i.id))], from, now),
      ]);
      const rows = found.flatMap((i) => {
        // Kilogramla satılan, adetle satılanla kıyaslanmaz.
        const others = read.filter((o) => o.id !== i.id && o.menuCategoryId === i.menuCategoryId && o.saleUnit === i.saleUnit);
        const r = newItem(partsOf(i, (branchId) => ({ skip: skip.get(`${i.id}:${branchId}`) ?? new Set(), others: new Map(others.map((o) => [o.id, { sold: sold.get(`${o.productKey}:${branchId}`) ?? none, skip: skip.get(`${o.id}:${branchId}`) ?? new Set<string>() }])) })), oldest);
        const round = (n: number) => Math.round(n * 10) / 10;
        return r ? [{ menuItemId: i.id, name: i.name, saleUnit: i.saleUnit, categoryName: i.menuCategory?.name ?? null, ...r, perDay: round(r.perDay), firstPerDay: r.firstPerDay === null ? null : round(r.firstPerDay), sameShopsPerDay: r.sameShopsPerDay === null ? null : round(r.sameShopsPerDay) }] : [];
      });
      rows.sort((a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict) || b.monthly - a.monthly || a.name.localeCompare(b.name, 'tr'));
      return { currency: business.currency, items: rows.slice(0, SHOWN) };
    });
  }
}
