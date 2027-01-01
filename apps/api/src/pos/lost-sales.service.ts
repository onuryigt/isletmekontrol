/**
 * Tükendiği için kaçan satış: şubenin tükendi kayıtları ile kasa satışlarını
 * karşılaştırır (docs/sozlesme/kacan-satis.md). Yalnız okur.
 */
import { Prisma } from '@prisma/client';
import { ForbiddenException, Injectable } from '@nestjs/common';

import { Access } from '../access/access';
import { addDays, localClock, zonedInstant } from '../common/clock';
import { PrismaService } from '../db/prisma.service';
import { branchTimeZone, loadBranch } from '../workforce/workplace';
import { closedTimes, lostSales, type OutEvent, type SaleAt, SAMPLE_WEEKS, WINDOW_DAYS } from './lost-sales';

/** Bundan az kaçan ürün yazılmaz: bir adetlik ya da yarım kiloluk tahmin gürültüdür. */
const MIN_PIECES = 1;
const MIN_KG = 0.5;
const SHOWN = 30;

const minuteOf = (day: string, minute = 0) => Date.parse(`${day}T00:00:00.000Z`) / 60_000 + minute;

@Injectable()
export class LostSalesService {
  constructor(private readonly db: PrismaService) {}

  list(access: Access, branchId: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const b = await loadBranch(tx, branchId, { active: true });
      if (!access.coversBranch('SALES_VIEW', b)) throw new ForbiddenException('Bu şubenin satış ekranını görme yetkiniz yok.');
      const zone = branchTimeZone(b);
      const clock = localClock(now, zone);
      const from = addDays(clock.day, 1 - WINDOW_DAYS);
      const readFrom = addDays(from, -7 * SAMPLE_WEEKS);
      const since = zonedInstant(readFrom, 0, zone);
      const { currency } = await tx.business.findUniqueOrThrow({ where: { id: b.businessId }, select: { currency: true } });
      const head = { from, to: clock.day, currency };
      const local = (column: Prisma.Sql) => Prisma.sql`FLOOR(EXTRACT(EPOCH FROM (${column} AT TIME ZONE 'UTC') AT TIME ZONE ${zone}) / 60)::int`;
      const events = await tx.$queryRaw<(OutEvent & { item: string })[]>(Prisma.sql`
        SELECT a.entity_id AS item, ${local(Prisma.sql`a.created_at`)} AS at, a.action = 'pos.stock_out' AS out,
          (a.meta->>'remaining')::float8 AS remaining, a.meta->>'reason' AS reason
        FROM audit_logs a
        WHERE a.account_id = ${access.accountId}::uuid AND a.created_at >= ${since.toISOString()}::timestamptz AT TIME ZONE 'UTC'
          AND a.action IN ('pos.stock_out', 'pos.stock_back') AND a.entity_type = 'PosMenuItem' AND a.meta->>'branchId' = ${branchId}
        ORDER BY a.created_at`);
      const ids = [...new Set(events.filter((e) => e.out).map((e) => e.item))];
      if (!ids.length) return { ...head, amount: 0, count: 0, items: [] };
      const [items, marks, sales, active] = await Promise.all([
        tx.posMenuItem.findMany({ where: { id: { in: ids }, archivedAt: null, active: true }, select: { id: true, name: true, saleUnit: true } }),
        tx.posStockOut.findMany({ where: { branchId, menuItemId: { in: ids } }, select: { menuItemId: true } }),
        // Menü (set) içindeki ürünler ve seçenekler alt satırdır, kendi satışı sayılmaz.
        tx.$queryRaw<(SaleAt & { item: string })[]>(Prisma.sql`
          SELECT x.item, x.at, SUM(x.quantity)::float8 AS quantity, SUM(x.total)::float8 AS amount
          FROM (
            SELECT l.menu_item_id::text AS item, ${local(Prisma.sql`COALESCE(l.ordered_at, l.created_at)`)} AS at, l.quantity, l.total
            FROM pos_ticket_lines l JOIN pos_tickets t ON t.account_id = l.account_id AND t.id = l.ticket_id
            WHERE l.account_id = ${access.accountId}::uuid AND l.menu_item_id = ANY(${ids}::uuid[]) AND l.created_at >= ${since.toISOString()}::timestamptz AT TIME ZONE 'UTC'
              AND t.branch_id = ${branchId}::uuid AND t.status <> 'CANCELLED' AND l.parent_line_id IS NULL AND l.removed_at IS NULL
          ) x
          GROUP BY x.item, x.at ORDER BY x.at`),
        tx.$queryRaw<{ day: number }[]>(Prisma.sql`
          SELECT DISTINCT (${local(Prisma.sql`t.opened_at`)} / 1440)::int AS day FROM pos_tickets t
          WHERE t.account_id = ${access.accountId}::uuid AND t.branch_id = ${branchId}::uuid AND t.status <> 'CANCELLED' AND t.opened_at >= ${since.toISOString()}::timestamptz AT TIME ZONE 'UTC'`),
      ]);
      const days = new Set(active.map((a) => a.day));
      const nowAt = minuteOf(clock.day, clock.minute);
      const rows = items
        .map((i) => {
          const sold = sales.filter((s) => s.item === i.id);
          const closed = closedTimes(events.filter((e) => e.item === i.id), sold, { from: minuteOf(readFrom), now: nowAt }, marks.some((m) => m.menuItemId === i.id));
          const lost = lostSales(closed, sold, days, { from: minuteOf(from), now: nowAt });
          const kg = i.saleUnit === 'KG';
          const round = (n: number) => (kg ? Math.round(n * 10) / 10 : Math.round(n));
          return {
            menuItemId: i.id,
            name: i.name,
            saleUnit: i.saleUnit,
            days: lost.days,
            quantity: round(lost.quantity),
            /** Tükendiği gün başına kaçan: o kadar daha hazırlansa yeterdi. */
            perDay: lost.days ? Math.max(round(lost.quantity / lost.days), kg ? 0.1 : 1) : 0,
            amount: lost.amount,
            usualStart: lost.usualStart === null ? null : `${String(Math.floor(lost.usualStart / 60) % 24).padStart(2, '0')}:${String(lost.usualStart % 60).padStart(2, '0')}`,
            enough: lost.quantity >= (kg ? MIN_KG : MIN_PIECES),
          };
        })
        .filter((r) => r.enough)
        .map(({ enough: _, ...r }) => r)
        .sort((a, b2) => b2.amount - a.amount || b2.quantity - a.quantity || a.name.localeCompare(b2.name, 'tr'));
      return { ...head, amount: rows.reduce((a, r) => a + r.amount, 0), count: rows.length, items: rows.slice(0, SHOWN) };
    });
  }
}
