/** Masalar misafire uyuyor mu (docs/sozlesme/masa-uyumu.md): masa planı ile kapanan masa adisyonları. Yalnız okur. */
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { addDays, recordedClock, recordedDayShift } from '../common/clock';
import { PrismaService } from '../db/prisma.service';
import { isoWeekday } from '../workforce/availability';
import { type FitTicket, tableFit } from './table-fit';

const DAYS = 56;
/** Masa planı değiştiyse yeni planla en az bu kadar gün geçmeli. */
const MIN_DAYS = 14;

@Injectable()
export class TableFitService {
  constructor(private readonly db: PrismaService) {}

  find(access: Access, branchId: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const branch = await tx.branch.findUnique({
        where: { id: branchId },
        select: { id: true, businessId: true, timezone: true, archivedAt: true, dayCutoffHour: true, business: { select: { timezone: true } }, salesTarget: { select: { openHour: true, closeHour: true } } },
      });
      if (!branch || branch.archivedAt) throw new NotFoundException('Şube bulunamadı.');
      if (!access.coversBranch('SALES_VIEW', branch) || access.moduleBlockedAt('POS', branch.id)) throw new ForbiddenException('Bu şubenin satış ekranını görme yetkiniz yok.');
      const tz = branch.timezone ?? branch.business.timezone;
      const shift = recordedDayShift(branch.dayCutoffHour, branch.salesTarget);
      const dayOf = (at: Date) => recordedClock(at, tz, shift).day;
      const today = dayOf(now);
      const every = await tx.posTable.findMany({ where: { branchId }, select: { id: true, areaId: true, seats: true, createdAt: true, archivedAt: true, area: { select: { archivedAt: true } } } });
      const tables = every.filter((t) => !t.archivedAt && !t.area.archivedAt);

      // Eski plandaki doluluk yeni masaları anlatmaz: son değişiklikten sonrası okunur.
      const since = addDays(today, -DAYS);
      const edits = await tx.auditLog.findMany({
        where: {
          createdAt: { gte: new Date(now.getTime() - (DAYS + 1) * 86_400_000) },
          OR: [
            { action: 'pos.layout_saved', entityId: { in: [...new Set(every.map((t) => t.areaId))] }, meta: { path: ['seats'], gt: 0 } },
            { action: 'pos.table_restored', entityId: { in: every.map((t) => t.id) } },
          ],
        },
        select: { createdAt: true },
      });
      const changed = [...edits.map((e) => e.createdAt), ...tables.map((t) => t.createdAt), ...every.flatMap((t) => (t.archivedAt ? [t.archivedAt] : []))].map(dayOf).filter((d) => d >= since).sort().at(-1) ?? null;
      const from = changed ? addDays(changed, 1) : since;
      const head = { branchId, from, to: addDays(today, -1), planChanged: changed, sameSeats: tables.length > 1 && new Set(tables.map((t) => t.seats)).size === 1 ? tables[0].seats : null };
      const blank = { tickets: 0, guestPct: 0, fullDays: 0, fullMinutes: 0, peakHour: null, weekdays: [] as number[], emptySeatPct: 0, sizes: [] };
      if (changed && from > addDays(today, -MIN_DAYS)) return { ...head, ...blank, status: 'PLAN_CHANGED' as const };

      const minute = (c: Prisma.Sql) => Prisma.sql`(EXTRACT(EPOCH FROM ((${c} AT TIME ZONE 'UTC') AT TIME ZONE ${tz}) - t.business_date::timestamp) / 60 - ${shift})::float8`;
      const tickets = await tx.$queryRaw<FitTicket[]>(Prisma.sql`
        SELECT to_char(t.business_date, 'YYYY-MM-DD') AS day, t.table_id::text AS "table", ${minute(Prisma.sql`t.opened_at`)} AS "from", ${minute(Prisma.sql`t.closed_at`)} AS "to", t.guest_count AS guests,
          (SELECT array_agg(DISTINCT o.table_id::text) FROM pos_reservations r JOIN pos_reservation_tables o ON o.reservation_id = r.id
           WHERE r.ticket_id = t.id AND r.status = 'SEATED' AND o.table_id <> t.table_id
             AND EXISTS (SELECT 1 FROM pos_reservation_tables own WHERE own.reservation_id = r.id AND own.table_id = t.table_id)) AS also
        FROM pos_tickets t
        WHERE t.account_id = ${access.accountId}::uuid AND t.branch_id = ${branchId}::uuid AND t.status = 'PAID' AND t.table_id IS NOT NULL AND t.order_type = 'DINE_IN'
          AND t.closed_at >= ${new Date(Date.parse(from) - 86_400_000)}::timestamp AND t.business_date >= ${from}::date AND t.business_date < ${today}::date`);
      const { fullDates, ...fit } = tableFit(tables.map((t) => ({ id: t.id, area: t.areaId, seats: t.seats })), tickets);
      const perDay = new Map<number, number>();
      for (const d of fullDates) perDay.set(isoWeekday(d), (perDay.get(isoWeekday(d)) ?? 0) + 1);
      return {
        ...head,
        ...fit,
        peakHour: fit.peakHour === null ? null : Math.floor(((shift + fit.peakHour * 60) % 1440) / 60),
        /** Masaların en az iki kez dolduğu günler; en sık dolan önce. */
        weekdays: [...perDay].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 3).map(([d]) => d),
      };
    });
  }
}
